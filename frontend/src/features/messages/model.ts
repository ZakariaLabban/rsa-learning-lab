// encrypting and decrypting for the messages page. results use standard formats,
// and envelopes made by older versions of the app can still be opened
import type { PrivateKey, PublicKey } from '../../engine/math';
import { openEnvelope, type KnownSender } from '../../engine/rsa';
import { utf8 } from '../../engine/encoding';
import {
  looksLikeJwe,
  looksLikeJws,
  openJwe,
  openRaw,
  readJws,
  sealJwe,
  sealRaw,
  signJws,
  verifyJws,
  type JoseContent,
} from '../../engine/standard';
import type { PaddingMode } from '../encrypt/model';
import { downloadName } from '../files/model';

export const TEXT_TYPE = 'text/plain;charset=utf-8';

export type MessageFormat = 'jwe' | 'oaep' | 'textbook' | 'jws';
export const FORMAT_NAMES: Record<MessageFormat, string> = {
  jwe: 'standard JWE (RSA-OAEP-256 and AES-256-GCM)',
  oaep: 'base64 ciphertext (RSA-OAEP, SHA-256)',
  textbook: 'base64 ciphertext (textbook RSA, no padding)',
  jws: 'standard JWS (RSA-PSS signature, not encrypted)',
};
export type MessageJob =
  | {
      type: 'seal';
      method: PaddingMode;
      key: PublicKey;
      data: Uint8Array;
      mime: string;
      // set for files only
      filename?: string;
      signer?: PrivateKey;
    }
  | { type: 'sign'; data: Uint8Array; mime: string; filename?: string; signer: PrivateKey }
  // a message that is only signed needs no private key
  | { type: 'open'; text: string; key?: PrivateKey }
  | { type: 'verify'; signed: SignedPart; sender: KnownSender };

// what the signature is checked on. older envelopes keep theirs inside the encryption
export type SignedPart =
  { kind: 'jws'; token: string } | { kind: 'envelope'; text: string; key: PrivateKey };

export type Sealed = { type: 'sealed'; text: string; format: MessageFormat; elapsedMs: number };
export type Opened = {
  type: 'opened';
  format: MessageFormat;
  data: Uint8Array;
  // readable text, or null when the content should be saved as a file
  text: string | null;
  filename: string;
  mime: string;
  // set when the message carries a signature. it is not checked until the reader asks
  signed: SignedPart | null;
};
export type Verified = { type: 'verified'; valid: boolean };
export type MessageResult = Sealed | Opened | Verified;

function readable(data: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    return null;
  }
}

async function seal(job: Extract<MessageJob, { type: 'seal' }>): Promise<Sealed> {
  const start = performance.now();
  let text: string, format: MessageFormat;
  if (job.method === 'hybrid') {
    format = 'jwe';
    text = await sealJwe(
      job.key,
      {
        data: job.data,
        type: job.mime,
        ...(job.filename === undefined ? {} : { filename: downloadName(job.filename) }),
      },
      job.signer,
    );
  } else {
    if (job.filename !== undefined) throw new Error('Files need the hybrid method.');
    format = job.method;
    // signed first, then the signed text is cut into blocks and encrypted
    const data = job.signer
      ? utf8.encode(await signJws(job.signer, { data: job.data, type: job.mime }))
      : job.data;
    text = await sealRaw(job.key, data, job.method);
  }
  return { type: 'sealed', text, format, elapsedMs: performance.now() - start };
}

async function signOnly(job: Extract<MessageJob, { type: 'sign' }>): Promise<Sealed> {
  const start = performance.now();
  const text = await signJws(job.signer, {
    data: job.data,
    type: job.mime,
    ...(job.filename === undefined ? {} : { filename: downloadName(job.filename) }),
  });
  return { type: 'sealed', text, format: 'jws', elapsedMs: performance.now() - start };
}

function opened(
  format: MessageFormat,
  { data, filename, type: mime }: Omit<JoseContent, 'type'> & { type?: string },
  signed: SignedPart | null,
): Opened {
  // a name means it is a file. without one, show it as text when that is possible
  const showable = filename === undefined && (!mime || /^(text\/|application\/json)/.test(mime));
  const unnamed = filename === undefined && !showable ? readable(data) : null;
  return {
    type: 'opened',
    format,
    data,
    text: showable ? readable(data) : unnamed,
    filename: downloadName(filename ?? 'decrypted.bin'),
    mime: mime ?? 'application/octet-stream',
    signed,
  };
}

// a signed text inside the encryption. other text that only looks similar stays as it is
function signedInside(data: Uint8Array): { content: JoseContent; token: string } | null {
  const token = readable(data);
  if (!token || !looksLikeJws(token)) return null;
  try {
    return { content: readJws(token), token };
  } catch {
    return null;
  }
}

async function open(job: Extract<MessageJob, { type: 'open' }>): Promise<Opened> {
  const text = job.text.trim();
  if (!text) throw new Error('Paste the message first.');
  // email and chat apps often add line breaks
  const packed = text.replace(/\s+/g, '');
  if (looksLikeJws(packed)) return opened('jws', readJws(packed), { kind: 'jws', token: packed });
  const { key } = job;
  if (!key) throw new Error('Choose the private key to decrypt with first.');
  if (text.startsWith('rsa-lab.')) {
    // the format earlier versions of this app wrote
    const old = await openEnvelope(text, [key]).catch((cause: unknown) => {
      if (!String(cause).includes('None of your')) throw cause;
      throw new Error(
        'This private key cannot open this message. Choose the key it was locked for.',
        { cause },
      );
    });
    if (old.kind === 'basic') return opened(old.mode, { data: old.bytes }, null);
    return opened(
      'jwe',
      { data: old.bytes, filename: old.file?.name, type: old.file?.type },
      old.signature.status === 'unsigned' ? null : { kind: 'envelope', text, key },
    );
  }
  if (looksLikeJwe(packed)) {
    const message = await openJwe(packed, key);
    return opened('jwe', message, message.signed ? { kind: 'jws', token: message.signed } : null);
  }
  if (packed.includes('.'))
    throw new Error('This is not a complete encrypted message. Copy all of it.');
  const raw = await openRaw(text, key);
  const inner = signedInside(raw.data);
  return inner
    ? opened(raw.mode, inner.content, { kind: 'jws', token: inner.token })
    : opened(raw.mode, { data: raw.data }, null);
}

async function verify({
  signed,
  sender,
}: Extract<MessageJob, { type: 'verify' }>): Promise<Verified> {
  if (signed.kind === 'jws')
    return { type: 'verified', valid: await verifyJws(signed.token, sender.key) };
  const old = await openEnvelope(signed.text, [signed.key], [sender]);
  return { type: 'verified', valid: old.kind === 'hybrid' && old.signature.status === 'valid' };
}

export function runMessageJob(job: MessageJob): Promise<MessageResult> {
  if (job.type === 'seal') return seal(job);
  if (job.type === 'sign') return signOnly(job);
  return job.type === 'open' ? open(job) : verify(job);
}
