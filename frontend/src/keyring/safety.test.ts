// ways a key could be lost or silently changed
import { describe, expect, it } from 'vitest';
import { deriveKey } from '../engine/math';
import { fingerprint, utf8 } from '../engine/encoding';
import { publicPem, privatePem } from '../engine/standard/pem';
import { openJwe, sealJwe } from '../engine/standard/jose';
import { openRaw, sealRaw } from '../engine/standard/raw';
import refs from '../engine/__vectors__/reference-vectors.json';
import { removeAccountData } from '../auth/removeAccountData';
import { cleanName, parseKeyFile } from './files';
import { isChecked, Keyring, MAX_SAVED_ENTRIES } from './store';
import { signatureNote } from '../features/messages/people';

const key = deriveKey(61n, 53n, 17n);
const second = deriveKey(67n, 71n, 17n);
const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_KEY = `rsa-lab.keyring:account:${ACCOUNT}`;

function memory() {
  const values = new Map<string, string>();
  return {
    values,
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
    removeItem: (k: string) => void values.delete(k),
    clear: () => values.clear(),
  };
}
async function open(storage: ReturnType<typeof memory>, name = 'rsa-lab.keyring') {
  const store = new Keyring(storage, name);
  await store.ready;
  return store;
}
const secrets = (storage: ReturnType<typeof memory>, name = 'rsa-lab.keyring') =>
  (JSON.parse(storage.getItem(name) ?? '{"entries":[]}').entries as { private?: unknown }[]).filter(
    (entry) => entry.private,
  ).length;
const publicValue = async (id: string, name: string, k = key) => ({
  id,
  name,
  n: String(k.n),
  e: String(k.e),
  fingerprint: await fingerprint({ n: k.n, e: k.e }),
});

describe('restoring a private key', () => {
  it('attaches an imported private key to the synced public copy and saves it', async () => {
    const storage = memory();
    const store = await open(storage, ACCOUNT_KEY);
    const synced = await store.addPublicMine(await publicValue(crypto.randomUUID(), 'Synced'));
    expect(synced.privateKey).toBeUndefined();
    store.setRememberPrivate(true);

    const restored = await store.importFile(privatePem(key));

    expect(restored.id).toBe(synced.id);
    expect(restored.privateKey?.d).toBeDefined();
    expect(restored.name).toBe('Synced');
    expect((await open(storage, ACCOUNT_KEY)).get(synced.id)?.privateKey).toBeDefined();
  });
});

describe('two tabs', () => {
  it('a tab that only knows the public copy keeps the saved private key', async () => {
    const storage = memory();
    const stale = await open(storage, ACCOUNT_KEY);
    const writer = await open(storage, ACCOUNT_KEY);
    writer.setRememberPrivate(true);
    const mine = await writer.addMine(key, 'Laptop');
    // the stale tab learns of the key from the cloud, without its private part
    const value = await publicValue(mine.id, 'Laptop');
    await stale.applyCloudPublicData(
      { publicKeys: [], contacts: [] },
      { publicKeys: [value], contacts: [] },
    );
    expect(secrets(storage, ACCOUNT_KEY)).toBe(1);
    await stale.reload();
    expect(stale.get(mine.id)?.privateKey).toBeDefined();
  });

  it('takes in a removed check mark before it can be sent back', async () => {
    const storage = memory();
    const first = await open(storage);
    const contact = await first.addContact({ n: key.n, e: key.e }, 'Sara');
    first.setVerified(contact.id, true);
    const other = await open(storage);
    first.setVerified(contact.id, false);
    await other.reload();
    expect(other.get(contact.id)?.verified).toBe(false);
  });

  it('does not bring back what another tab deleted', async () => {
    const storage = memory();
    const first = await open(storage);
    first.setRememberPrivate(true);
    const mine = await first.addMine(key, 'Old');
    const other = await open(storage);
    first.remove(mine.id);
    // the other tab saves something else before it has heard about the deletion
    other.setRememberPrivate(false);
    other.setRememberPrivate(true);
    expect((await open(storage)).get(mine.id)).toBeUndefined();
    await other.reload();
    expect(other.get(mine.id)).toBeUndefined();
  });

  it('keeps a private key that only this tab holds, and shows new entries', async () => {
    const storage = memory();
    const mineOnly = await open(storage);
    const temporary = await mineOnly.addMine(key, 'Temporary');
    const other = await open(storage);
    const contact = await other.addContact({ n: second.n, e: second.e }, 'New');
    await mineOnly.reload();
    expect(mineOnly.get(temporary.id)?.privateKey).toBeDefined();
    expect(mineOnly.get(contact.id)?.name).toBe('New');
    expect(mineOnly.hasUnsavedPrivateKey()).toBe(true);
  });
});

