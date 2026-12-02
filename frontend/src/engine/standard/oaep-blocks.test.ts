// longer messages: split into pieces, encrypt each piece on its own, join the blocks.
// checked against node's own crypto (OpenSSL underneath) with its ordinary settings
import {
  constants,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  privateDecrypt,
  publicEncrypt,
} from 'node:crypto';
import { describe, expect, it } from 'vitest';
import refs from '../__vectors__/reference-vectors.json';
import { bitLength, deriveKey, type PrivateKey } from '../math';
import { concatAll, fromBase64, toBase64, utf8 } from '../encoding';
import { capabilities, MAX_OAEP_BYTES, oaepBlockCount, oaepEncryptBlocks } from '../rsa';
import { privatePem, publicPem } from './pem';
import { openRaw, sealRaw } from './raw';

const all = refs.keys.map((k) => deriveKey(BigInt(k.p), BigInt(k.q), BigInt(k.e)));
const k2048 = all.find((k) => bitLength(k.n) === 2048)!;
const k1024 = all.find((k) => bitLength(k.n) === 1024)!;
// a second key of the same size, so a wrong key is really tried
const jwk = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  format: 'jwk',
});
const big = (v?: string) => BigInt('0x' + Buffer.from(v!, 'base64url').toString('hex'));
const other2048 = deriveKey(big(jwk.p), big(jwk.q), big(jwk.e));
const OAEP = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };
const nodePrivate = (key: PrivateKey) => createPrivateKey(privatePem(key));
const nodePublic = (key: PrivateKey) => createPublicKey(publicPem(key));
// every byte depends on its position
const pattern = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 7 + 13) % 256);
const split = (key: PrivateKey, sealed: string) => {
  const bytes = fromBase64(sealed, 1 << 20),
    { width } = capabilities(key);
  expect(bytes.length % width).toBe(0);
  return Array.from({ length: bytes.length / width }, (_, i) =>
    bytes.slice(i * width, (i + 1) * width),
  );
};
const join = (blocks: Uint8Array[]) => toBase64(concatAll(blocks));

describe('OAEP block sizes', () => {
  it('fits 190 bytes per block with 2048 bits and 62 with 1024 bits', () => {
    expect(capabilities(k2048).oaepMaxBytes).toBe(190);
    expect(capabilities(k1024).oaepMaxBytes).toBe(62);
    // 100,000 bytes of text, and room for a signature
    expect(MAX_OAEP_BYTES).toBe(140_000);
    expect(oaepBlockCount(k2048, 100_000)).toBe(527);
    expect(oaepBlockCount(k1024, 100_000)).toBe(1613);
  });
  it.each([
    [0, 1],
    [1, 1],
    [189, 1],
    [190, 1],
    [191, 2],
    [380, 2],
    [381, 3],
    [99_940, 526],
    [99_941, 527],
    [100_000, 527],
  ])(
    'a %i-byte message uses %i block(s)',
    async (length, count) => {
      expect(oaepBlockCount(k2048, length)).toBe(count);
      const sealed = await sealRaw(k2048, pattern(length), 'oaep');
      expect(split(k2048, sealed)).toHaveLength(count);
      const opened = await openRaw(sealed, k2048);
      expect(opened.mode).toBe('oaep');
      expect(opened.data).toEqual(pattern(length));
    },
    30_000,
  );
  it.each([
    [62, 1],
    [63, 2],
    [62 * 5 + 1, 6],
    [100_000, 1613],
  ])(
    'with 1024 bits, %i bytes use %i block(s)',
    async (length, count) => {
      const sealed = await sealRaw(k1024, pattern(length), 'oaep');
      expect(split(k1024, sealed)).toHaveLength(count);
      expect((await openRaw(sealed, k1024)).data).toEqual(pattern(length));
    },
    30_000,
  );
  it('refuses one byte more than the limit', async () => {
    for (const key of [k2048, k1024])
      await expect(sealRaw(key, pattern(140_001), 'oaep')).rejects.toThrow('at most 140000 bytes');
  });
});

describe('every block is standard RSA-OAEP', () => {
  const open = (key: PrivateKey, block: Uint8Array) =>
    new Uint8Array(privateDecrypt({ key: nodePrivate(key), ...OAEP }, Buffer.from(block)));
  it.each([
    [k2048, 190],
    [k1024, 62],
  ])('OpenSSL opens each block on its own, with its usual settings', async (key, size) => {
    const message = pattern(size * 3 + 40);
    const pieces = split(key, await sealRaw(key, message, 'oaep')).map((b) => open(key, b));
    expect(pieces.map((piece) => piece.length)).toEqual([size, size, size, 40]);
    expect(concatAll(pieces)).toEqual(message);
  });
  it.each([
    [k2048, 190],
    [k1024, 62],
    [k2048, 100],
  ])('opens blocks made by OpenSSL and joined, whatever the piece size', async (key, size) => {
    const message = utf8.encode('A longer message made by another tool. '.repeat(20));
    const blocks: Buffer[] = [];
    for (let at = 0; at < message.length; at += size)
      blocks.push(
        publicEncrypt({ key: nodePublic(key), ...OAEP }, message.subarray(at, at + size)),
      );
    const opened = await openRaw(Buffer.concat(blocks).toString('base64'), key);
    expect(opened.mode).toBe('oaep');
    expect(opened.data).toEqual(message);
  });
  it('is random: equal pieces, and the same message twice, give different blocks', async () => {
    const message = new Uint8Array(190 * 3).fill(65);
    const blocks = [
      ...(await oaepEncryptBlocks(k2048, message)),
      ...(await oaepEncryptBlocks(k2048, message)),
    ];
    expect(new Set(blocks.map((b) => toBase64(b))).size).toBe(6);
  });
});

