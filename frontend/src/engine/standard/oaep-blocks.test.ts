// OAEP block by block, for messages longer than one RSA block. Checked against node's own
// crypto (OpenSSL underneath): every block must be ordinary RSA-OAEP with SHA-256, and the
// only addition is the OAEP label that names the block's place.
import {
  constants,
  createPrivateKey,
  createPublicKey,
  privateDecrypt,
  publicEncrypt,
} from 'node:crypto';
import { describe, expect, it } from 'vitest';
import refs from '../__vectors__/reference-vectors.json';
import { bitLength, deriveKey, type PrivateKey } from '../math';
import { concat, fromBase64, toBase64, utf8 } from '../encoding';
import {
  BLOCKS_CHANGED,
  capabilities,
  MAX_OAEP_BLOCKS,
  oaepBlockCount,
  oaepBlockLabel,
  oaepBlocksMaxBytes,
  oaepDecryptBlocks,
  oaepEncrypt,
  oaepEncryptBlocks,
  oaepEncryptTrace,
} from '../rsa';
import { privatePem, publicPem } from './pem';
import { openRaw, sealRaw } from './raw';

const all = refs.keys.map((k) => deriveKey(BigInt(k.p), BigInt(k.q), BigInt(k.e)));
const k2048 = all.find((k) => bitLength(k.n) === 2048)!;
const k1024 = all.find((k) => bitLength(k.n) === 1024)!;
const other2048 = all.filter((k) => bitLength(k.n) === 2048).find((k) => k !== k2048);
const OAEP = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };
const nodePrivate = (key: PrivateKey) => createPrivateKey(privatePem(key));
const nodePublic = (key: PrivateKey) => createPublicKey(publicPem(key));
// block 1: its place. every later block: its place, then the first block's ciphertext
const label = (i: number, n: number, first?: Uint8Array) =>
  Buffer.concat([
    Buffer.from(`RSAcademy OAEP block ${i + 1} of ${n}`),
    i > 0 ? Buffer.from(first!) : Buffer.alloc(0),
  ]);
// a message whose every byte depends on its position, so a moved byte cannot go unnoticed
const pattern = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 7 + 13) % 256);
const seeds = (count: number, start = 1) =>
  Array.from({ length: count }, (_, i) => new Uint8Array(32).fill((start + i) % 256));
const split = (key: PrivateKey, sealed: string) => {
  const bytes = fromBase64(sealed, 1 << 20),
    { width } = capabilities(key);
  expect(bytes.length % width).toBe(0);
  return Array.from({ length: bytes.length / width }, (_, i) =>
    bytes.slice(i * width, (i + 1) * width),
  );
};
const join = (blocks: Uint8Array[]) => toBase64(concat(...blocks));

describe('OAEP block sizes', () => {
  it('fits 190 bytes per block with 2048 bits and 62 with 1024 bits', () => {
    expect(capabilities(k2048).oaepMaxBytes).toBe(190);
    expect(capabilities(k1024).oaepMaxBytes).toBe(62);
    expect(oaepBlocksMaxBytes(k2048)).toBe(190 * MAX_OAEP_BLOCKS);
    expect(oaepBlocksMaxBytes(k1024)).toBe(62 * MAX_OAEP_BLOCKS);
  });
  it.each([
    [0, 1],
    [1, 1],
    [189, 1],
    [190, 1],
    [191, 2],
    [380, 2],
    [381, 3],
    [190 * MAX_OAEP_BLOCKS, MAX_OAEP_BLOCKS],
  ])('a %i-byte message uses %i block(s)', async (length, count) => {
    expect(oaepBlockCount(k2048, length)).toBe(count);
    const sealed = await sealRaw(k2048, pattern(length), 'oaep');
    expect(split(k2048, sealed)).toHaveLength(count);
    const opened = await openRaw(sealed, [k2048]);
    expect(opened.mode).toBe('oaep');
    expect(opened.data).toEqual(pattern(length));
  });
  it.each([
    [62, 1],
    [63, 2],
    [62 * 5 + 1, 6],
  ])('with 1024 bits, %i bytes use %i block(s)', async (length, count) => {
    const sealed = await sealRaw(k1024, pattern(length), 'oaep');
    expect(split(k1024, sealed)).toHaveLength(count);
    expect((await openRaw(sealed, [k2048, k1024])).data).toEqual(pattern(length));
  });
  it('refuses one byte more than the block limit, and the wrong number of test seeds', async () => {
    const limit = oaepBlocksMaxBytes(k2048);
    await expect(sealRaw(k2048, pattern(limit + 1), 'oaep')).rejects.toThrow(
      `at most ${limit} bytes`,
    );
    await expect(oaepEncryptBlocks(k2048, pattern(191), seeds(1))).rejects.toThrow('test seed');
  });
});

