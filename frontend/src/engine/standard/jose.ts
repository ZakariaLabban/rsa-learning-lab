// hybrid messages in the JOSE standard, so other tools can open them.
// encrypted: JWE compact (RFC 7516) with RSA-OAEP-256 and A256GCM
// signed: a JWS (RFC 7515, PS256). it can be sent as it is, or placed inside the JWE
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
} from '../rsa';

export type JoseContent = {
  data: Uint8Array;
  // media type, for example text/plain;charset=utf-8
  type: string;
  // only files have a name
  filename?: string;
};
// signed: the whole JWS, kept so its signature can be checked with a chosen key
export type OpenedJose = JoseContent & { signed?: string };

// base64url uses - and _ instead of + and /, with no = at the end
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
export const looksLikeJws = (value: string) =>
  /^eyJ[A-Za-z0-9_-]*(\.[A-Za-z0-9_-]*){2}$/.test(value);

// signed message looks like header.content.signature
export async function signJws(signer: PrivateKey, content: JoseContent): Promise<string> {
  requireCapability(signer, 'pss');
  if (content.data.length > MAX_FILE_BYTES)
    throw new RangeError('Messages and files are limited to 25 MiB.');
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

// sign first (if asked), then encrypt. result has 5 parts:
// header, wrapped AES key, nonce, ciphertext, tag
export async function sealJwe(
  recipient: PublicKey,
  content: JoseContent,
  signer?: PrivateKey,
): Promise<string> {
  requireCapability(recipient, 'hybrid');
  if (content.data.length > MAX_FILE_BYTES)
    throw new RangeError('Messages and files are limited to 25 MiB.');
  const payload = signer ? utf8.encode(await signJws(signer, content)) : content.data;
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

function jwsParts(token: string) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('The signed part of this message is damaged.');
  let header: Record<string, unknown>;
  try {
    header = readHeader(parts[0]);
  } catch (cause) {
    throw new Error('The signed part of this message is damaged.', { cause });
  }
  if (header.alg !== 'PS256')
    throw new Error(
      `This message is signed with ${String(header.alg)}. The lab can check PS256 signatures only.`,
    );
  // "crit" and "b64" change what a signature means, so they cannot just be ignored
  if (header.crit !== undefined || header.b64 !== undefined)
    throw new Error('Signed messages with extensions are not supported.');
  return { parts, header };
}

/** The content of a signed message. This does not check the signature: see verifyJws. */
export function readJws(token: string): JoseContent {
  const { parts, header } = jwsParts(token);
  let data: Uint8Array;
  try {
    data = fromBase64Url(parts[1], MAX_FILE_BYTES);
  } catch (cause) {
    throw new Error('The signed part of this message is damaged.', { cause });
  }
  return {
    data,
    type: text(header.cty) ?? 'application/octet-stream',
    ...(text(header.filename) === undefined ? {} : { filename: text(header.filename) }),
  };
}

/** Checks the signature with one chosen public key. */
export async function verifyJws(token: string, key: PublicKey): Promise<boolean> {
  const { parts } = jwsParts(token);
  try {
    const signature = fromBase64Url(parts[2], 256);
    return await pssVerifySignature(key, utf8.encode(`${parts[0]}.${parts[1]}`), signature);
  } catch {
    return false;
  }
}

/** Opens a JWE with one chosen private key. A signature inside is returned, not checked. */
export async function openJwe(token: string, key: PrivateKey): Promise<OpenedJose> {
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

  let cek: Uint8Array;
  try {
    cek = await oaepDecrypt(key, fromBase64Url(parts[1], capabilities(key).width));
  } catch (cause) {
    throw new Error(
      'This private key cannot open this message. Choose the key it was locked for.',
      { cause },
    );
  }

  let plain: Uint8Array;
  try {
    plain = await aesGcmDecrypt(
      concat(fromBase64Url(parts[3], MAX_ENVELOPE_CHARS), fixedBytes(parts[4], 16)),
      cek,
      fixedBytes(parts[2], 12),
      utf8.encode(parts[0]),
    );
  } catch {
    throw new Error('Decryption failed: the message was changed or is incomplete.');
  }

  const type = text(header.cty) ?? 'application/octet-stream';
  if (['jose', 'jws', 'jwt'].includes(type.toLowerCase())) {
    const signed = new TextDecoder().decode(plain);
    return { ...readJws(signed), signed };
  }
  return {
    data: plain,
    type,
    ...(text(header.filename) === undefined ? {} : { filename: text(header.filename) }),
  };
}