describe('changed OAEP blocks', () => {
  const message = pattern(190 * 4 + 25);
  it.each([1, 2, 3, 4])('one bit changed in block index %i: nothing is returned', async (i) => {
    const blocks = split(k2048, await sealRaw(k2048, message, 'oaep'));
    blocks[i][100] ^= 1;
    await expect(openRaw(join(blocks), k2048)).rejects.toThrow('was changed');
  });
  it('a changed first block, or a cut-off message, is refused', async () => {
    const blocks = split(k2048, await sealRaw(k2048, message, 'oaep'));
    await expect(openRaw(toBase64(concatAll(blocks).slice(0, -1)), k2048)).rejects.toThrow(
      'This private key cannot open',
    );
    blocks[0][100] ^= 1;
    await expect(openRaw(join(blocks), k2048)).rejects.toThrow('This private key cannot open');
  });
  it('the blocks are independent: moved blocks open in their new order', async () => {
    // the known limit of encrypting block by block
    const m = pattern(570);
    const b = split(k2048, await sealRaw(k2048, m, 'oaep'));
    expect((await openRaw(join([b[1], b[0], b[2]]), k2048)).data).toEqual(
      concatAll([m.slice(190, 380), m.slice(0, 190), m.slice(380)]),
    );
  });
});

describe('keys and other formats', () => {
  it('only the chosen key is tried', async () => {
    const sealed = await sealRaw(k2048, pattern(1000), 'oaep');
    for (const wrong of [other2048, k1024])
      await expect(openRaw(sealed, wrong)).rejects.toThrow('This private key cannot open');
    expect((await openRaw(sealed, k2048)).data).toEqual(pattern(1000));
  });
  it('long textbook messages still open as textbook, not OAEP', async () => {
    const long = 'textbook text that needs several blocks. '.repeat(20);
    const opened = await openRaw(await sealRaw(k2048, utf8.encode(long), 'textbook'), k2048);
    expect(opened.mode).toBe('textbook');
    expect(new TextDecoder().decode(opened.data)).toBe(long);
  });
  it('does not try OAEP on more blocks than the limit', async () => {
    // one block too many: no OAEP try, and textbook finds no readable text
    const [block] = split(k2048, await sealRaw(k2048, pattern(10), 'oaep'));
    const tooMany = join(
      Array.from({ length: oaepBlockCount(k2048, MAX_OAEP_BYTES) + 1 }, () => block),
    );
    await expect(openRaw(tooMany, k2048)).rejects.toThrow('This private key cannot open');
  }, 30_000);
});

describe('long textbook messages', () => {
  const RAW = { padding: constants.RSA_NO_PADDING };
  const text = (length: number) =>
    utf8.encode(
      'Textbook RSA, block by block. '.repeat(Math.ceil(length / 30) + 1).slice(0, length),
    );
  it.each([
    [k2048, 100_000, 393],
    [k1024, 100_000, 788],
  ])(
    'a 100,000-byte message round-trips, cut into blocks one byte smaller than n',
    async (key, length, count) => {
      const message = text(length);
      const sealed = await sealRaw(key, message, 'textbook');
      const blocks = split(key, sealed);
      expect(blocks).toHaveLength(count);
      const opened = await openRaw(sealed, key);
      expect(opened.mode).toBe('textbook');
      expect(opened.data).toEqual(message);
      // each block is plain C = M^e mod n: OpenSSL with no padding gets the piece back
      const chunk = capabilities(key).width - 1;
      for (const i of [0, Math.floor(count / 2), count - 1]) {
        const plain = new Uint8Array(
          privateDecrypt({ key: nodePrivate(key), ...RAW }, Buffer.from(blocks[i])),
        );
        const piece = message.subarray(i * chunk, (i + 1) * chunk);
        expect(plain.subarray(plain.length - piece.length)).toEqual(piece);
        expect(plain.subarray(0, plain.length - piece.length).every((b) => b === 0)).toBe(true);
      }
    },
    30_000,
  );
  it('keeps multi-byte letters whole across block edges', async () => {
    const message = utf8.encode('مرحبا ✓ é 🙂 '.repeat(2000)); // letters of 1 to 4 bytes
    const opened = await openRaw(await sealRaw(k2048, message, 'textbook'), k2048);
    expect(new TextDecoder().decode(opened.data)).toBe(new TextDecoder().decode(message));
  }, 30_000);
  it('stays textbook: the same pieces give the same blocks (no randomness)', async () => {
    const message = new Uint8Array(255 * 3).fill(65);
    const blocks = split(k2048, await sealRaw(k2048, message, 'textbook'));
    expect(new Set(blocks.map((b) => toBase64(b))).size).toBe(1);
    expect(await sealRaw(k2048, message, 'textbook')).toBe(join(blocks));
  });
  it('the wrong key cannot open a long textbook message', async () => {
    const sealed = await sealRaw(k2048, text(5000), 'textbook');
    for (const wrong of [k1024, other2048])
      await expect(openRaw(sealed, wrong)).rejects.toThrow('This private key cannot open');
  });
  it('a tiny key with one byte per block takes 100,000 bytes too', async () => {
    const tiny = deriveKey(61n, 53n, 17n);
    const sealed = await sealRaw(tiny, text(100_000), 'textbook');
    expect(fromBase64(sealed, 1 << 20)).toHaveLength(200_000);
    expect((await openRaw(sealed, tiny)).data).toEqual(text(100_000));
    await expect(sealRaw(tiny, text(140_001), 'textbook')).rejects.toThrow('at most 140000 bytes');
  }, 30_000);
});