describe('every block is standard RSA-OAEP', () => {
  it('a message that fits one block is unchanged: plain OAEP with the empty label', async () => {
    const message = pattern(190);
    const one = await oaepEncryptBlocks(k2048, message, seeds(1));
    expect(one.ciphertexts).toEqual([await oaepEncrypt(k2048, message, seeds(1)[0])]);
    expect(oaepBlockLabel(0, 1)).toEqual(new Uint8Array());
    // and OpenSSL opens it with its default OAEP settings
    const sealed = await sealRaw(k2048, message, 'oaep');
    expect(
      new Uint8Array(
        privateDecrypt({ key: nodePrivate(k2048), ...OAEP }, Buffer.from(sealed, 'base64')),
      ),
    ).toEqual(message);
  });
  it('OpenSSL opens each block with its label, and gets the right piece', async () => {
    const message = pattern(190 * 3 + 40);
    const blocks = split(k2048, await sealRaw(k2048, message, 'oaep'));
    expect(blocks).toHaveLength(4);
    const pieces = blocks.map(
      (block, i) =>
        new Uint8Array(
          privateDecrypt(
            { key: nodePrivate(k2048), ...OAEP, oaepLabel: label(i, 4, blocks[0]) },
            Buffer.from(block),
          ),
        ),
    );
    expect(pieces.map((p) => p.length)).toEqual([190, 190, 190, 40]);
    expect(concat(...pieces)).toEqual(message);
  });
  it('a block opened with the wrong label or no label is refused by OpenSSL too', async () => {
    const blocks = split(k2048, await sealRaw(k2048, pattern(400), 'oaep'));
    const open = (block: Uint8Array, oaepLabel?: Buffer) => () =>
      privateDecrypt({ key: nodePrivate(k2048), ...OAEP, oaepLabel }, Buffer.from(block));
    expect(open(blocks[0])).toThrow();
    expect(open(blocks[0], label(1, 3, blocks[0]))).toThrow();
    expect(open(blocks[0], label(0, 2))).toThrow();
    expect(open(blocks[0], label(0, 3))).not.toThrow();
    // a later block needs the first block in its label
    expect(open(blocks[1], Buffer.from('RSAcademy OAEP block 2 of 3'))).toThrow();
    expect(open(blocks[1], label(1, 3, blocks[2]))).toThrow();
    expect(open(blocks[1], label(1, 3, blocks[0]))).not.toThrow();
  });
  it('opens blocks made by OpenSSL with the same labels', async () => {
    const message = utf8.encode('A longer message made by another tool. '.repeat(20));
    const count = Math.ceil(message.length / 190);
    expect(count).toBeGreaterThan(1);
    const blocks: Buffer[] = [];
    for (let i = 0; i < count; i++)
      blocks.push(
        publicEncrypt(
          { key: nodePublic(k2048), ...OAEP, oaepLabel: label(i, count, blocks[0]) },
          message.subarray(i * 190, (i + 1) * 190),
        ),
      );
    const opened = await openRaw(Buffer.concat(blocks).toString('base64'), [k1024, k2048]);
    expect(opened).toMatchObject({ mode: 'oaep', key: k2048 });
    expect(opened.data).toEqual(message);
  });
  it('labels name the place and refuse impossible places', () => {
    expect(new TextDecoder().decode(oaepBlockLabel(0, 5))).toBe('RSAcademy OAEP block 1 of 5');
    const first = new Uint8Array([9, 8, 7]);
    expect(oaepBlockLabel(2, 5, first)).toEqual(
      new Uint8Array([...utf8.encode('RSAcademy OAEP block 3 of 5'), 9, 8, 7]),
    );
    expect(() => oaepBlockLabel(2, 5)).toThrow('first block');
    for (const [i, n] of [
      [0, 0],
      [-1, 2],
      [2, 2],
      [0, MAX_OAEP_BLOCKS + 1],
      [0.5, 2],
    ])
      expect(() => oaepBlockLabel(i, n)).toThrow('position');
  });
});

describe('OAEP blocks are random', () => {
  it('the same message never gives the same blocks', async () => {
    const message = pattern(600);
    const [a, b] = [
      split(k2048, await sealRaw(k2048, message, 'oaep')),
      split(k2048, await sealRaw(k2048, message, 'oaep')),
    ];
    a.forEach((block, i) => expect(block).not.toEqual(b[i]));
  });
  it('two identical pieces in one message give different blocks', async () => {
    const message = new Uint8Array(190 * 3).fill(65); // AAAA… : three identical pieces
    const blocks = split(k2048, await sealRaw(k2048, message, 'oaep'));
    expect(new Set(blocks.map((b) => toBase64(b))).size).toBe(3);
    // even with the same seed, the labels keep the blocks apart
    const fixed = await oaepEncryptBlocks(k2048, message, [seeds(1)[0], seeds(1)[0], seeds(1)[0]]);
    expect(new Set(fixed.ciphertexts.map((b) => toBase64(b))).size).toBe(3);
  });
});