describe('sync', () => {
  async function synced(remember: boolean) {
    const storage = memory();
    const store = await open(storage, ACCOUNT_KEY);
    store.setRememberPrivate(remember);
    const mine = await store.addMine(key, 'Laptop');
    const value = await publicValue(mine.id, 'Laptop');
    // first sync marks it as cloud managed
    await store.applyCloudPublicData(
      { publicKeys: [value], contacts: [] },
      { publicKeys: [value], contacts: [] },
    );
    return { storage, store, mine, value };
  }

  it('keeps the private key when the cloud no longer lists the key', async () => {
    const { storage, store, mine, value } = await synced(true);
    await store.applyCloudPublicData(
      { publicKeys: [value], contacts: [] },
      { publicKeys: [], contacts: [] },
    );
    expect(store.get(mine.id)?.privateKey).toBeDefined();
    expect(store.get(mine.id)?.cloudManaged).toBeUndefined();
    expect((await open(storage, ACCOUNT_KEY)).get(mine.id)?.privateKey).toBeDefined();
  });

  it('never swaps a private key for different numbers', async () => {
    const { store, mine, value } = await synced(false);
    await store.applyCloudPublicData(
      { publicKeys: [value], contacts: [] },
      { publicKeys: [await publicValue(mine.id, 'Laptop', second)], contacts: [] },
    );
    expect(store.get(mine.id)?.key.n).toBe(key.n);
    expect(store.get(mine.id)?.privateKey).toBeDefined();
  });

  it('removes the check mark when a contact arrives with different numbers', async () => {
    const store = await open(memory(), ACCOUNT_KEY);
    const contact = await store.addContact({ n: key.n, e: key.e }, 'Sara');
    store.setVerified(contact.id, true);
    const before = { ...(await publicValue(contact.id, 'Sara')), verified: true };
    const after = { ...(await publicValue(contact.id, 'Sara', second)), verified: true };
    await store.applyCloudPublicData(
      { publicKeys: [], contacts: [before] },
      { publicKeys: [], contacts: [after] },
    );
    expect(store.get(contact.id)).toMatchObject({ verified: false });
    expect(store.get(contact.id)?.key.n).toBe(second.n);
  });
});

describe('reading storage again', () => {
  // the sync reads storage first and runs again whenever the keyring reports a change,
  // so a read that changes nothing must stay silent
  it.each([false, true])(
    'settles after the cloud drops a held key (remember: %s)',
    async (keep) => {
      const storage = memory();
      const store = await open(storage, ACCOUNT_KEY);
      store.setRememberPrivate(keep);
      const mine = await store.addMine(key, 'Laptop');
      const value = await publicValue(mine.id, 'Laptop');
      const listed = { publicKeys: [value], contacts: [] };
      await store.applyCloudPublicData(listed, listed);
      await store.reload();
      let changes = 0;
      store.subscribe(() => changes++);
      for (let round = 0; round < 3; round++) {
        await store.reload();
        const local = round === 0 ? listed : { publicKeys: [value], contacts: [] };
        await store.applyCloudPublicData(local, { publicKeys: [], contacts: [] });
      }
      expect(changes).toBe(1);
      expect(store.get(mine.id)?.privateKey).toBeDefined();
      expect(store.get(mine.id)?.cloudManaged).toBeUndefined();
    },
  );

  it('keeps a private key when storage holds different numbers under its id', async () => {
    const storage = memory();
    const holder = await open(storage, ACCOUNT_KEY);
    const mine = await holder.addMine(key, 'Held');
    const other = await open(storage, ACCOUNT_KEY);
    await other.addPublicMine(await publicValue(mine.id, 'Held', second));
    await holder.reload();
    expect(holder.get(mine.id)?.key.n).toBe(key.n);
    expect(holder.get(mine.id)?.privateKey).toBeDefined();
  });
});

