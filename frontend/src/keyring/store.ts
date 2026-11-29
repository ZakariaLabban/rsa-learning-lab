/**
 * The keyring: one shared store for every key the app uses.
 *
 * - "mine": my key pairs. Saved in this browser ONLY when rememberPrivate is on (off by default).
 * - "contact": other people's PUBLIC keys, with a verified flag. Always saved.
 * - "demo" / "lecture": built into the app, never saved, cannot be deleted.
 * Storage holds decimal strings in a versioned schema; anything invalid is dropped on load.
 * Several tabs share that storage. A saved private key is only erased when the user deletes
 * it, turns remembering off, or clears local data.
 */
import { bitLength, deriveKey, type PrivateKey, type PublicKey } from '../engine/math';
import { dataKeyAtRevision, localClearRevision } from '../auth/localDataKey';
import { fingerprint } from '../engine/encoding';
import demoKeys from './demo-keys.json';
import {
  checkPublicKey,
  cleanName,
  KeyFileError,
  parseKeyFile,
  privateFromParts,
  withoutHidden,
} from './files';

export type KeySource = 'mine' | 'contact' | 'demo' | 'lecture';
export type KeyEntry = {
  id: string;
  name: string;
  source: KeySource;
  key: PublicKey;
  /** Present when this device has the private part; cloud-only public keys omit it. */
  privateKey?: PrivateKey;
  /** Marks public-only entries that belong to the authenticated cloud keyring. */
  cloudManaged?: boolean;
  bits: number;
  fingerprint: string;
  /** Contacts only: the user compared the fingerprint with its owner. */
  verified?: boolean;
  /** What was checked on THIS device. It is never taken from the cloud, see isChecked. */
  checkedHere?: string;
  createdAt: number;
};
export type KeyringState = {
  ready: boolean;
  entries: readonly KeyEntry[];
  activeId: string | null;
  rememberPrivate: boolean;
  /** Set when saving or loading failed (for example, storage is blocked). */
  storageProblem?: string;
};
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const STORAGE_KEY = 'rsa-lab.keyring';
const SCHEMA_VERSION = 1;
/** How many keys and contacts one device can hold. */
export const MAX_SAVED_ENTRIES = 600;
const MAX_LOADED_ENTRIES = 2000;
const MAX_REMOVED_IDS = 500;
const UNREADABLE =
  'Saved keys on this device could not be read, so nothing will be saved over them. ' +
  'Use “Clear local data” on the Account page to start again.';

class UnreadableKeyring extends Error {}

const checkMark = (entry: Pick<KeyEntry, 'fingerprint' | 'name'>) =>
  `${entry.fingerprint}:${entry.name}`;

/**
 * True only when this contact was checked on this device, with this key and this name. The
 * cloud's "verified" alone is not enough: whoever controls the account could set it.
 */
export const isChecked = (entry: KeyEntry) =>
  entry.source === 'contact' && entry.verified === true && entry.checkedHere === checkMark(entry);

type StoredEntry = {
  id: string;
  name: string;
  source: 'mine' | 'contact';
  n: string;
  e: string;
  fingerprint: string;
  verified?: boolean;
  checkedHere?: string;
  private?: { p: string; q: string; d: string };
  cloudManaged?: boolean;
  createdAt: number;
};

type StoredKeyring = {
  version: number;
  rememberPrivate: boolean;
  activeId: string | null;
  entries: StoredEntry[];
  pendingCloudDeletes?: Record<string, string>;
  /** Entries the user deleted, so a tab opened earlier cannot bring them back. */
  removed?: string[];
};

function newId(): string {
  return crypto.randomUUID();
}

async function cloudMineEntry(
  value: { id: string; name: string; n: string; e: string; fingerprint: string },
  current?: KeyEntry,
): Promise<KeyEntry> {
  const key = { n: BigInt(value.n), e: BigInt(value.e) };
  checkPublicKey(key);
  const keyFingerprint = await fingerprint(key);
  if (keyFingerprint !== value.fingerprint)
    throw new KeyFileError('Public-key fingerprint mismatch.');
  const privateKey =
    current?.source === 'mine' && current.key.n === key.n && current.key.e === key.e
      ? current.privateKey
      : undefined;
  return {
    id: value.id,
    name: cleanName(value.name),
    source: 'mine',
    key,
    ...(privateKey ? { privateKey } : {}),
    cloudManaged: true,
    bits: bitLength(key.n),
    fingerprint: keyFingerprint,
    createdAt: current?.createdAt ?? Date.now(),
  };
}

type Numbers = { n: string; e: string };
const sameNumbers = (value: Numbers, entry: KeyEntry) =>
  value.n === String(entry.key.n) && value.e === String(entry.key.e);

// this device holds the secret but the cloud no longer lists the key
function localOnly(entry: KeyEntry): KeyEntry {
  const copy = { ...entry };
  delete copy.cloudManaged;
  return copy;
}

