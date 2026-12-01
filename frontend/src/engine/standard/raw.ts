// plain RSA ciphertext as base64: just the bytes C, with nothing added.
// OpenSSL reads this directly
import { decryptCrt, i2osp, os2ip, type PrivateKey, type PublicKey } from '../math';
import { concat, equalBytes, fromBase64, fromHex, toBase64 } from '../encoding';
import {
  BLOCKS_CHANGED,
  capabilities,
  MAX_OAEP_BLOCKS,
  MAX_TEXTBOOK_BLOCKS,
  oaepBlockLabel,
  oaepDecryptBlocks,
  oaepDecryptTrace,
  oaepEncryptBlocks,
  textbookEncryptBytes,
  type BasicMode,
} from '../rsa';

export async function sealRaw(key: PublicKey, data: Uint8Array, mode: BasicMode) {
  // with no blocks there is nothing to tie the result to a key
  if (mode === 'textbook' && !data.length)
    throw new RangeError('Type a message first. Textbook RSA cannot send an empty one.');
  if (mode === 'textbook') {
    // the numbers carry no length, so zero bytes at the start of the last block would vanish
    const size = capabilities(key).width - 1;
    if (data[Math.floor((data.length - 1) / size) * size] === 0)
      throw new RangeError(
        'Textbook RSA would lose a zero byte in this message. Use the hybrid or OAEP method.',
      );
  }
  // OAEP: one block when the message fits, otherwise one padded block per piece
  const blocks =
    mode === 'oaep'
      ? (await oaepEncryptBlocks(key, data)).ciphertexts
      : textbookEncryptBytes(key, data);
  return toBase64(concat(...blocks));
}

const MAX_RAW_BYTES = MAX_TEXTBOOK_BLOCKS * 256;

// accepts base64 (line breaks allowed, as OpenSSL writes them) or hexadecimal
export function rawBytes(value: string): Uint8Array {
  const packed = value.replace(/\s+/g, '');
  if (!packed) throw new Error('Paste the encrypted text first.');
  try {
    if (/^[0-9a-fA-F]+$/.test(packed) && packed.length % 2 === 0 && packed.length >= 64)
      return fromHex(packed);
    const plain = packed.replace(/-/g, '+').replace(/_/g, '/');
    return fromBase64(plain.padEnd(Math.ceil(plain.length / 4) * 4, '='), MAX_RAW_BYTES);
  } catch (cause) {
    throw new Error('This is not a complete encrypted message. Copy all of it.', { cause });
  }
}

// textbook blocks carry no check, so we only accept an answer that looks like a message:
// every block starts with a zero byte and the whole result is readable text
function textbook(key: PrivateKey, data: Uint8Array): Uint8Array | null {
  const { width, textbookText } = capabilities(key);
  if (!textbookText || !data.length) return null;
  const chunks: Uint8Array[] = [];
  for (let at = 0; at < data.length; at += width) {
    const c = os2ip(data.subarray(at, at + width));
    if (c >= key.n) return null;
    const m = decryptCrt(c, key).value;
    if (m >= 1n << BigInt(8 * (width - 1))) return null;
    let chunk = i2osp(m, width - 1);
    if (at + width >= data.length) {
      // the last block can be shorter than the others
      const first = chunk.findIndex((byte) => byte !== 0);
      chunk = chunk.subarray(first < 0 ? chunk.length : first);
    }
    chunks.push(chunk);
  }
  const result = concat(...chunks);
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(result);
  } catch {
    return null;
  }
  return result;
}

export async function openRaw<K extends PrivateKey>(
  value: string,
  keys: readonly K[],
): Promise<{ data: Uint8Array; mode: BasicMode; key: K }> {
  const data = rawBytes(value);
  const fitting = keys.filter((key) => data.length % capabilities(key).width === 0);
  // padding can be checked, so every key gets an OAEP try before textbook is considered.
  // the first block shows whether the key is right; after that, a failing block means the
  // message was changed, and nothing is returned
  for (const key of fitting) {
    const { oaep, width } = capabilities(key);
    const count = data.length / width;
    if (!oaep || count > MAX_OAEP_BLOCKS) continue;
    const blocks = Array.from({ length: count }, (_, i) =>
      data.subarray(i * width, (i + 1) * width),
    );
    try {
      await oaepDecryptTrace(key, blocks[0], oaepBlockLabel(0, count));
    } catch {
      continue; // not this key, or not OAEP
    }
    try {
      return { data: (await oaepDecryptBlocks(key, blocks)).message, mode: 'oaep', key };
    } catch (cause) {
      throw new Error(BLOCKS_CHANGED, { cause });
    }
  }
  const answers: { data: Uint8Array; mode: BasicMode; key: K }[] = [];
  for (const key of fitting) {
    const result = textbook(key, data);
    if (result && !answers.some((answer) => equalBytes(answer.data, result)))
      answers.push({ data: result, mode: 'textbook', key });
  }
  if (answers.length === 1) return answers[0];
  // textbook RSA has no check, so with two readable answers we cannot tell which is right
  if (answers.length > 1)
    throw new Error(
      'More than one of your keys gives readable text, and textbook RSA cannot tell which is right. Choose one under “Choose the private key”.',
    );
  throw new Error(
    'None of your private keys can open this. Check that it was encrypted for one of your keys and copied completely. The lab reads RSA-OAEP with SHA-256, textbook RSA and standard JWE; OpenSSL’s default settings are different.',
  );
}
