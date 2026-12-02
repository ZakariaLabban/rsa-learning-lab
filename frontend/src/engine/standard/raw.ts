// plain RSA ciphertext as base64: just the bytes C, with nothing added.
// OpenSSL reads this directly
import { decryptCrt, i2osp, os2ip, type PrivateKey, type PublicKey } from '../math';
import { concatAll, fromBase64, fromHex, toBase64 } from '../encoding';
import {
  capabilities,
  MAX_OAEP_BYTES,
  oaepBlockCount,
  oaepDecrypt,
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
    mode === 'oaep' ? await oaepEncryptBlocks(key, data) : textbookEncryptBytes(key, data);
  return toBase64(concatAll(blocks));
}

// far above what 100,000 bytes of text become with any key
const MAX_RAW_BYTES = 1024 * 1024;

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
  const result = concatAll(chunks);
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(result);
  } catch {
    return null;
  }
  return result;
}

// opens with one chosen private key. padding can be checked, so OAEP is tried before textbook
export async function openRaw(
  value: string,
  key: PrivateKey,
): Promise<{ data: Uint8Array; mode: BasicMode }> {
  const data = rawBytes(value);
  const { oaep, width } = capabilities(key);
  if (data.length % width === 0) {
    const count = data.length / width;
    if (oaep && count <= oaepBlockCount(key, MAX_OAEP_BYTES)) {
      const pieces: Uint8Array[] = [];
      try {
        for (let i = 0; i < count; i++)
          pieces.push(await oaepDecrypt(key, data.subarray(i * width, (i + 1) * width)));
        return { data: concatAll(pieces), mode: 'oaep' };
      } catch (cause) {
        // the first block shows whether the key and method fit. after that, every block must open
        if (pieces.length)
          throw new Error('Part of this message was changed, so it cannot be opened.', { cause });
      }
    }
    const plain = textbook(key, data);
    if (plain) return { data: plain, mode: 'textbook' };
  }
  throw new Error(
    'This private key cannot open this message. Choose the key it was locked for, and check that the message was copied completely. The lab reads RSA-OAEP with SHA-256, textbook RSA and standard JWE; OpenSSL’s default settings are different.',
  );
}