describe('turning remembering off', () => {
  it('erases the secret of a synced key too, and still lists the key', async () => {
    const storage = memory();
    const store = await open(storage, ACCOUNT_KEY);
    store.setRememberPrivate(true);
    const mine = await store.addMine(key, 'Synced');
    const value = await publicValue(mine.id, 'Synced');
    await store.applyCloudPublicData(
      { publicKeys: [value], contacts: [] },
      { publicKeys: [value], contacts: [] },
    );
    store.setRememberPrivate(false);
    expect(secrets(storage, ACCOUNT_KEY)).toBe(0);
    const reopened = await open(storage, ACCOUNT_KEY);
    expect(reopened.get(mine.id)?.name).toBe('Synced');
    expect(reopened.get(mine.id)?.privateKey).toBeUndefined();
  });
});

describe('saved data', () => {
  it.each([['{not json'], ['{"version":2,"entries":[{"id":"precious"}]}']])(
    'is never overwritten when it cannot be read: %s',
    async (raw) => {
      const storage = memory();
      storage.setItem('rsa-lab.keyring', raw);
      const store = await open(storage);
      await store.addContact({ n: key.n, e: key.e }, 'Anyone');
      expect(storage.getItem('rsa-lab.keyring')).toBe(raw);
      expect(store.getState().storageProblem).toMatch('could not be read');
      store.clearAll();
      await store.addContact({ n: key.n, e: key.e }, 'Fresh');
      expect(storage.getItem('rsa-lab.keyring')).toContain('Fresh');
    },
  );

  it('refuses more entries than a device holds instead of dropping old ones', async () => {
    const entries = [];
    for (let i = 0; i < MAX_SAVED_ENTRIES; i++) {
      const n = BigInt(3233 + 2 * i);
      entries.push({
        id: `c${i}`,
        name: `C${i}`,
        source: 'contact',
        n: String(n),
        e: '17',
        fingerprint: await fingerprint({ n, e: 17n }),
        createdAt: i,
      });
    }
    const storage = memory();
    storage.setItem(
      'rsa-lab.keyring',
      JSON.stringify({ version: 1, rememberPrivate: false, activeId: null, entries }),
    );
    const store = await open(storage);
    await expect(store.addMine(key, 'One more')).rejects.toThrow('Delete some first');
    expect(storage.getItem('rsa-lab.keyring')).toContain('"c0"');
  });

  it('can be removed for one account without touching the guest', async () => {
    const storage = memory();
    const guest = await open(storage);
    await guest.addContact({ n: key.n, e: key.e }, 'Guest contact');
    const account = await open(storage, ACCOUNT_KEY);
    account.setRememberPrivate(true);
    await account.addMine(second, 'Account key');
    removeAccountData(ACCOUNT, storage as unknown as Storage);
    expect([...storage.values.keys()].filter((k) => k.startsWith(ACCOUNT_KEY))).toEqual([]);
    expect(storage.getItem('rsa-lab.keyring')).toContain('Guest contact');
  });
});

describe('imported values', () => {
  it('rejects public keys that cannot be real, and control characters in names', async () => {
    await expect(parseKeyFile(publicPem({ n: 3234n, e: 17n }))).rejects.toThrow('odd primes');
    await expect(parseKeyFile(publicPem({ n: 3229n, e: 17n }))).rejects.toThrow('odd primes');
    await expect(parseKeyFile(publicPem({ n: 3233n, e: 2n }))).rejects.toThrow('at least 3');
    await expect(parseKeyFile(publicPem({ n: 3233n, e: 17n }))).resolves.toBeDefined();
    expect(() => cleanName('a\u0085b')).toThrow('control characters');
  });

  const big = refs.keys.map((k) => deriveKey(BigInt(k.p), BigInt(k.q), BigInt(k.e))).at(-1)!;

  it('rejects a JWE whose tag or nonce has the wrong length', async () => {
    const token = await sealJwe(big, {
      data: utf8.encode('twenty bytes of text'),
      type: 'text/plain',
    });
    const parts = token.split('.');
    // the same bytes, with the line between ciphertext and tag moved
    const joined = Buffer.concat([parts[3], parts[4]].map((p) => Buffer.from(p, 'base64url')));
    const moved = [...parts];
    moved[3] = joined.subarray(0, -4).toString('base64url');
    moved[4] = joined.subarray(-4).toString('base64url');
    await expect(openJwe(moved.join('.'), [big])).rejects.toThrow('changed or is incomplete');
    parts[2] = parts[2].slice(0, 6);
    await expect(openJwe(parts.join('.'), [big])).rejects.toThrow('changed or is incomplete');
  });

  it('does not lose or guess textbook messages', async () => {
    await expect(sealRaw(big, Uint8Array.of(0, 65), 'textbook')).rejects.toThrow('zero byte');
    // two small keys of the same width can both turn one ciphertext into text
    const small = [deriveKey(257n, 263n, 17n), deriveKey(269n, 271n, 7n)];
    let ambiguous = 0;
    for (let code = 33; code < 127; code++) {
      const sealed = await sealRaw(small[0], utf8.encode(String.fromCharCode(code)), 'textbook');
      try {
        const opened = await openRaw(sealed, small);
        expect(opened.data).toEqual(utf8.encode(String.fromCharCode(code)));
      } catch (error) {
        expect(String(error)).toContain('More than one of your keys');
        ambiguous++;
      }
    }
    expect(ambiguous).toBeGreaterThan(0);
  });
});

