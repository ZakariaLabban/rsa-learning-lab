import { decryptCrt, encryptInt, i2osp, os2ip, type PrivateKey, type PublicKey } from '../math';
import { concat, oaepDecode, oaepEncode, utf8 } from '../encoding';
import { requireCapability } from './capabilities';

const FAILED = 'Decryption failed. Check the key and ciphertext.';
const EMPTY = new Uint8Array();

/** OAEP encryption that also returns the padded block EM (what RSA actually encrypts). */
export async function oaepEncryptTrace(
  key: PublicKey,
  message: Uint8Array,
  testSeed?: Uint8Array,
  label: Uint8Array = EMPTY,
): Promise<{ encoded: Uint8Array; ciphertext: Uint8Array }> {
  const { width, oaepMaxBytes } = requireCapability(key, 'oaep');
  if (message.length > oaepMaxBytes)
    throw new RangeError(`OAEP-SHA256 accepts at most ${oaepMaxBytes} bytes with this key.`);
  const encoded = await oaepEncode(message, width, testSeed, label);
  return { encoded, ciphertext: i2osp(encryptInt(os2ip(encoded), key), width) };
}

/**
 * RSAES-OAEP-ENCRYPT (RFC 8017 7.1.1), SHA-256 / MGF1-SHA256, empty label.
 * `testSeed` exists only for deterministic fixtures; production callers never pass it.
 */
export async function oaepEncrypt(
  key: PublicKey,
  message: Uint8Array,
  testSeed?: Uint8Array,
): Promise<Uint8Array> {
  return (await oaepEncryptTrace(key, message, testSeed)).ciphertext;
}

/** OAEP decryption that also returns the recovered padded block EM. Generic error on failure. */
export async function oaepDecryptTrace(
  key: PrivateKey,
  ciphertext: Uint8Array,
  label: Uint8Array = EMPTY,
): Promise<{ encoded: Uint8Array; message: Uint8Array }> {
  const { width } = requireCapability(key, 'oaep');
  try {
    if (ciphertext.length !== width) throw new Error();
    const value = os2ip(ciphertext);
    if (value >= key.n) throw new Error();
    const encoded = i2osp(decryptCrt(value, key).value, width);
    return { encoded, message: await oaepDecode(encoded, label) };
  } catch {
    throw new Error(FAILED);
  }
}

/** RSAES-OAEP-DECRYPT (RFC 8017 7.1.2). Every failure gives the same generic error. */
export async function oaepDecrypt(key: PrivateKey, ciphertext: Uint8Array): Promise<Uint8Array> {
  return (await oaepDecryptTrace(key, ciphertext)).message;
}

// ---- longer messages: OAEP block by block ----

/** Most blocks one message may use. Each block costs one private-key operation to open. */
export const MAX_OAEP_BLOCKS = 256;
export const BLOCKS_CHANGED =
  'Part of this message was changed, removed or moved, so it cannot be opened.';

/**
 * The OAEP label of block `index` (0-based) out of `count`. A message that fits in one block
 * keeps the empty label, so it stays plain RSA-OAEP that any tool opens. With several blocks,
 * each label names the block's place, so a moved, missing or extra block fails its check.
 * Every block after the first also carries the first block's ciphertext, so a block taken
 * from another message cannot be slipped in either.
 */
export function oaepBlockLabel(index: number, count: number, first?: Uint8Array): Uint8Array {
  if (
    !Number.isSafeInteger(count) ||
    !Number.isSafeInteger(index) ||
    count < 1 ||
    count > MAX_OAEP_BLOCKS ||
    index < 0 ||
    index >= count
  )
    throw new RangeError('Invalid OAEP block position.');
  if (count === 1) return EMPTY;
  const place = utf8.encode(`RSAcademy OAEP block ${index + 1} of ${count}`);
  if (index === 0) return place;
  if (!first?.length) throw new RangeError('Later OAEP blocks need the first block.');
  return concat(place, first);
}

/** How many OAEP blocks a message of `length` bytes needs (at least one). */
export function oaepBlockCount(key: PublicKey, length: number): number {
  const { oaepMaxBytes } = requireCapability(key, 'oaep');
  if (!Number.isSafeInteger(length) || length < 0) throw new RangeError('Invalid length.');
  return Math.max(1, Math.ceil(length / oaepMaxBytes));
}

/** Largest message, in bytes, that fits in MAX_OAEP_BLOCKS blocks with this key. */
export function oaepBlocksMaxBytes(key: PublicKey): number {
  return requireCapability(key, 'oaep').oaepMaxBytes * MAX_OAEP_BLOCKS;
}

/**
 * Splits the message into pieces of at most `oaepMaxBytes` (190 bytes for 2048 bits), pads
 * each with OAEP and encrypts it on its own. Every block but the last is full.
 * `testSeeds` (one per block) exist only for deterministic fixtures.
 */
export async function oaepEncryptBlocks(
  key: PublicKey,
  message: Uint8Array,
  testSeeds?: readonly Uint8Array[],
): Promise<{ encoded: Uint8Array[]; ciphertexts: Uint8Array[] }> {
  const { oaepMaxBytes } = requireCapability(key, 'oaep');
  const count = oaepBlockCount(key, message.length);
  if (count > MAX_OAEP_BLOCKS)
    throw new RangeError(
      `OAEP blocks accept at most ${oaepBlocksMaxBytes(key)} bytes with this key (${MAX_OAEP_BLOCKS} blocks).`,
    );
  if (testSeeds && testSeeds.length !== count) throw new RangeError('One test seed per block.');
  const encoded: Uint8Array[] = [],
    ciphertexts: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const piece = message.subarray(i * oaepMaxBytes, (i + 1) * oaepMaxBytes);
    const block = await oaepEncryptTrace(
      key,
      piece,
      testSeeds?.[i],
      oaepBlockLabel(i, count, ciphertexts[0]),
    );
    encoded.push(block.encoded);
    ciphertexts.push(block.ciphertext);
  }
  return { encoded, ciphertexts };
}

/**
 * Opens every block with its own label and joins the pieces. The result must be exactly what
 * oaepEncryptBlocks makes: full pieces, then one last piece that is not empty (unless the
 * whole message is one empty block). Anything else is refused.
 */
export async function oaepDecryptBlocks(
  key: PrivateKey,
  ciphertexts: readonly Uint8Array[],
): Promise<{ encoded: Uint8Array[]; message: Uint8Array }> {
  const { oaepMaxBytes } = requireCapability(key, 'oaep');
  const count = ciphertexts.length;
  if (count < 1 || count > MAX_OAEP_BLOCKS) throw new Error(FAILED);
  const encoded: Uint8Array[] = [],
    pieces: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const block = await oaepDecryptTrace(
      key,
      ciphertexts[i],
      oaepBlockLabel(i, count, ciphertexts[0]),
    );
    const last = i === count - 1;
    const size = block.message.length;
    if ((!last && size !== oaepMaxBytes) || (last && count > 1 && size === 0))
      throw new Error(FAILED);
    encoded.push(block.encoded);
    pieces.push(block.message);
  }
  return { encoded, message: concat(...pieces) };
}
