// what the messages page does: encrypt, sign or both, then decrypt and verify with chosen keys
import { constants, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import refs from '../../engine/__vectors__/reference-vectors.json';
import { fingerprint, utf8 } from '../../engine/encoding';
import { bitLength, deriveKey, type PrivateKey } from '../../engine/math';
import { sealHybrid } from '../../engine/rsa';
import { publicPem, sealRaw } from '../../engine/standard';
import {
  runMessageJob,
  TEXT_TYPE,
  type MessageJob,
  type Opened,
  type Sealed,
  type Verified,
} from './model';

const all = refs.keys.map((k) => deriveKey(BigInt(k.p), BigInt(k.q), BigInt(k.e)));
const alice = all.find((k) => bitLength(k.n) === 2048)!;
const small = all.find((k) => bitLength(k.n) === 1024)!;
const jwk = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  format: 'jwk',
});
const big = (v?: string) => BigInt('0x' + Buffer.from(v!, 'base64url').toString('hex'));
const bob = deriveKey(big(jwk.p), big(jwk.q), big(jwk.e));
const tiny = deriveKey(61n, 53n, 17n);

const seal = async (
  method: 'hybrid' | 'oaep' | 'textbook',
  key: PrivateKey,
  text: string,
  signer?: PrivateKey,
) =>
  (await runMessageJob({
    type: 'seal',
    method,
    key,
    signer,
    data: utf8.encode(text),
    mime: TEXT_TYPE,
  })) as Sealed;
const signOnly = async (text: string, signer: PrivateKey, filename?: string) =>
  (await runMessageJob({
    type: 'sign',
    signer,
    data: utf8.encode(text),
    mime: filename ? 'application/pdf' : TEXT_TYPE,
    ...(filename ? { filename } : {}),
  })) as Sealed;
const open = async (text: string, key?: PrivateKey) =>
  (await runMessageJob({ type: 'open', text, key })) as Opened;
const check = async (signed: Opened['signed'], key: PrivateKey) => {
  const sender = { fingerprint: await fingerprint(key), key, name: 'x' };
  const job: MessageJob = { type: 'verify', signed: signed!, sender };
  return ((await runMessageJob(job)) as Verified).valid;
};
const LONG = 'A long message مرحبا 🙂, cut into blocks. '.repeat(30);

describe('encrypt, and encrypt and sign, with every method', () => {
  const cases = [
    ['hybrid', alice, 'jwe'],
    ['oaep', alice, 'oaep'],
    ['oaep', small, 'oaep'],
    ['textbook', alice, 'textbook'],
    ['textbook', small, 'textbook'],
    ['textbook', tiny, 'textbook'],
  ] as const;
  it.each(cases)('%s without a signature', async (method, key, format) => {
    const opened = await open((await seal(method, key, LONG)).text, key);
    expect([opened.format, opened.text, opened.signed]).toEqual([format, LONG, null]);
  });
  it.each(cases)('%s with a signature', async (method, key, format) => {
    const opened = await open((await seal(method, key, LONG, bob)).text, key);
    expect([opened.format, opened.text]).toEqual([format, LONG]);
    expect(await check(opened.signed, bob)).toBe(true);
    // only the chosen public key counts
    for (const wrong of [alice, small]) expect(await check(opened.signed, wrong)).toBe(false);
  });
  it('an empty message can be signed and encrypted', async () => {
    for (const method of ['hybrid', 'oaep', 'textbook'] as const) {
      const opened = await open((await seal(method, alice, '', bob)).text, alice);
      expect(opened.text).toBe('');
      expect(await check(opened.signed, bob)).toBe(true);
    }
  });
  it.each([
    ['hybrid', alice],
    ['oaep', alice],
    ['oaep', small],
    ['textbook', alice],
    ['textbook', tiny],
  ] as const)(
    '%s takes 100,000 signed bytes',
    async (method, key) => {
      const text = 'abcdefghij'.repeat(10_000);
      const opened = await open((await seal(method, key, text, bob)).text, key);
      expect(opened.text).toBe(text);
      expect(await check(opened.signed, bob)).toBe(true);
    },
    60_000,
  );
});

describe('sign only', () => {
  it('needs no private key to read, and any standard tool can verify it', async () => {
    const { text, format } = await signOnly(LONG, bob);
    expect(format).toBe('jws');
    const opened = await open(text);
    expect([opened.format, opened.text]).toEqual(['jws', LONG]);
    expect(await check(opened.signed, bob)).toBe(true);
    expect(await check(opened.signed, alice)).toBe(false);
    const [header, payload, signature] = text.split('.');
    expect(Buffer.from(payload, 'base64url').toString()).toBe(LONG);
    expect(
      verify(
        'sha256',
        Buffer.from(`${header}.${payload}`),
        {
          key: createPublicKey(publicPem(bob)),
          padding: constants.RSA_PKCS1_PSS_PADDING,
          saltLength: 32,
        },
        Buffer.from(signature, 'base64url'),
      ),
    ).toBe(true);
  });
  it('works for files, and survives line breaks added by a mail app', async () => {
    const { text } = await signOnly('file bytes', bob, 'report.pdf');
    const opened = await open(text.replace(/(.{60})/g, '$1\n'));
    expect([opened.text, opened.filename]).toEqual([null, 'report.pdf']);
    expect(Buffer.from(opened.data).toString()).toBe('file bytes');
    expect(await check(opened.signed, bob)).toBe(true);
  });
  it.each([0, 1, 2])('changing part %i makes it invalid or unreadable', async (part) => {
    const parts = (await signOnly('pay 10', bob)).text.split('.');
    const at = Math.floor(parts[part].length / 2);
    parts[part] =
      parts[part].slice(0, at) + (parts[part][at] === 'A' ? 'B' : 'A') + parts[part].slice(at + 1);
    const valid = await open(parts.join('.'))
      .then((opened) => check(opened.signed, bob))
      .catch(() => false);
    expect(valid).toBe(false);
  });
  it('a changed message does not pass with the old signature', async () => {
    const parts = (await signOnly('pay 10', bob)).text.split('.');
    parts[1] = Buffer.from('pay 99').toString('base64url');
    const opened = await open(parts.join('.'));
    expect(opened.text).toBe('pay 99');
    expect(await check(opened.signed, bob)).toBe(false);
  });
  it('a key too small for RSA-PSS cannot sign', async () => {
    await expect(signOnly('x', tiny)).rejects.toThrow();
  });
});

describe('the reader chooses the key', () => {
  it.each(['hybrid', 'oaep', 'textbook'] as const)(
    '%s: a wrong key opens nothing',
    async (method) => {
      const { text } = await seal(method, alice, 'for Alice', bob);
      for (const wrong of [bob, small])
        await expect(open(text, wrong)).rejects.toThrow('This private key cannot open');
      await expect(open(text)).rejects.toThrow('Choose the private key');
    },
  );
  it('a message from an older version opens and verifies the same way', async () => {
    const sealed = await sealHybrid(alice, { type: 'text', data: utf8.encode('old') }, bob);
    const opened = await open(sealed.envelope, alice);
    expect(opened.text).toBe('old');
    expect(await check(opened.signed, bob)).toBe(true);
    expect(await check(opened.signed, small)).toBe(false);
    await expect(open(sealed.envelope, bob)).rejects.toThrow('This private key cannot open');
  });
  it('text that only looks signed is shown as it is', async () => {
    for (const text of ['eyJ.not.signed', 'a.b.c']) {
      const opened = await open(await sealRaw(alice, utf8.encode(text), 'oaep'), alice);
      expect([opened.text, opened.signed]).toEqual([text, null]);
    }
  });
});