describe('what a synced account is not allowed to decide', () => {
  const sync = (store: Keyring, contacts: object[], mine: object[] = [], before: object[] = []) =>
    store.applyCloudPublicData(
      { publicKeys: [], contacts: before as never },
      { publicKeys: mine as never, contacts: contacts as never },
    );

  it('cannot mark a contact as checked on this device', async () => {
    const storage = memory();
    const store = await open(storage, ACCOUNT_KEY);
    const bob = { ...(await publicValue(crypto.randomUUID(), 'Bob')), verified: true };
    await sync(store, [bob]);
    expect(isChecked(store.get(bob.id)!)).toBe(false);

    store.setVerified(bob.id, true);
    expect(isChecked(store.get(bob.id)!)).toBe(true);
    // the tick survives a reload
    expect(isChecked((await open(storage, ACCOUNT_KEY)).get(bob.id)!)).toBe(true);

    // a new row with the same name and another key
    const swapped = { ...(await publicValue(crypto.randomUUID(), 'Bob', second)), verified: true };
    await sync(store, [swapped], [], [bob]);
    expect(isChecked(store.get(swapped.id)!)).toBe(false);
  });

  it('drops the tick when sync changes the name, but not when you rename', async () => {
    const store = await open(memory(), ACCOUNT_KEY);
    const bob = { ...(await publicValue(crypto.randomUUID(), 'Bob')), verified: true };
    await sync(store, [bob]);
    store.setVerified(bob.id, true);
    store.rename(bob.id, 'Robert');
    expect(isChecked(store.get(bob.id)!)).toBe(true);
    const mine = { ...bob, name: 'Robert' };
    await sync(store, [{ ...mine, name: 'Carol' }], [], [mine]);
    expect(isChecked(store.get(bob.id)!)).toBe(false);
  });

  it('keeps ticks saved by a guest, and asks again for ones saved in an account', async () => {
    for (const [name, expected] of [
      ['rsa-lab.keyring', true],
      [ACCOUNT_KEY, false],
    ] as const) {
      const storage = memory();
      const old = { ...(await publicValue('c1', 'Sara')), source: 'contact', verified: true };
      storage.setItem(
        name,
        JSON.stringify({ version: 1, rememberPrivate: false, activeId: null, entries: [old] }),
      );
      expect(isChecked((await open(storage, name)).get('c1')!)).toBe(expected);
    }
  });

  it('cannot pass a planted key off as your own', async () => {
    const store = await open(memory(), ACCOUNT_KEY);
    const planted = await publicValue(crypto.randomUUID(), 'My key', second);
    await sync(store, [], [planted]);
    const note = signatureNote(
      { status: 'valid', sender: planted.fingerprint, name: 'My key' },
      store.getState().entries,
    );
    expect(note.tone).toBe('warn');
    expect(note.text).toContain('cannot confirm');
  });

  it('cannot delete your private key by reusing its id', async () => {
    const storage = memory();
    const store = await open(storage, ACCOUNT_KEY);
    store.setRememberPrivate(true);
    const mine = await store.importFile(privatePem(key));
    const spam = { ...(await publicValue(mine.id, 'Spam', second)), verified: false };
    await sync(store, [spam]);
    expect(store.getState().entries.filter((entry) => entry.id === mine.id)).toHaveLength(1);
    expect(store.get(mine.id)?.privateKey).toBeDefined();
    expect(secrets(storage, ACCOUNT_KEY)).toBe(1);
  });
});