const sameEntry = (a: KeyEntry, b: KeyEntry) =>
  a.name === b.name &&
  a.source === b.source &&
  a.verified === b.verified &&
  a.checkedHere === b.checkedHere &&
  a.cloudManaged === b.cloudManaged &&
  Boolean(a.privateKey) === Boolean(b.privateKey) &&
  a.key.n === b.key.n &&
  a.key.e === b.key.e;

async function cloudContactEntry(
  value: {
    id: string;
    name: string;
    n: string;
    e: string;
    fingerprint: string;
    verified: boolean;
  },
  current?: KeyEntry,
): Promise<KeyEntry> {
  const key = { n: BigInt(value.n), e: BigInt(value.e) };
  checkPublicKey(key);
  const keyFingerprint = await fingerprint(key);
  if (keyFingerprint !== value.fingerprint)
    throw new KeyFileError('Public-key fingerprint mismatch.');
  return {
    id: value.id,
    name: cleanName(value.name),
    source: 'contact',
    key,
    cloudManaged: true,
    bits: bitLength(key.n),
    fingerprint: keyFingerprint,
    // different numbers are a different key, so nobody has checked them yet
    verified: value.verified === true && (!current || sameNumbers(value, current)),
    // stops matching by itself if the key or the name changes
    ...(current?.checkedHere ? { checkedHere: current.checkedHere } : {}),
    createdAt: current?.createdAt ?? Date.now(),
  };
}

async function builtins(): Promise<KeyEntry[]> {
  const make = async (
    id: string,
    name: string,
    source: 'demo' | 'lecture',
    privateKey: PrivateKey,
  ): Promise<KeyEntry> => ({
    id,
    name,
    source,
    key: { n: privateKey.n, e: privateKey.e },
    privateKey,
    bits: bitLength(privateKey.n),
    fingerprint: await fingerprint(privateKey),
    createdAt: 0,
  });
  const demos = await Promise.all(
    demoKeys.keys.map((k) =>
      make(
        `demo-${k.name.toLowerCase()}`,
        k.name,
        'demo',
        deriveKey(BigInt(k.p), BigInt(k.q), BigInt(k.e)),
      ),
    ),
  );
  const lecture = await make(
    'lecture',
    'Lecture key (p=17, q=11)',
    'lecture',
    deriveKey(17n, 11n, 7n),
  );
  return [...demos, lecture];
}

export class Keyring {
  private state: KeyringState = {
    ready: false,
    entries: [],
    activeId: null,
    rememberPrivate: false,
  };
  private listeners = new Set<() => void>();
  readonly ready: Promise<void>;
  private clearRevision: string | null;
  private memoryRevision = 0;
  private pendingCloudDeletes = new Map<string, string>();
  private pendingSaveBaseline: KeyringState | null = null;
  /** User deletions that are not in storage yet. */
  private removals = new Set<string>();
  /** Entries known to be in storage, to notice when another tab takes one away. */
  private savedIds = new Set<string>();

