// the standard formats, checked against node's own crypto (OpenSSL underneath)
import {
  constants,
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';
import { describe, expect, it } from 'vitest';
import refs from '../__vectors__/reference-vectors.json';
import { deriveKey, type PrivateKey } from '../math';
import { fingerprint, utf8 } from '../encoding';
import { teachingKey } from '../keys/keygen';
import { parseKeyFile } from '../../keyring/files';
import { openJwe, sealJwe } from './jose';
import { parsePem, privatePem, publicPem } from './pem';
import { openRaw, sealRaw } from './raw';

const keys = refs.keys.map((k) => deriveKey(BigInt(k.p), BigInt(k.q), BigInt(k.e)));
const [alice, bob] = [keys.at(-1)!, keys[0]];
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const b64u = (value: Uint8Array | string) => Buffer.from(value).toString('base64url');
const nodePrivate = (key: PrivateKey) => createPrivateKey(privatePem(key));
const nodePublic = (key: PrivateKey) => createPublicKey(publicPem(key));
const OAEP = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };
const PSS = { padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 };
const sender = async (key: PrivateKey, name: string) => ({
  key: { n: key.n, e: key.e },
  name,
  fingerprint: await fingerprint(key),
});

describe('PEM keys', () => {
  it.each([
    [17n, 11n, 7n],
    [61n, 53n, 17n],
    [4294967291n, 4294967279n, 65537n],
  ])('brings small teaching keys back from a download (p = %s)', async (p, q, e) => {
    const key = teachingKey(p, q, e);
    expect(await parseKeyFile(privatePem(key))).toMatchObject({ kind: 'pair', key: { d: key.d } });
    expect(await parseKeyFile(publicPem(key))).toMatchObject({ kind: 'public', key: { n: key.n } });
  });

  it('writes keys that OpenSSL reads, and reads them back', async () => {
    for (const key of keys) {
      expect(parsePem(publicPem(key))).toEqual({ kind: 'public', n: key.n, e: key.e });
      const pair = parsePem(privatePem(key));
      expect(pair).toMatchObject({ kind: 'pair', n: key.n, d: key.d, p: key.p, q: key.q });
      // node refuses malformed DER, and exports the same bytes when ours are canonical
      expect(nodePrivate(key).export({ type: 'pkcs8', format: 'pem' })).toBe(privatePem(key));
      expect(nodePublic(key).export({ type: 'spki', format: 'pem' })).toBe(publicPem(key));
    }
  });
  it.each([1024, 2048])('imports every PEM form OpenSSL writes (%i bits)', async (bits) => {
    const made = generateKeyPairSync('rsa', { modulusLength: bits });
    const seen = new Set<string>();
    for (const type of ['pkcs8', 'pkcs1'] as const) {
      const parsed = await parseKeyFile(String(made.privateKey.export({ type, format: 'pem' })));
      expect(parsed.kind).toBe('pair');
      seen.add(parsed.fingerprint);
    }
    for (const type of ['spki', 'pkcs1'] as const) {
      const parsed = await parseKeyFile(String(made.publicKey.export({ type, format: 'pem' })));
      expect(parsed.kind).toBe('public');
      seen.add(parsed.fingerprint);
    }
    expect(seen.size).toBe(1);
  });
  it('explains keys it cannot use', async () => {
    const made = generateKeyPairSync('rsa', { modulusLength: 3072 });
    await expect(
      parseKeyFile(String(made.publicKey.export({ type: 'spki', format: 'pem' }))),
    ).rejects.toThrow('1024/2048');
    const locked = made.privateKey.export({
      type: 'pkcs8',
      format: 'pem',
      cipher: 'aes-256-cbc',
      passphrase: 'example',
    });
    await expect(parseKeyFile(String(locked))).rejects.toThrow('Password-protected');
    const curve = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    await expect(
      parseKeyFile(String(curve.publicKey.export({ type: 'spki', format: 'pem' }))),
    ).rejects.toThrow('Only RSA');
    const good = publicPem(alice);
    for (const bad of [good.slice(0, 80), good.replace('MIIB', 'MIIC'), 'nothing here'])
      await expect(parseKeyFile(`${bad}`)).rejects.toThrow();
  });
});

describe('base64 ciphertext', () => {
  it('OAEP works in both directions', async () => {
    const secret = utf8.encode('standard OAEP ✓');
    const ours = await sealRaw(alice, secret, 'oaep');
    const theirs = privateDecrypt(
      { key: nodePrivate(alice), ...OAEP },
      Buffer.from(ours, 'base64'),
    );
    expect(text(theirs)).toBe('standard OAEP ✓');
    const external = publicEncrypt({ key: nodePublic(alice), ...OAEP }, secret);
    for (const form of [
      external.toString('base64'),
      external.toString('base64').replace(/(.{64})/g, '$1\n'),
      external.toString('hex'),
    ]) {
      const opened = await openRaw(form, [bob, alice]);
      expect([opened.mode, text(opened.data)]).toEqual(['oaep', 'standard OAEP ✓']);
    }
  });
  it('textbook works in both directions', async () => {
    const ours = Buffer.from(await sealRaw(alice, utf8.encode('plain'), 'textbook'), 'base64');
    const raw = { key: nodePrivate(alice), padding: constants.RSA_NO_PADDING };
    expect(privateDecrypt(raw, ours).toString('utf8').replace(/\0/g, '')).toBe('plain');
    const long = 'many blocks of textbook text. '.repeat(30);
    const sealed = await sealRaw(alice, utf8.encode(long), 'textbook');
    const opened = await openRaw(sealed, [bob, alice]);
    expect([opened.mode, text(opened.data)]).toEqual(['textbook', long]);
  });
  it('does not invent an answer with the wrong key or damaged text', async () => {
    for (const mode of ['oaep', 'textbook'] as const) {
      const sealed = await sealRaw(alice, utf8.encode('secret'), mode);
      await expect(openRaw(sealed, [bob])).rejects.toThrow('None of your private keys');
    }
    await expect(openRaw('', [alice])).rejects.toThrow('Paste');
    await expect(openRaw('not base64 !!', [alice])).rejects.toThrow('complete');
  });
});

