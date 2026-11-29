// hybrid messages in the JOSE standard, so other tools can open them.
// encrypted: JWE compact (RFC 7516) with RSA-OAEP-256 and A256GCM
// signed: a JWS (RFC 7515, PS256) made first, then placed inside the JWE
import type { PrivateKey, PublicKey } from '../math';
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  concat,
  fingerprint,
  freshAesParameters,
  fromBase64,
  MAX_ENVELOPE_CHARS,
  MAX_FILE_BYTES,
  toBase64,
  utf8,
} from '../encoding';
import {
  capabilities,
  oaepDecrypt,
  oaepEncrypt,
  pssSign,
  pssVerifySignature,
  requireCapability,
  type KnownSender,
  type SignatureResult,
} from '../rsa';

export type JoseContent = {
  data: Uint8Array;
  // media type, for example text/plain;charset=utf-8
  type: string;
  // only files have a name
  filename?: string;
};
export type OpenedJose<K extends PrivateKey> = JoseContent & {
  key: K;
  signature: SignatureResult;
};

export const toBase64Url = (bytes: Uint8Array) =>
  toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function fromBase64Url(text: string, maximum: number): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('bad base64url');
  const plain = text.replace(/-/g, '+').replace(/_/g, '/');
  return fromBase64(plain.padEnd(Math.ceil(plain.length / 4) * 4, '='), maximum);
}
// A256GCM always has a 12 byte nonce and a 16 byte tag
function fixedBytes(text: string, length: number): Uint8Array {
  const bytes = fromBase64Url(text, length);
  if (bytes.length !== length) throw new Error('wrong length');
  return bytes;
}

const headerPart = (header: object) => toBase64Url(utf8.encode(JSON.stringify(header)));
function readHeader(part: string): Record<string, unknown> {
  const value: unknown = JSON.parse(new TextDecoder().decode(fromBase64Url(part, 4096)));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('bad header');
  return value as Record<string, unknown>;
}
const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

export const looksLikeJwe = (value: string) =>
  /^eyJ[A-Za-z0-9_-]*(\.[A-Za-z0-9_-]*){4}$/.test(value);

async function sign(signer: PrivateKey, content: JoseContent): Promise<string> {
  requireCapability(signer, 'pss');
  const header = headerPart({
    alg: 'PS256',
    kid: await fingerprint(signer),
    cty: content.type,
    ...(content.filename === undefined ? {} : { filename: content.filename }),
  });
  const signed = `${header}.${toBase64Url(content.data)}`;
  const signature = await pssSign(signer, utf8.encode(signed));
  return `${signed}.${toBase64Url(signature)}`;
}

export async function sealJwe(
  recipient: PublicKey,
  content: JoseContent,
  signer?: PrivateKey,
): Promise<string> {
  requireCapability(recipient, 'hybrid');
  if (content.data.length > MAX_FILE_BYTES)
    throw new RangeError('Messages and files are limited to 25 MiB.');
  const payload = signer ? utf8.encode(await sign(signer, content)) : content.data;
  const header = headerPart({
    alg: 'RSA-OAEP-256',
    enc: 'A256GCM',
    kid: await fingerprint(recipient),
    // "jose" says the content is itself a signed object
    cty: signer ? 'jose' : content.type,
    ...(!signer && content.filename !== undefined ? { filename: content.filename } : {}),
  });
  const { key, nonce } = freshAesParameters();
  const wrapped = await oaepEncrypt(recipient, key);
  const sealed = await aesGcmEncrypt(payload, key, nonce, utf8.encode(header));
  return [
    header,
    toBase64Url(wrapped),
    toBase64Url(nonce),
    toBase64Url(sealed.subarray(0, -16)),
    toBase64Url(sealed.subarray(-16)),
  ].join('.');
}