describe('changed blocks are refused, never half-opened', () => {
  const message = pattern(190 * 4 + 25); // 5 blocks
  const sealedOnce = sealRaw(k2048, message, 'oaep');
  const variants = async () => {
    const b = split(k2048, await sealedOnce);
    const flipped = b.map((x) => x.slice());
    flipped[2][100] ^= 1;
    return {
      'two blocks swapped': [b[0], b[2], b[1], b[3], b[4]],
      'last two swapped': [b[0], b[1], b[2], b[4], b[3]],
      'last block removed': b.slice(0, 4),
      'first block removed': b.slice(1),
      'a middle block removed': [b[0], b[1], b[3], b[4]],
      'a block repeated': [b[0], b[1], b[1], b[2], b[3], b[4]],
      'an extra block added': [...b, b[4]],
      'one bit flipped in a middle block': flipped,
      reversed: [...b].reverse(),
    } as Record<string, Uint8Array[]>;
  };
  it('the untouched message opens', async () => {
    expect((await openRaw(await sealedOnce, [k2048])).data).toEqual(message);
  });
  it.each([
    'two blocks swapped',
    'last two swapped',
    'last block removed',
    'first block removed',
    'a middle block removed',
    'a block repeated',
    'an extra block added',
    'one bit flipped in a middle block',
    'reversed',
  ])('%s', async (name) => {
    const blocks = (await variants())[name];
    await expect(oaepDecryptBlocks(k2048, blocks)).rejects.toThrow('Decryption failed');
    await expect(openRaw(join(blocks), [k2048])).rejects.toThrow(
      /changed, removed or moved|None of your private keys/,
    );
  });
  it('a change after the first block names the problem', async () => {
    const b = split(k2048, await sealedOnce);
    await expect(openRaw(join([b[0], b[1], b[3], b[2], b[4]]), [k2048])).rejects.toThrow(
      BLOCKS_CHANGED,
    );
  });
  it('blocks from two messages cannot be mixed, even in the same place', async () => {
    const a = split(k2048, await sealedOnce);
    const b = split(k2048, await sealRaw(k2048, pattern(190 * 4 + 25).reverse(), 'oaep'));
    expect(b).toHaveLength(5);
    for (let i = 1; i < 5; i++) {
      const mixed = a.map((block, j) => (j === i ? b[i] : block));
      await expect(openRaw(join(mixed), [k2048])).rejects.toThrow(BLOCKS_CHANGED);
    }
    // another message's first block: every later block then fails
    await expect(openRaw(join([b[0], ...a.slice(1)]), [k2048])).rejects.toThrow(BLOCKS_CHANGED);
  });
  it('refuses pieces that are not cut the way the sender cuts them', async () => {
    // correct labels, but a short piece in the middle, or an empty last piece
    const make = async (sizes: number[]) => {
      const blocks: Uint8Array[] = [];
      for (const [i, size] of sizes.entries()) {
        const blockLabel = oaepBlockLabel(i, sizes.length, blocks[0]);
        blocks.push(
          (await oaepEncryptTrace(k2048, pattern(size), undefined, blockLabel)).ciphertext,
        );
      }
      return blocks;
    };
    for (const sizes of [
      [190, 10, 5],
      [10, 190],
      [190, 0],
      [0, 0],
    ]) {
      const blocks = await make(sizes);
      await expect(oaepDecryptBlocks(k2048, blocks)).rejects.toThrow('Decryption failed');
      await expect(openRaw(join(blocks), [k2048])).rejects.toThrow();
    }
    // the same pieces cut properly are fine
    const good = await oaepDecryptBlocks(k2048, await make([190, 190, 7]));
    expect(good.message).toEqual(concat(pattern(190), pattern(190), pattern(7)));
  });
});

describe('keys and other formats', () => {
  it('the wrong key cannot open a long OAEP message', async () => {
    const sealed = await sealRaw(k2048, pattern(1000), 'oaep');
    const others = [k1024, ...(other2048 ? [other2048] : [])];
    await expect(openRaw(sealed, others)).rejects.toThrow('None of your private keys');
  });
  it('picks the right key out of several', async () => {
    const sealed = await sealRaw(k2048, pattern(1000), 'oaep');
    const opened = await openRaw(sealed, [k1024, ...(other2048 ? [other2048] : []), k2048]);
    expect(opened.key).toBe(k2048);
    expect(opened.data).toEqual(pattern(1000));
  });
  it('long textbook messages still open as textbook, not OAEP', async () => {
    const long = 'textbook text that needs several blocks. '.repeat(20);
    const opened = await openRaw(await sealRaw(k2048, utf8.encode(long), 'textbook'), [k2048]);
    expect(opened.mode).toBe('textbook');
    expect(new TextDecoder().decode(opened.data)).toBe(long);
  });
  it('does not try OAEP on more blocks than the limit', async () => {
    // 257 copies of a real OAEP block: no OAEP try, and textbook finds no readable text
    const [block] = split(k2048, await sealRaw(k2048, pattern(10), 'oaep'));
    const tooMany = join(Array.from({ length: MAX_OAEP_BLOCKS + 1 }, () => block));
    await expect(openRaw(tooMany, [k2048])).rejects.toThrow('None of your private keys');
  });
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
      const opened = await openRaw(sealed, [key]);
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
    const opened = await openRaw(await sealRaw(k2048, message, 'textbook'), [k2048]);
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
    await expect(openRaw(sealed, [k1024, ...(other2048 ? [other2048] : [])])).rejects.toThrow(
      'None of your private keys',
    );
  });
});
