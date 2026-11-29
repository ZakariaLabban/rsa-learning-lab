// encrypting and decrypting for the messages page. results use standard formats,
// and envelopes made by older versions of the app can still be opened
import { fingerprint } from '../../engine/encoding';
import type { PrivateKey, PublicKey } from '../../engine/math';
import { openEnvelope, type KnownSender, type SignatureResult } from '../../engine/rsa';
import { looksLikeJwe, openJwe, openRaw, sealJwe, sealRaw } from '../../engine/standard';
import type { PaddingMode } from '../encrypt/model';
import { downloadName } from '../files/model';

export const TEXT_TYPE = 'text/plain;charset=utf-8';

export type MessageFormat = 'jwe' | 'oaep' | 'textbook';
export const FORMAT_NAMES: Record<MessageFormat, string> = {
  jwe: 'standard JWE (RSA-OAEP-256 and AES-256-GCM)',
  oaep: 'base64 ciphertext (RSA-OAEP, SHA-256)',
  textbook: 'base64 ciphertext (textbook RSA, no padding)',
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
  | { type: 'open'; text: string; keys: PrivateKey[]; senders: KnownSender[] };

export type Sealed = { type: 'sealed'; text: string; format: MessageFormat; elapsedMs: number };
export type Opened = {
  type: 'opened';
  format: MessageFormat;
  // fingerprint of the private key that opened it
  keyId: string;
  data: Uint8Array;
  // readable text, or null when the content should be saved as a file
  text: string | null;
  filename: string;
  mime: string;
  signature: SignatureResult;
};
export type MessageResult = Sealed | Opened;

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
    if (job.signer || job.filename !== undefined)
      throw new Error('Files and signatures need the hybrid method.');
    format = job.method;
    text = await sealRaw(job.key, job.data, job.method);
  }
  return { type: 'sealed', text, format, elapsedMs: performance.now() - start };
}

async function opened(
  format: MessageFormat,
  key: PrivateKey,
  data: Uint8Array,
  signature: SignatureResult,
  filename?: string,
  mime?: string,
): Promise<Opened> {
  // a name means it is a file. without one, show it as text when that is possible
  const showable = filename === undefined && (!mime || /^(text\/|application\/json)/.test(mime));
  const unnamed = filename === undefined && !showable ? readable(data) : null;
  return {
    type: 'opened',
    format,
    keyId: await fingerprint(key),
    data,
    text: showable ? readable(data) : unnamed,
    filename: downloadName(filename ?? 'decrypted.bin'),
    mime: mime ?? 'application/octet-stream',
    signature,
  };
}

async function open(job: Extract<MessageJob, { type: 'open' }>): Promise<Opened> {
  const text = job.text.trim();
  if (!text) throw new Error('Paste the encrypted text first.');
  if (text.startsWith('rsa-lab.')) {
    // the format earlier versions of this app wrote
    const old = await openEnvelope(text, job.keys, job.senders);
    if (old.kind === 'hybrid')
      return opened('jwe', old.key, old.bytes, old.signature, old.file?.name, old.file?.type);
    return opened(old.mode, old.key, old.bytes, { status: 'unsigned' });
  }
  // email and chat apps often add line breaks
  const packed = text.replace(/\s+/g, '');
  if (looksLikeJwe(packed)) {
    const message = await openJwe(packed, job.keys, job.senders);
    return opened(
      'jwe',
      message.key,
      message.data,
      message.signature,
      message.filename,
      message.type,
    );
  }
  if (packed.includes('.'))
    throw new Error('This is not a complete encrypted message. Copy all of it.');
  const raw = await openRaw(text, job.keys);
  return opened(raw.mode, raw.key, raw.data, { status: 'unsigned' });
}

export function runMessageJob(job: MessageJob): Promise<MessageResult> {
  return job.type === 'seal' ? seal(job) : open(job);
}
