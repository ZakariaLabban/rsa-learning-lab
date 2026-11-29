// typed and pasted things that used to be accepted, or refused with a confusing reason
import { describe, expect, it } from 'vitest';
import refs from '../engine/__vectors__/reference-vectors.json';
import { deriveKey } from '../engine/math';
import { fingerprint, utf8 } from '../engine/encoding';
import { openRaw, sealRaw } from '../engine/standard/raw';
import { isPrime } from '../features/lecture/model';
import { parseKeyFile, publicKeyFile } from './files';
import { Keyring } from './store';
import { lockKey } from './vault';

const full = deriveKey(BigInt(refs.keys[0].p), BigInt(refs.keys[0].q), BigInt(refs.keys[0].e));
const toy = deriveKey(61n, 53n, 17n);
async function fresh() {
  const store = new Keyring(null);
  await store.ready;
  return store;
}

describe('key imports', () => {
  it.each([
    ['', 'Paste a key or choose a key file first'],
    ['   \n', 'Paste a key or choose a key file first'],
    ['ssh-rsa AAAAB3Nza me@laptop', 'SSH format'],
    ['-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----', 'SSH format'],
    ['hello', 'Paste the whole key'],
  ])('explains what is wrong with %j', async (text, reason) => {
    await expect(parseKeyFile(text)).rejects.toThrow(reason);
  });

  it('refuses a modulus that is a square', async () => {
    const square = { n: full.p * full.p, e: 65537n };
    const file = publicKeyFile('square', square, await fingerprint(square));
    await expect(parseKeyFile(file)).rejects.toThrow('two odd primes');
  });
});

describe('contacts', () => {
  it('refuses a practice key as a person', async () => {
    const store = await fresh();
    for (const practice of store.getState().entries)
      await expect(store.addContact(practice.key, 'Sara')).rejects.toThrow('practice key');
  });

  it('removes characters that disguise a name', async () => {
    const store = await fresh();
    const added = await store.addContact({ n: toy.n, e: toy.e }, 'Sa​ra‮');
    expect(added.name).toBe('Sara');
    store.rename(added.id, '⁦Lina⁩');
    expect(store.get(added.id)!.name).toBe('Lina');
  });
});

describe('passwords for saved keys', () => {
  it.each([' '.repeat(14), 'aaaaaaaaaaaaaa', 'abababababab', '   short    '])(
    'refuses %j',
    async (password) => {
      await expect(lockKey(toy, await fingerprint(toy), password, 'account')).rejects.toThrow(
        /at least 12|too easy/,
      );
    },
  );
});

describe('large numbers', () => {
  it('does not call a known large composite prime', () => {
    // passes the first twelve prime bases
    expect(isPrime(3317044064679887385961981n)).toBe(false);
    expect(isPrime(2n ** 89n - 1n)).toBe(true);
  });
});

describe('empty textbook messages', () => {
  it('are not sent, because any key would open them', async () => {
    await expect(sealRaw(toy, utf8.encode(''), 'textbook')).rejects.toThrow('Type a message');
  });

  it('are not accepted as an answer', async () => {
    // a block that decrypts to nothing used to count as a result
    await expect(openRaw('AAAA', [toy])).rejects.toThrow();
  });
});