describe('JWE and JWS', () => {
  // opens a token the way an independent tool would, using only node's crypto
  function independentOpen(token: string, key: PrivateKey) {
    const [header, wrapped, iv, body, tag] = token.split('.');
    const cek = privateDecrypt(
      { key: nodePrivate(key), ...OAEP },
      Buffer.from(wrapped, 'base64url'),
    );
    const cipher = createDecipheriv('aes-256-gcm', cek, Buffer.from(iv, 'base64url'));
    cipher.setAAD(Buffer.from(header, 'ascii'));
    cipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return {
      header: JSON.parse(Buffer.from(header, 'base64url').toString()),
      data: Buffer.concat([cipher.update(Buffer.from(body, 'base64url')), cipher.final()]),
    };
  }
  function independentSeal(header: object, data: Buffer, key: PrivateKey) {
    const head = b64u(JSON.stringify(header));
    const cek = randomBytes(32),
      iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', cek, iv);
    cipher.setAAD(Buffer.from(head, 'ascii'));
    const body = Buffer.concat([cipher.update(data), cipher.final()]);
    const wrapped = publicEncrypt({ key: nodePublic(key), ...OAEP }, cek);
    return [head, b64u(wrapped), b64u(iv), b64u(body), b64u(cipher.getAuthTag())].join('.');
  }

  it('can be opened without this app', async () => {
    const token = await sealJwe(alice, {
      data: utf8.encode('hello other tools'),
      type: 'text/plain',
    });
    const { header, data } = independentOpen(token, alice);
    expect(header).toMatchObject({ alg: 'RSA-OAEP-256', enc: 'A256GCM', cty: 'text/plain' });
    expect(data.toString()).toBe('hello other tools');
  });
  it('signs with PS256 inside the encrypted message', async () => {
    const token = await sealJwe(
      alice,
      { data: utf8.encode('signed'), type: 'text/plain', filename: 'note.txt' },
      bob,
    );
    const { header, data } = independentOpen(token, alice);
    expect(header.cty).toBe('jose');
    const [h, p, s] = data.toString().split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toMatchObject({ alg: 'PS256' });
    expect(
      verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        { key: nodePublic(bob), ...PSS },
        Buffer.from(s, 'base64url'),
      ),
    ).toBe(true);
    const opened = await openJwe(token, [alice], [await sender(bob, 'Bob')]);
    expect(opened.signature).toMatchObject({ status: 'valid', name: 'Bob' });
    expect([text(opened.data), opened.filename]).toEqual(['signed', 'note.txt']);
    expect((await openJwe(token, [alice])).signature.status).toBe('unknown-sender');
  });
  it('opens messages made elsewhere', async () => {
    const plain = independentSeal(
      { alg: 'RSA-OAEP-256', enc: 'A256GCM' },
      Buffer.from('from another tool'),
      alice,
    );
    const opened = await openJwe(plain, [bob, alice]);
    expect(text(opened.data)).toBe('from another tool');
    expect(opened.signature.status).toBe('unsigned');
    // signed elsewhere, without saying who signed
    const input = `${b64u('{"alg":"PS256"}')}.${b64u('who am i')}`;
    const jws = `${input}.${b64u(sign('sha256', Buffer.from(input), { key: nodePrivate(bob), ...PSS }))}`;
    const wrapped = independentSeal(
      { alg: 'RSA-OAEP-256', enc: 'A256GCM', cty: 'JWS' },
      Buffer.from(jws),
      alice,
    );
    const signed = await openJwe(wrapped, [alice], [await sender(bob, 'Bob')]);
    expect(signed.signature).toMatchObject({ status: 'valid', name: 'Bob' });
  });
  it('rejects changes, wrong keys and other algorithms', async () => {
    const token = await sealJwe(alice, { data: utf8.encode('careful'), type: 'text/plain' });
    await expect(openJwe(token, [bob])).rejects.toThrow('None of your private keys');
    const parts = token.split('.');
    for (const index of [3, 4]) {
      const changed = [...parts];
      changed[index] = (changed[index][0] === 'A' ? 'B' : 'A') + changed[index].slice(1);
      await expect(openJwe(changed.join('.'), [alice])).rejects.toThrow('changed');
    }
    await expect(openJwe(parts.slice(0, 4).join('.'), [alice])).rejects.toThrow('complete');
    const other = independentSeal({ alg: 'RSA-OAEP', enc: 'A256GCM' }, Buffer.from('x'), alice);
    await expect(openJwe(other, [alice])).rejects.toThrow('RSA-OAEP-256');
  });
});
