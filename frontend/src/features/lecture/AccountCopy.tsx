// saving a private key to the account, locked with a password, and getting it back
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import { useKeyringStore, type KeyEntry } from '../../keyring';
import { lockKey, MIN_PASSWORD, unlockKey } from '../../keyring/vault';
import {
  deleteLockedKey,
  isKeyListed,
  listLockedKeys,
  readCloudProfile,
  readLockedKey,
  saveLockedKey,
} from '../../lib/supabase';
import { Collapse } from './parts';

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const OFFLINE = 'Your account could not be reached. Check your connection and try again.';
const NOT_LISTED =
  'Your account does not list this key, so other devices could not show a saved copy. It may still be syncing: wait a moment and try again. If you deleted it on another device, download the private key, delete it here and import it again.';

// which of my keys have a locked copy in the account. null while it is not known
export function useAccountCopies() {
  const { accountId } = useAuth();
  const [saved, setSaved] = useState<ReadonlySet<string> | null>(null);
  const [failed, setFailed] = useState(false);
  // true once the user deleted their cloud data, which stops all saving for good
  const [off, setOff] = useState(false);
  useEffect(() => {
    setSaved(null);
    setFailed(false);
    setOff(false);
    if (!accountId) return;
    let current = true;
    Promise.all([
      listLockedKeys(accountId),
      readCloudProfile(accountId, new AbortController().signal),
    ]).then(
      ([marks, profile]) => {
        if (!current) return;
        setOff(profile.data?.sync_enabled === false);
        setSaved(new Set(marks));
      },
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [accountId]);
  const mark = useCallback((fingerprint: string, present: boolean) => {
    setSaved((old) => {
      const next = new Set(old);
      if (present) next.add(fingerprint);
      else next.delete(fingerprint);
      return next;
    });
  }, []);
  return { accountId, saved, failed, off, mark };
}
export type AccountCopies = ReturnType<typeof useAccountCopies>;

function Password({
  id,
  label,
  value,
  onChange,
  fresh,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  fresh?: boolean;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="password"
        autoComplete={fresh ? 'new-password' : 'current-password'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function Save({ entry, copies }: { entry: KeyEntry; copies: AccountCopies }) {
  const [first, setFirst] = useState(''),
    [second, setSecond] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [done, setDone] = useState('');
  const has = copies.saved?.has(entry.fingerprint) === true;

  async function run(work: () => Promise<void>, success: string) {
    setBusy(true);
    setError('');
    setDone('');
    try {
      await work();
      setFirst('');
      setSecond('');
      setDone(success);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      if (first !== second) throw new Error('The two passwords are not the same.');
      const locked = await lockKey(entry.privateKey!, entry.fingerprint, first, copies.accountId!);
      const offline = () => {
        throw new Error(OFFLINE);
      };
      if (!(await isKeyListed(copies.accountId!, entry.fingerprint).catch(offline)))
        throw new Error(NOT_LISTED);
      await saveLockedKey(copies.accountId!, locked).catch(offline);
      copies.mark(entry.fingerprint, true);
    }, 'Saved. Use the same password to get this key on another device.');
  };

  return (
    <Collapse title={has ? 'Saved in your account (locked)' : 'Save to my account'}>
      <p>Your browser locks the private key with your password and uploads only the locked copy.</p>
      <p className="warn">
        A forgotten password cannot be reset. Keep a backup with “Download private key”.
      </p>
      <form onSubmit={save}>
        <Password
          id={`lock-${entry.id}`}
          label={`Password (at least ${MIN_PASSWORD} characters)`}
          value={first}
          onChange={setFirst}
          fresh
        />
        <Password
          id={`again-${entry.id}`}
          label="Type the password again"
          value={second}
          onChange={setSecond}
          fresh
        />
        <div className="controls">
          <button type="submit" className="primary" disabled={busy || !first || !second}>
            {busy ? 'Working…' : has ? 'Replace the saved copy' : 'Save to my account'}
          </button>
          {has && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (!window.confirm('Delete the locked copy of this key from your account?'))
                  return;
                void run(async () => {
                  await deleteLockedKey(copies.accountId!, entry.fingerprint).catch(() => {
                    throw new Error(OFFLINE);
                  });
                  copies.mark(entry.fingerprint, false);
                }, 'The saved copy was deleted.');
              }}
            >
              Delete the saved copy
            </button>
          )}
        </div>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="result" role="status">
          {done}
        </p>
      )}
    </Collapse>
  );
}

function Get({ entry, copies }: { entry: KeyEntry; copies: AccountCopies }) {
  const keyring = useKeyringStore();
  const [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function get(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const locked = await readLockedKey(copies.accountId!, entry.fingerprint).catch(() => {
        throw new Error(OFFLINE);
      });
      if (!locked) throw new Error('There is no saved copy of this key any more.');
      const key = await unlockKey(locked, password, copies.accountId!);
      // attaches the private part to the key already listed here
      await keyring.addMine(key, entry.name);
    } catch (cause) {
      setError(message(cause));
      setBusy(false);
    }
  }
  return (
    <Collapse title="Get my key from my account" open>
      <form onSubmit={(event) => void get(event)}>
        <Password
          id={`unlock-${entry.id}`}
          label="The password you saved it with"
          value={password}
          onChange={setPassword}
        />
        <div className="controls">
          <button type="submit" className="primary" disabled={busy || !password}>
            {busy ? 'Unlocking…' : 'Get my key'}
          </button>
        </div>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Collapse>
  );
}

// shown on each of my keys when signed in
export function AccountCopy({ entry, copies }: { entry: KeyEntry; copies: AccountCopies }) {
  if (!copies.accountId) return null;
  if (copies.failed)
    return <p className="note">Saved copies in your account cannot be reached right now.</p>;
  if (!copies.saved) return null;
  if (copies.off)
    return entry.privateKey ? (
      <p className="note">
        Saving to your account is off. You deleted your cloud data, which turned cloud sync off for
        good.
      </p>
    ) : null;
  if (entry.privateKey) return <Save entry={entry} copies={copies} />;
  return copies.saved.has(entry.fingerprint) ? <Get entry={entry} copies={copies} /> : null;
}