  constructor(
    private readonly storage: StorageLike | null,
    private readonly storageKey = STORAGE_KEY,
    private readonly readClearRevision: () => string | null = () => null,
  ) {
    this.clearRevision = readClearRevision();
    this.ready = this.load();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getState = (): KeyringState => this.state;

  get(id: string | null | undefined): KeyEntry | undefined {
    return this.state.entries.find((entry) => entry.id === id);
  }
  /** Keys that can decrypt or sign (mine, demo, lecture). */
  privateEntries(): KeyEntry[] {
    return this.state.entries.filter((entry) => entry.privateKey);
  }

  /** Adds one of my key pairs. Returns the existing entry if this key is already mine. */
  async addMine(privateKey: PrivateKey, name?: string): Promise<KeyEntry> {
    const revision = this.memoryRevision;
    await this.ready;
    const keyFingerprint = await fingerprint(privateKey);
    this.checkClear(revision);
    const existing = this.state.entries.find(
      (entry) => entry.source === 'mine' && entry.fingerprint === keyFingerprint,
    );
    if (existing) {
      if (existing.privateKey) return existing;
      // a synced copy without the private part: importing the backup restores it
      const restored = { ...existing, privateKey };
      this.replace(restored);
      return restored;
    }
    this.checkRoom();
    const count = this.state.entries.filter((entry) => entry.source === 'mine').length;
    const entry: KeyEntry = {
      id: newId(),
      name: cleanName(withoutHidden(name), `My key ${count + 1}`),
      source: 'mine',
      key: { n: privateKey.n, e: privateKey.e },
      privateKey,
      bits: bitLength(privateKey.n),
      fingerprint: keyFingerprint,
      createdAt: Date.now(),
    };
    this.update({ entries: [...this.state.entries, entry] });
    return entry;
  }

  /** Adds a public-only copy of one of the user's keys received from another device. */
  async addPublicMine(value: {
    id: string;
    name: string;
    n: string;
    e: string;
    fingerprint: string;
  }): Promise<KeyEntry> {
    const revision = this.memoryRevision;
    await this.ready;
    const key = { n: BigInt(value.n), e: BigInt(value.e) };
    checkPublicKey(key);
    const keyFingerprint = await fingerprint(key);
    if (keyFingerprint !== value.fingerprint)
      throw new KeyFileError('Public-key fingerprint mismatch.');
    this.checkClear(revision);
    const sameId = this.get(value.id);
    if (sameId && sameId.fingerprint !== keyFingerprint)
      throw new KeyFileError('A different key already uses this identifier.');
    const existing = this.state.entries.find(
      (entry) => entry.source === 'mine' && entry.fingerprint === keyFingerprint,
    );
    if (existing) {
      if (
        existing.id === value.id &&
        existing.name === cleanName(value.name) &&
        existing.cloudManaged === true
      )
        return existing;
      const managed = { ...existing, name: cleanName(value.name), cloudManaged: true };
      this.replace(managed);
      return managed;
    }
    const entry: KeyEntry = {
      id: value.id,
      name: cleanName(value.name),
      source: 'mine',
      key,
      cloudManaged: true,
      bits: bitLength(key.n),
      fingerprint: keyFingerprint,
      createdAt: Date.now(),
    };
    this.update({ entries: [...this.state.entries, entry] });
    return entry;
  }

  /** Merges an authenticated cloud snapshot into this account's local keyring. */
  async applyCloudPublicData(
    expected: {
      publicKeys: { id: string; name: string; n: string; e: string; fingerprint: string }[];
      contacts: {
        id: string;
        name: string;
        n: string;
        e: string;
        fingerprint: string;
        verified: boolean;
      }[];
    },
    next: {
      publicKeys: { id: string; name: string; n: string; e: string; fingerprint: string }[];
      contacts: {
        id: string;
        name: string;
        n: string;
        e: string;
        fingerprint: string;
        verified: boolean;
      }[];
    },
  ) {
    await this.ready;
    const expectedMine = new Map(expected.publicKeys.map((entry) => [entry.id, entry]));
    const expectedContacts = new Map(expected.contacts.map((entry) => [entry.id, entry]));
    const nextMine = new Map(next.publicKeys.map((entry) => [entry.id, entry]));
    const nextContacts = new Map(next.contacts.map((entry) => [entry.id, entry]));
    const mineIds = new Set([...expectedMine.keys(), ...nextMine.keys()]);
    const contactIds = new Set([...expectedContacts.keys(), ...nextContacts.keys()]);
    const currentMine = new Map(
      this.state.entries
        .filter((entry) => entry.source === 'mine')
        .map((entry) => [entry.id, entry]),
    );
    const currentContacts = new Map(
      this.state.entries
        .filter((entry) => entry.source === 'contact')
        .map((entry) => [entry.id, entry]),
    );
    const changedMine = new Map<string, KeyEntry | null>();
    const changedContacts = new Map<string, KeyEntry | null>();
    const valueOf = (entry: KeyEntry | undefined) =>
      entry
        ? {
            id: entry.id,
            name: entry.name,
            n: String(entry.key.n),
            e: String(entry.key.e),
            fingerprint: entry.fingerprint,
            ...(entry.source === 'contact' ? { verified: entry.verified === true } : {}),
          }
        : null;

    // a row that reuses another entry's id is ignored, so it cannot replace or delete a key
    const owner = new Map(this.state.entries.map((entry) => [entry.id, entry.source]));
    for (const id of mineIds) {
      if (owner.has(id) && owner.get(id) !== 'mine') continue;
      const current = currentMine.get(id);
      if (JSON.stringify(valueOf(current)) !== JSON.stringify(expectedMine.get(id) ?? null))
        continue;
      const target = nextMine.get(id);
      if (
        current?.cloudManaged &&
        JSON.stringify(target ?? null) === JSON.stringify(valueOf(current))
      )
        continue;
      if (current?.privateKey) {
        // sync never erases a private key, and never swaps it for different numbers
        if (!target) {
          if (current.cloudManaged) changedMine.set(id, localOnly(current));
          continue;
        }
        if (!sameNumbers(target, current)) continue;
      }
      changedMine.set(id, target ? await cloudMineEntry(target, current) : null);
    }
    for (const id of contactIds) {
      if (mineIds.has(id) || (owner.has(id) && owner.get(id) !== 'contact')) continue;
      const current = currentContacts.get(id);
      if (JSON.stringify(valueOf(current)) !== JSON.stringify(expectedContacts.get(id) ?? null))
        continue;
      const target = nextContacts.get(id);
      if (
        current?.cloudManaged &&
        JSON.stringify(target ?? null) === JSON.stringify(valueOf(current))
      )
        continue;
      changedContacts.set(id, target ? await cloudContactEntry(target, current) : null);
    }

    // Fingerprint checks above await. Recheck against the latest in-memory state before commit
    // so a user edit made during that work cannot be overwritten by this older cloud reply.
    for (const id of changedMine.keys()) {
      const current = this.state.entries.find(
        (entry) => entry.source === 'mine' && entry.id === id,
      );
      if (JSON.stringify(valueOf(current)) !== JSON.stringify(expectedMine.get(id) ?? null))
        changedMine.delete(id);
    }
    for (const id of changedContacts.keys()) {
      const current = this.state.entries.find(
        (entry) => entry.source === 'contact' && entry.id === id,
      );
      if (JSON.stringify(valueOf(current)) !== JSON.stringify(expectedContacts.get(id) ?? null))
        changedContacts.delete(id);
    }

    if (changedMine.size === 0 && changedContacts.size === 0) return;
    // changed entries keep their place in the list, new ones go to the end
    const entries = this.state.entries.flatMap((entry) => {
      const changes =
        entry.source === 'mine'
          ? changedMine
          : entry.source === 'contact'
            ? changedContacts
            : undefined;
      if (!changes?.has(entry.id)) return [entry];
      const next = changes.get(entry.id);
      changes.delete(entry.id);
      return next ? [next] : [];
    });
    for (const entry of [...changedMine.values(), ...changedContacts.values()])
      if (entry && !entries.some((other) => other.id === entry.id)) entries.push(entry);
    this.update({ entries });
  }

  /** Adds someone else's PUBLIC key as an unverified contact. */
  async addContact(key: PublicKey, name?: string): Promise<KeyEntry> {
    const revision = this.memoryRevision;
    await this.ready;
    checkPublicKey(key);
    const publicKey = { n: key.n, e: key.e },
      keyFingerprint = await fingerprint(publicKey);
    this.checkClear(revision);
    const existing = this.state.entries.find(
      (entry) => entry.source === 'contact' && entry.fingerprint === keyFingerprint,
    );
    if (existing)
      throw new KeyFileError(`This key is already saved as the contact "${existing.name}".`);
    // anyone can sign with a practice key, so it must never stand for a person
    const practice = this.state.entries.find(
      (entry) =>
        (entry.source === 'demo' || entry.source === 'lecture') &&
        entry.fingerprint === keyFingerprint,
    );
    if (practice)
      throw new KeyFileError(
        `This is the practice key “${practice.name}”. Its private key is public, so it cannot be saved as a person.`,
      );
    this.checkRoom();
    const count = this.state.entries.filter((entry) => entry.source === 'contact').length;
    const entry: KeyEntry = {
      id: newId(),
      name: cleanName(withoutHidden(name), `Contact ${count + 1}`),
      source: 'contact',
      key: publicKey,
      bits: bitLength(publicKey.n),
      fingerprint: keyFingerprint,
      verified: false,
      createdAt: Date.now(),
    };
    this.update({ entries: [...this.state.entries, entry] });
    return entry;
  }

  /** Imports an explicitly approved public contact while preserving its stable sync ID. */
  async addPublicContact(value: {
    id: string;
    name: string;
    n: string;
    e: string;
    fingerprint: string;
    verified: boolean;
  }): Promise<KeyEntry> {
    const revision = this.memoryRevision;
    await this.ready;
    const key = { n: BigInt(value.n), e: BigInt(value.e) };
    checkPublicKey(key);
    const keyFingerprint = await fingerprint(key);
    if (keyFingerprint !== value.fingerprint)
      throw new KeyFileError('Public-key fingerprint mismatch.');
    this.checkClear(revision);
    const byId = this.get(value.id);
    if (byId) {
      if (byId.source !== 'contact' || byId.fingerprint !== keyFingerprint)
        throw new KeyFileError('A different key already uses this identifier.');
      if (byId.cloudManaged) return byId;
      const managed = { ...byId, cloudManaged: true };
      this.replace(managed);
      return managed;
    }
    const duplicate = this.state.entries.find(
      (entry) => entry.source === 'contact' && entry.fingerprint === keyFingerprint,
    );
    if (duplicate) {
      const managed = { ...duplicate, cloudManaged: true };
      this.replace(managed);
      return managed;
    }
    const entry: KeyEntry = {
      id: value.id,
      name: cleanName(value.name),
      source: 'contact',
      key,
      cloudManaged: true,
      bits: bitLength(key.n),
      fingerprint: keyFingerprint,
      verified: value.verified === true,
      createdAt: Date.now(),
    };
    this.update({ entries: [...this.state.entries, entry] });
    return entry;
  }

  /** Imports a key file: a key pair becomes one of my keys, a public key becomes a contact. */
  async importFile(text: string, fallbackName?: string): Promise<KeyEntry> {
    const revision = this.memoryRevision;
    const parsed = await parseKeyFile(text);
    this.checkClear(revision);
    const name = parsed.name ?? fallbackName;
    return parsed.kind === 'pair'
      ? this.addMine(parsed.key, name)
      : this.addContact(parsed.key, name);
  }

  rename(id: string, name: string) {
    const entry = this.editable(id);
    const renamed = { ...entry, name: cleanName(withoutHidden(name)) };
    if (isChecked(entry)) renamed.checkedHere = checkMark(renamed);
    this.replace(renamed);
  }
  setVerified(id: string, verified: boolean) {
    const entry = this.editable(id);
    if (entry.source !== 'contact') throw new Error('Only contacts can be verified.');
    const next = { ...entry, verified };
    if (verified) next.checkedHere = checkMark(entry);
    else delete next.checkedHere;
    this.replace(next);
  }
  remove(id: string) {
    this.editable(id);
    this.removals.add(id);
    if (this.storageKey !== STORAGE_KEY) this.pendingCloudDeletes.set(id, newId());
    this.update({
      entries: this.state.entries.filter((entry) => entry.id !== id),
      activeId: this.state.activeId === id ? null : this.state.activeId,
    });
  }
  /** The active key is one of the keys with a private part (mine, demo or lecture). */
  setActive(id: string | null) {
    if (id !== null && !this.get(id)?.privateKey)
      throw new Error('Only a key with a private part can be the active key.');
    this.update({ activeId: id });
  }
  /** Turning this off prevents other open tabs from saving private keys again. */
  setRememberPrivate(rememberPrivate: boolean) {
    try {
      if (!this.storage) throw new Error('Browser storage unavailable.');
      this.storage.setItem(this.privatePreferenceKey, String(rememberPrivate));
    } catch {
      this.state = {
        ...this.state,
        storageProblem: 'This browser blocked changes to private-key storage.',
      };
      this.listeners.forEach((listener) => listener());
      return;
    }
    this.update({ rememberPrivate });
  }

  observePrivatePreference(key: string | null) {
    if (
      key !== this.privatePreferenceKey ||
      !this.state.rememberPrivate ||
      this.allowsPrivateKeys()
    )
      return;
    this.state = { ...this.state, rememberPrivate: false };
    this.listeners.forEach((listener) => listener());
  }

  /** Called for storage events, which come from other tabs. */
  observeStorage(key: string | null) {
    if (key === dataKeyAtRevision(this.storageKey, this.clearRevision)) void this.reload();
    else this.observePrivatePreference(key);
  }

  /** Takes in what other tabs saved. Private keys held only by this tab stay. */
  async reload(): Promise<void> {
    await this.ready;
    for (let attempt = 0; attempt < 3; attempt++) {
      // our own changes are not saved yet, so storage is behind this tab
      if (!this.storage || this.pendingSaveBaseline) return;
      const revision = this.memoryRevision;
      const key = dataKeyAtRevision(this.storageKey, this.clearRevision);
      let raw: string | null, data: StoredKeyring;
      try {
        raw = this.storage.getItem(key);
        if (!raw) return;
        data = parseStored(raw);
      } catch {
        return;
      }
      const remember = data.rememberPrivate === true && this.allowsPrivateKeys();
      const stored = new Map<string, KeyEntry>();
      for (const item of data.entries.slice(0, MAX_LOADED_ENTRIES)) {
        const entry = await restore(item, remember, this.storageKey === STORAGE_KEY);
        if (entry) stored.set(entry.id, entry);
      }
      if (revision !== this.memoryRevision || this.clearRevision !== this.readClearRevision())
        return;
      // saved again while we were reading: start over
      if (this.storage.getItem(key) !== raw) continue;
      return this.merge(stored, new Set(data.removed), remember);
    }
  }

  private merge(stored: Map<string, KeyEntry>, removed: Set<string>, remember: boolean) {
    const known = new Set(stored.keys());
    let unsaved = false;
    const entries: KeyEntry[] = [];
    for (const entry of this.state.entries) {
      if (entry.source === 'demo' || entry.source === 'lecture') {
        entries.push(entry);
        continue;
      }
      const other = stored.get(entry.id);
      stored.delete(entry.id);
      if (removed.has(entry.id)) continue;
      const sameKey = other?.key.n === entry.key.n && other.key.e === entry.key.e;
      if (other && (sameKey || !entry.privateKey)) {
        const secret = other.privateKey ?? (sameKey ? entry.privateKey : undefined);
        if (secret && !other.privateKey) unsaved = true;
        const next = secret ? { ...other, privateKey: secret } : other;
        entries.push(sameEntry(entry, next) ? entry : next);
      } else if (entry.privateKey) {
        unsaved = true;
        entries.push(entry);
      } else if (!this.savedIds.has(entry.id)) entries.push(entry);
    }
    for (const entry of stored.values()) if (!removed.has(entry.id)) entries.push(entry);
    this.savedIds = known;
    const rememberPrivate = unsaved
      ? this.state.rememberPrivate && this.allowsPrivateKeys()
      : remember;
    const activeId = entries.some((e) => e.id === this.state.activeId && e.privateKey)
      ? this.state.activeId
      : null;
    const before = this.state;
    // the sync runs again after every change, so a read that changes nothing stays silent
    if (
      activeId === before.activeId &&
      rememberPrivate === before.rememberPrivate &&
      entries.length === before.entries.length &&
      entries.every((entry, index) => entry === before.entries[index])
    )
      return;
    this.state = { ...before, entries, activeId, rememberPrivate };
    this.listeners.forEach((listener) => listener());
  }

  /** True when closing the tab would lose a private key. */
  hasUnsavedPrivateKey(): boolean {
    const { entries, rememberPrivate, storageProblem } = this.state;
    return (
      (!rememberPrivate || Boolean(storageProblem)) &&
      entries.some((entry) => entry.source === 'mine' && entry.privateKey)
    );
  }

  private checkRoom() {
    const saved = this.state.entries.filter(
      (entry) => entry.source === 'mine' || entry.source === 'contact',
    );
    if (saved.length >= MAX_SAVED_ENTRIES)
      throw new KeyFileError(
        `This device can hold ${MAX_SAVED_ENTRIES} keys and contacts. Delete some first.`,
      );
  }

  private get privatePreferenceKey() {
    return `${this.storageKey}:remember-private`;
  }

  private privateStoragePreference() {
    try {
      return this.storage?.getItem(this.privatePreferenceKey) ?? null;
    } catch {
      return 'false';
    }
  }

  private allowsPrivateKeys() {
    return this.privateStoragePreference() !== 'false';
  }
  /** Deletes my keys and contacts (memory and storage). Built-in keys stay. */
  clearAll() {
    try {
      this.storage?.removeItem(dataKeyAtRevision(this.storageKey, this.clearRevision));
      this.storage?.setItem(this.privatePreferenceKey, 'false');
    } finally {
      this.resetAfterClear();
    }
  }

  resetAfterClear() {
    this.clearRevision = this.readClearRevision();
    this.memoryRevision++;
    this.pendingSaveBaseline = null;
    this.removals.clear();
    this.savedIds.clear();
    this.state = {
      ...this.state,
      entries: this.state.entries.filter(
        (entry) => entry.source === 'demo' || entry.source === 'lecture',
      ),
      activeId: null,
      rememberPrivate: false,
      storageProblem: undefined,
    };
    this.listeners.forEach((listener) => listener());
  }

  private checkClear(revision: number) {
    if (revision !== this.memoryRevision || this.clearRevision !== this.readClearRevision()) {
      throw new Error('Local data was cleared. Please retry.');
    }
  }

  private editable(id: string): KeyEntry {
    const entry = this.get(id);
    if (!entry) throw new Error('That key no longer exists.');
    if (entry.source === 'demo' || entry.source === 'lecture')
      throw new Error('Built-in keys cannot be changed.');
    return entry;
  }
  private replace(entry: KeyEntry) {
    this.update({ entries: this.state.entries.map((e) => (e.id === entry.id ? entry : e)) });
  }
  private update(change: Partial<KeyringState>) {
    const previous = this.state;
    this.state = { ...previous, ...change };
    if (this.state.ready) {
      const baseline = this.pendingSaveBaseline ?? previous;
      this.pendingSaveBaseline =
        change.rememberPrivate === true ? { ...baseline, rememberPrivate: false } : baseline;
      if (this.save(this.pendingSaveBaseline)) this.pendingSaveBaseline = null;
    }
    this.listeners.forEach((listener) => listener());
  }

  private stripStoredPrivateKeys(key: string, current: string, data: StoredKeyring) {
    if (!this.storage || this.storage.getItem(key) !== current) return;
    this.storage.setItem(
      key,
      JSON.stringify({
        ...data,
        rememberPrivate: false,
        activeId: null,
        entries: data.entries
          .filter(
            (entry) =>
              entry?.source === 'contact' ||
              (entry?.source === 'mine' && entry.cloudManaged === true),
          )
          .map((entry) => ({
            id: entry.id,
            name: entry.name,
            source: entry.source,
            n: entry.n,
            e: entry.e,
            fingerprint: entry.fingerprint,
            ...(entry.cloudManaged ? { cloudManaged: true } : {}),
            ...(entry.source === 'contact' ? { verified: entry.verified === true } : {}),
            ...(entry.checkedHere ? { checkedHere: entry.checkedHere } : {}),
            createdAt: entry.createdAt,
          })),
      }),
    );
  }

  private readStoredKeyring(key: string): StoredKeyring | undefined {
    const raw = this.storage?.getItem(key);
    return raw ? parseStored(raw) : undefined;
  }

  /** Only explicit removals can become cloud deletions. */
  cloudDeleteIntents(): Map<string, string> {
    const key = dataKeyAtRevision(this.storageKey, this.clearRevision);
    let stored: Record<string, string> = {};
    try {
      stored = this.readStoredKeyring(key)?.pendingCloudDeletes ?? {};
    } catch {
      // In-memory removals still apply if browser storage is unavailable.
    }
    return new Map([...Object.entries(stored), ...this.pendingCloudDeletes]);
  }

  acknowledgeCloudDeletes(intents: ReadonlyMap<string, string>) {
    if (intents.size === 0 || this.clearRevision !== this.readClearRevision()) return;
    const key = dataKeyAtRevision(this.storageKey, this.clearRevision);
    for (const [id, token] of intents)
      if (this.pendingCloudDeletes.get(id) === token) this.pendingCloudDeletes.delete(id);
    try {
      const stored = this.readStoredKeyring(key);
      if (!stored?.pendingCloudDeletes) return;
      for (const [id, token] of intents)
        if (stored.pendingCloudDeletes[id] === token) delete stored.pendingCloudDeletes[id];
      this.storage?.setItem(key, JSON.stringify(stored));
    } catch {
      // A later successful sync can acknowledge the same intent.
    }
  }

  private save(previous: KeyringState): boolean {
    if (!this.storage || this.clearRevision !== this.readClearRevision()) return false;
    try {
      const key = dataKeyAtRevision(this.storageKey, this.clearRevision);
      const { entries, activeId } = this.state;
      const stored = this.readStoredKeyring(key);
      const preference = this.storage.getItem(this.privatePreferenceKey);
      const rememberPrivate = this.state.rememberPrivate && preference !== 'false';
      this.state = { ...this.state, rememberPrivate };

      const oldEntries = new Map(previous.entries.map((entry) => [entry.id, entry]));
      const removedIds = new Set(previous.entries.map((entry) => entry.id));
      for (const entry of entries) removedIds.delete(entry.id);
      // deletions made in any tab stay deleted, unless the same entry is added again
      const removed = new Set([...(stored?.removed ?? []), ...this.removals]);
      for (const entry of entries) if (!oldEntries.has(entry.id)) removed.delete(entry.id);
      // turning remembering off erases every saved secret. nothing else here may
      const forget = preference === 'false';
      const secrets = new Map(
        (forget ? [] : (stored?.entries ?? []))
          .filter((entry) => entry?.source === 'mine' && entry.private)
          .map((entry) => [entry.id, entry]),
      );

      // a secret saved under this id belongs to other numbers: leave that record alone
      const clashes = (entry: KeyEntry) => {
        const kept = secrets.get(entry.id);
        return Boolean(kept && !entry.privateKey && !sameNumbers(kept, entry));
      };
      // entries that stopped being synced because only this device holds their secret
      const unsynced = new Set(
        entries
          .filter((entry) => !entry.cloudManaged && oldEntries.get(entry.id)?.cloudManaged)
          .map((entry) => entry.id),
      );
      const changed: StoredEntry[] = entries
        .filter(
          (entry) =>
            !removed.has(entry.id) &&
            !clashes(entry) &&
            ((entry.source === 'contact' && (!stored || oldEntries.get(entry.id) !== entry)) ||
              (entry.source === 'mine' &&
                (entry.cloudManaged === true || (entry.privateKey && rememberPrivate)) &&
                (!stored || !previous.rememberPrivate || oldEntries.get(entry.id) !== entry))),
        )
        .map((entry) => {
          const kept = secrets.get(entry.id);
          const secret =
            entry.source !== 'mine'
              ? undefined
              : entry.privateKey && rememberPrivate
                ? {
                    p: String(entry.privateKey.p),
                    q: String(entry.privateKey.q),
                    d: String(entry.privateKey.d),
                  }
                : // another tab saved the secret and this one does not have it
                  kept && sameNumbers(kept, entry)
                  ? kept.private
                  : undefined;
          return {
            id: entry.id,
            name: entry.name,
            source: entry.source as 'mine' | 'contact',
            n: String(entry.key.n),
            e: String(entry.key.e),
            fingerprint: entry.fingerprint,
            ...(entry.cloudManaged ? { cloudManaged: true } : {}),
            ...(entry.source === 'contact' ? { verified: entry.verified === true } : {}),
            ...(entry.checkedHere ? { checkedHere: entry.checkedHere } : {}),
            ...(secret ? { private: secret } : {}),
            createdAt: entry.createdAt,
          };
        });
      // Apply this tab's changes to the current saved entries, including keys from other tabs.
      const changedIds = new Set(changed.map((entry) => entry.id));
      const keepSavedPrivate = stored?.rememberPrivate === true && preference !== 'false';
      const retained = (stored?.entries ?? [])
        .filter(
          (entry) =>
            (entry?.source === 'contact' ||
              (entry?.source === 'mine' &&
                (entry.cloudManaged === true || (Boolean(entry.private) && keepSavedPrivate)))) &&
            !removed.has(entry.id) &&
            (!(removedIds.has(entry.id) || unsynced.has(entry.id)) || secrets.has(entry.id)) &&
            !changedIds.has(entry.id),
        )
        .map((entry) => {
          const dropped = removedIds.has(entry.id) || unsynced.has(entry.id);
          if (!forget && !dropped) return entry;
          const copy = { ...entry };
          if (forget) delete copy.private;
          // dropped by sync but a secret is saved here, so it is no longer synced
          if (dropped) delete copy.cloudManaged;
          return copy;
        });
      const saved = [...retained, ...changed].sort((a, b) => a.createdAt - b.createdAt);
      const selected = stored && previous.activeId === activeId ? stored.activeId : activeId;
      const keepActive =
        selected !== null &&
        (saved.some((entry) => entry.id === selected) ||
          entries.some((entry) => entry.id === selected && entry.source !== 'mine'));
      const payload = {
        version: SCHEMA_VERSION,
        rememberPrivate: rememberPrivate || keepSavedPrivate || preference === 'true',
        activeId: keepActive ? selected : null,
        entries: saved,
        pendingCloudDeletes: {
          ...stored?.pendingCloudDeletes,
          ...Object.fromEntries(this.pendingCloudDeletes),
        },
        removed: [...removed].slice(-MAX_REMOVED_IDS),
      };
      const serialized = JSON.stringify(payload);
      this.storage.setItem(key, serialized);
      this.pendingCloudDeletes.clear();
      this.removals.clear();
      this.savedIds = new Set(saved.map((entry) => entry.id));
      if (this.clearRevision !== this.readClearRevision()) {
        this.storage.removeItem(key);
      } else if (
        payload.rememberPrivate &&
        this.storage.getItem(this.privatePreferenceKey) === 'false'
      ) {
        this.state = { ...this.state, rememberPrivate: false };
        this.stripStoredPrivateKeys(key, serialized, payload);
      }
      if (this.state.storageProblem) this.state = { ...this.state, storageProblem: undefined };
      return true;
    } catch (cause) {
      this.state = {
        ...this.state,
        storageProblem:
          cause instanceof UnreadableKeyring
            ? UNREADABLE
            : 'This browser blocked saving. Keys will last only until you close the tab.',
      };
      return false;
    }
  }

  private async load() {
    const entries = await builtins();
    let rememberPrivate = false,
      activeId: string | null = null,
      storageProblem: string | undefined;
    try {
      const key = dataKeyAtRevision(this.storageKey, this.clearRevision);
      const raw = this.storage?.getItem(key);
      if (raw) {
        const data = parseStored(raw);
        const allowed = this.allowsPrivateKeys();
        rememberPrivate = data.rememberPrivate === true && allowed;
        if (
          !rememberPrivate &&
          (!allowed || data.rememberPrivate === true) &&
          data.entries.some((entry) => entry?.private)
        )
          this.stripStoredPrivateKeys(key, raw, data);
        for (const item of data.entries.slice(0, MAX_LOADED_ENTRIES)) {
          const entry = await restore(item, rememberPrivate, this.storageKey === STORAGE_KEY);
          if (entry && !entries.some((e) => e.id === entry.id)) {
            entries.push(entry);
            this.savedIds.add(entry.id);
          }
        }
        if (
          typeof data.activeId === 'string' &&
          entries.some((e) => e.id === data.activeId && e.privateKey)
        )
          activeId = data.activeId;
      }
    } catch {
      storageProblem = UNREADABLE;
    }
    if (rememberPrivate && !this.allowsPrivateKeys()) {
      const publicEntries = entries.filter((entry) => !entry.privateKey);
      this.state = {
        ready: true,
        entries: publicEntries,
        activeId: null,
        rememberPrivate: false,
        storageProblem,
      };
    } else {
      this.state = { ready: true, entries, activeId, rememberPrivate, storageProblem };
    }
    this.listeners.forEach((listener) => listener());
  }
}

function parseStored(raw: string): StoredKeyring {
  let data: StoredKeyring | undefined;
  try {
    data = JSON.parse(raw) as StoredKeyring;
  } catch {
    // reported below
  }
  if (data?.version !== SCHEMA_VERSION || !Array.isArray(data.entries))
    throw new UnreadableKeyring(UNREADABLE);
  return data;
}

/** Rebuilds one saved entry, re-checking every value. Returns null for anything invalid. */
// guest storage never holds cloud data, so a tick saved there earlier was made on this device
async function restore(
  item: unknown,
  rememberPrivate: boolean,
  guest: boolean,
): Promise<KeyEntry | null> {
  try {
    const s = item as StoredEntry;
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || s.id.length > 64) return null;
    if (s.source !== 'mine' && s.source !== 'contact') return null;
    if (s.source === 'mine' && !s.private && s.cloudManaged !== true) return null;
    // a synced key still loads, without its private part
    if (s.source === 'mine' && s.private && !rememberPrivate && s.cloudManaged !== true)
      return null;
    const digits = (v: unknown) => {
      if (typeof v !== 'string' || !/^[0-9]{1,1300}$/.test(v)) throw new Error();
      return BigInt(v);
    };
    const key = { n: digits(s.n), e: digits(s.e) };
    const privateKey =
      s.source === 'mine' && rememberPrivate && s.private
        ? privateFromParts(digits(s.private.p), digits(s.private.q), key.e, digits(s.private.d))
        : undefined;
    if (privateKey && privateKey.n !== key.n) return null;
    checkPublicKey(key);
    const keyFingerprint = await fingerprint(key);
    if (keyFingerprint !== s.fingerprint) return null;
    const name = cleanName(s.name);
    const checkedHere =
      typeof s.checkedHere === 'string'
        ? s.checkedHere
        : guest && s.verified === true
          ? checkMark({ fingerprint: keyFingerprint, name })
          : undefined;
    return {
      id: s.id,
      name,
      source: s.source,
      key,
      ...(privateKey ? { privateKey } : {}),
      ...(s.cloudManaged === true ? { cloudManaged: true } : {}),
      bits: bitLength(key.n),
      fingerprint: keyFingerprint,
      ...(s.source === 'contact' ? { verified: s.verified === true } : {}),
      ...(s.source === 'contact' && checkedHere ? { checkedHere } : {}),
      createdAt: typeof s.createdAt === 'number' ? s.createdAt : 0,
    };
  } catch {
    return null;
  }
}

export function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The guest keyring uses the original on-device storage. */
export const keyring = new Keyring(browserStorage(), STORAGE_KEY, () => localClearRevision(null));