async function openSigned(
  token: string,
  senders: readonly KnownSender[],
): Promise<JoseContent & { signature: SignatureResult }> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('The signed part of this message is damaged.');
  const header = readHeader(parts[0]);
  if (header.alg !== 'PS256')
    throw new Error(
      `This message is signed with ${String(header.alg)}. The lab can check PS256 signatures only.`,
    );
  // "crit" and "b64" change what a signature means, so they cannot just be ignored
  if (header.crit !== undefined || header.b64 !== undefined)
    throw new Error('Signed messages with extensions are not supported.');
  const data = fromBase64Url(parts[1], MAX_FILE_BYTES);
  const signature = fromBase64Url(parts[2], 256);
  const signed = utf8.encode(`${parts[0]}.${parts[1]}`);
  const content = {
    data,
    type: text(header.cty) ?? 'application/octet-stream',
    ...(text(header.filename) === undefined ? {} : { filename: text(header.filename) }),
  };
  const check = async (sender: KnownSender) => {
    try {
      return await pssVerifySignature(sender.key, signed, signature);
    } catch {
      return false;
    }
  };
  const kid = text(header.kid);
  const named = senders.find((sender) => sender.fingerprint === kid);
  if (named)
    return {
      ...content,
      signature: {
        status: (await check(named)) ? 'valid' : 'invalid',
        sender: named.fingerprint,
        name: named.name,
      },
    };
  // other tools may not say who signed, so try the keys we know
  for (const sender of senders)
    if (await check(sender))
      return {
        ...content,
        signature: { status: 'valid', sender: sender.fingerprint, name: sender.name },
      };
  return { ...content, signature: { status: 'unknown-sender', sender: kid ?? 'not named' } };
}

export async function openJwe<K extends PrivateKey>(
  token: string,
  keys: readonly K[],
  senders: readonly KnownSender[] = [],
): Promise<OpenedJose<K>> {
  if (token.length > MAX_ENVELOPE_CHARS) throw new Error('This message is too large.');
  const parts = token.split('.');
  let header: Record<string, unknown>;
  try {
    if (parts.length !== 5) throw new Error();
    header = readHeader(parts[0]);
  } catch {
    throw new Error('This is not a complete JWE message. Copy all of it.');
  }
  if (header.alg !== 'RSA-OAEP-256' || header.enc !== 'A256GCM')
    throw new Error(
      `This JWE uses ${String(header.alg)} with ${String(header.enc)}. The lab opens RSA-OAEP-256 with A256GCM.`,
    );
  if (header.zip !== undefined || header.crit !== undefined)
    throw new Error('Compressed or extended JWE messages are not supported.');

  // try the key the message names first, then every key of a suitable size
  const kid = text(header.kid);
  const usable: { key: K; named: boolean }[] = [];
  for (const key of keys)
    if (capabilities(key).oaep)
      usable.push({ key, named: kid !== undefined && (await fingerprint(key)) === kid });
  usable.sort((a, b) => Number(b.named) - Number(a.named));
  let found: { key: K; cek: Uint8Array } | undefined;
  for (const { key } of usable) {
    try {
      const cek = await oaepDecrypt(key, fromBase64Url(parts[1], capabilities(key).width));
      found = { key, cek };
      break;
    } catch {
      // not this key
    }
  }
  if (!found) throw new Error('None of your private keys can open this message.');

  let plain: Uint8Array;
  try {
    plain = await aesGcmDecrypt(
      concat(fromBase64Url(parts[3], MAX_ENVELOPE_CHARS), fixedBytes(parts[4], 16)),
      found.cek,
      fixedBytes(parts[2], 12),
      utf8.encode(parts[0]),
    );
  } catch {
    throw new Error('Decryption failed: the message was changed or is incomplete.');
  }

  const type = text(header.cty) ?? 'application/octet-stream';
  if (['jose', 'jws', 'jwt'].includes(type.toLowerCase()))
    return { key: found.key, ...(await openSigned(new TextDecoder().decode(plain), senders)) };
  return {
    key: found.key,
    data: plain,
    type,
    ...(text(header.filename) === undefined ? {} : { filename: text(header.filename) }),
    signature: { status: 'unsigned' },
  };
}
