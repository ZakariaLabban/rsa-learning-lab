import { LessonArticle } from './parts';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useBrowserSession } from '../../app/useBrowserSession';
import { bitLength } from '../../engine/math';
import { teachingKey } from '../../engine/keys/keygen';
import { privatePem, publicPem } from '../../engine/standard/pem';
import { fileSlug, isChecked, useKeyring, useKeyringStore, type KeyEntry } from '../../keyring';
import { useAuth } from '../../auth/AuthProvider';
import { useSyncStatus } from '../../auth/CloudSyncProvider';
import { ShareLinks } from '../contacts/ShareLinks';
import { deleteLockedKey } from '../../lib/supabase';
import { AccountCopy, useAccountCopies, type AccountCopies } from './AccountCopy';
import { isPractice } from '../messages/people';
import {
  AddPerson,
  Fingerprint,
  KeepKeys,
  KeyMade,
  MakeMyKey,
  saveText,
  SharePanel,
  type Session,
} from './keyParts';
import { parseWhole, rsaSetup } from './model';
import {
  Collapse,
  Field,
  Idea,
  InputForm,
  SlideRef,
  UsedFor,
  Words,
  TabList,
  TabPanel,
  LessonHeader,
} from './parts';

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

// rename and delete, for keys the student saved
function Manage({
  entry,
  remove,
  before,
}: {
  entry: KeyEntry;
  remove: string;
  // runs first, and the key is kept if it fails
  before?: () => Promise<void>;
}) {
  const keyring = useKeyringStore();
  const [name, setName] = useState(entry.name),
    [error, setError] = useState('');
  return (
    <>
      <div className="field">
        <label htmlFor={`rename-${entry.id}`}>Name</label>
        <input
          id={`rename-${entry.id}`}
          value={name}
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="controls">
        <button
          type="button"
          onClick={() => {
            try {
              keyring.rename(entry.id, name);
              setError('');
            } catch (cause) {
              setError(message(cause));
            }
          }}
        >
          Save name
        </button>
        <button
          type="button"
          onClick={async () => {
            if (!window.confirm(remove)) return;
            try {
              await before?.();
              keyring.remove(entry.id);
            } catch (cause) {
              setError(message(cause));
            }
          }}
        >
          {entry.source === 'contact' ? 'Delete contact' : 'Delete key'}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

// the numbers and files behind a key
function Numbers({ entry }: { entry: KeyEntry }) {
  const key = entry.privateKey;
  return (
    <>
      <Collapse title="Public key numbers (e and n)">
        <p>
          e = <span className="num">{String(entry.key.e)}</span>
        </p>
        <p>
          n = <span className="num wrap">{String(entry.key.n)}</span>
        </p>
        {/* your own key has these buttons in its share panel already */}
        {entry.source !== 'mine' && (
          <div className="controls">
            <button
              type="button"
              onClick={() =>
                saveText(
                  publicPem(entry.key),
                  'application/x-pem-file',
                  `${fileSlug(entry.name)}-public.pem`,
                )
              }
            >
              Download public key
            </button>
          </div>
        )}
      </Collapse>
      {key && (
        <Collapse title="Private key (secret)">
          <p className="warn">
            {entry.source === 'mine'
              ? 'Never share this. Anyone who has it can read your messages and sign as you.'
              : 'This practice key is public on purpose, so never use it for a real secret.'}
          </p>
          <div className="controls">
            <button
              type="button"
              onClick={() =>
                saveText(
                  privatePem(key),
                  'application/x-pem-file',
                  `${fileSlug(entry.name)}-PRIVATE.pem`,
                )
              }
            >
              Download private key
            </button>
          </div>
          <p>
            d = <span className="num wrap">{String(key.d)}</span>
          </p>
        </Collapse>
      )}
    </>
  );
}

function MyKey({ entry, kept, copies }: { entry: KeyEntry; kept: boolean; copies: AccountCopies }) {
  const { accountId } = useAuth();
  const copied = copies.saved?.has(entry.fingerprint) === true;
  const deleteCopy = async () => {
    await deleteLockedKey(accountId!, entry.fingerprint).catch(() => {
      throw new Error(
        'Your account could not be reached, so the key was not deleted: a saved copy there has to go with it. Try again when you are online.',
      );
    });
    copies.mark(entry.fingerprint, false);
  };
  // what deleting really does depends on whether the key is synced
  const where = !entry.cloudManaged
    ? ''
    : entry.privateKey
      ? 'It leaves your account, and its private key is erased from this device. '
      : 'It leaves your account. A device that holds its private key keeps it. ';
  const link = accountId ? ' A share link you made for it stays active until you revoke it.' : '';
  return (
    <li className="keycard">
      <div className="keyhead">
        <strong>{entry.name}</strong>
        <span className="badge">{entry.bits}-bit</span>
        <span className="badge">
          {!entry.privateKey
            ? 'Private key not here'
            : kept
              ? 'Saved on this device'
              : 'This tab only'}
        </span>
      </div>
      {entry.key.n < 256n ? (
        <p className="note">A practice size: too small to lock messages.</p>
      ) : (
        entry.bits <= 64 && (
          <p className="note">A practice size: it works with textbook RSA only.</p>
        )
      )}
      {entry.privateKey ? (
        <SharePanel entry={entry} />
      ) : copied ? (
        <p>
          The private key is not on this device yet. Enter your password below to get it, and share
          this key only after that.
        </p>
      ) : (
        <p className="warn">
          This device does not hold the private key, so it cannot confirm that this key is yours. Do
          not share it from here. To use it, add its private key with “Import your own RSA key”. A
          key you made before signing in is still in the guest profile: sign out to reach it. If you
          do not recognise this key, delete it.
        </p>
      )}
      <AccountCopy entry={entry} copies={copies} />
      <Numbers entry={entry} />
      <Collapse title="Rename or delete">
        <Manage
          // starts again when the name changes elsewhere, so an old name is not saved back
          key={entry.name}
          entry={entry}
          remove={`Delete “${entry.name}”? ${where}Messages locked for it can no longer be opened here.${link}${accountId ? ' Any saved copy of it in your account is deleted too.' : ''}`}
          before={accountId ? deleteCopy : undefined}
        />
      </Collapse>
    </li>
  );
}

function Person({ entry }: { entry: KeyEntry }) {
  const keyring = useKeyringStore();
  const [error, setError] = useState('');
  const checked = isChecked(entry);
  return (
    <li className="keycard">
      <div className="keyhead">
        <strong>{entry.name}</strong>
        <span className={`badge ${checked ? 'on' : ''}`}>
          {checked ? 'Checked' : entry.verified ? 'Check again here' : 'Not checked yet'}
        </span>
        <span className="badge">{entry.bits}-bit</span>
      </div>
      <div className="controls">
        <Link to={`/lecture/messages?to=${entry.id}`} className="button primary">
          Lock a message for {entry.name}
        </Link>
      </div>
      <Fingerprint value={entry.fingerprint} label="Fingerprint" />
      {!checked && (
        <p>
          {entry.verified
            ? 'Your account lists this contact as checked, but it has not been confirmed on this device. '
            : 'A name or a QR code does not prove who a key belongs to. '}
          Ask them, in person or by phone, to read you their fingerprint. If every group matches the
          one above, tick the box.
        </p>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => {
            try {
              keyring.setVerified(entry.id, event.target.checked);
            } catch (cause) {
              setError(message(cause));
            }
          }}
        />{' '}
        The fingerprint matches what {entry.name} told me
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <Numbers entry={entry} />
      <Collapse title="Rename or delete">
        <Manage key={entry.name} entry={entry} remove={`Delete the contact “${entry.name}”?`} />
      </Collapse>
    </li>
  );
}

function HandMade() {
  const keyring = useKeyringStore();
  const [fields, setFields] = useState({ p: '17', q: '11', e: '7', name: 'Practice key' }),
    [error, setError] = useState(''),
    [saved, setSaved] = useState('');
  const set = (key: keyof typeof fields) => (value: string) =>
    setFields((old) => ({ ...old, [key]: value }));
  async function save() {
    try {
      const setup = rsaSetup(
        parseWhole(fields.p, 'p'),
        parseWhole(fields.q, 'q'),
        parseWhole(fields.e, 'e'),
      );
      if (bitLength(setup.n) > 64)
        throw new Error(
          'A key made by hand can have at most 64 bits (n below about 1.8 × 10¹⁹). For a bigger key, use “Make my key”.',
        );
      const before = new Map(keyring.getState().entries.map((item) => [item.id, item]));
      const entry = await keyring.addMine(teachingKey(setup.p, setup.q, setup.e), fields.name);
      const limit =
        setup.n < 256n
          ? 'It is too small to lock messages, so use it to look at the numbers.'
          : 'On the messages page it works with textbook RSA only.';
      const had = before.get(entry.id);
      setSaved(
        !had
          ? `Saved “${entry.name}” (n = ${setup.n}). ${limit}`
          : had.privateKey
            ? `You already saved this key as “${entry.name}”, so the name was not changed. You can rename it in its details.`
            : `Added the private key to “${entry.name}”. ${limit}`,
      );
      setError('');
    } catch (cause) {
      setSaved('');
      setError(message(cause));
    }
  }
  return (
    <>
      <p className="lead small">
        Choose two primes p and q and an exponent e. The app calculates n, φ(n) and d for you (see
        them step by step on the <Link to="/lecture/rsa">RSA by hand</Link> page).
      </p>
      <InputForm onSubmit={() => void save()} submitLabel="Save as one of my keys" error={error}>
        <Field id="k-p" label="p (prime)" value={fields.p} onChange={set('p')} />
        <Field id="k-q" label="q (prime)" value={fields.q} onChange={set('q')} />
        <Field id="k-e" label="e" value={fields.e} onChange={set('e')} />
        <div className="field">
          <label htmlFor="k-name">Name</label>
          <input
            id="k-name"
            value={fields.name}
            onChange={(event) => set('name')(event.target.value)}
          />
        </div>
      </InputForm>
      {saved && (
        <p className="result" role="status">
          {saved}
        </p>
      )}
    </>
  );
}

function ImportKey() {
  const keyring = useKeyringStore();
  const [text, setText] = useState(''),
    [error, setError] = useState(''),
    [done, setDone] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  async function submit(value = text) {
    try {
      const before = new Map(keyring.getState().entries.map((item) => [item.id, item]));
      const entry = await keyring.importFile(value);
      const had = before.get(entry.id);
      setDone(
        entry.source !== 'mine'
          ? `That was a public key, so “${entry.name}” is now under “Other people’s keys”.`
          : !had
            ? `Imported your key pair “${entry.name}”.`
            : had.privateKey
              ? `You already have this key pair, saved as “${entry.name}”.`
              : `Added the private key to “${entry.name}”. It can decrypt and sign here again.`,
      );
      setError('');
      setText('');
    } catch (cause) {
      setDone('');
      setError(message(cause));
    }
  }
  return (
    <>
      <p>
        Bring back <b>your own RSA key</b>, so you can open messages and sign with it here. You need
        the <b>private key</b>, in one of these forms:
      </p>
      <ul>
        <li>the text of an RSA private key (it starts with “-----BEGIN PRIVATE KEY-----”)</li>
        <li>a key pair file (.json) saved from this app before</li>
      </ul>
      <p className="note">To save someone else’s RSA public key, use “Other people’s keys”.</p>
      <div className="field">
        <label htmlFor="import-text">Your RSA private key</label>
        <textarea
          id="import-text"
          rows={5}
          value={text}
          spellCheck={false}
          placeholder="-----BEGIN PRIVATE KEY-----"
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <div className="controls">
        <button type="button" className="primary" onClick={() => void submit()}>
          Import my key
        </button>
        <button type="button" onClick={() => fileInput.current?.click()}>
          Choose my key file…
        </button>
        <input
          ref={fileInput}
          type="file"
          hidden
          accept=".pem,.key,.pub,.json,.txt,application/json,text/plain"
          aria-label="Your RSA key file"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) await submit(await file.text());
          }}
        />
      </div>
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
    </>
  );
}

function MyKeys({ session }: { session: Session }) {
  const { accountId } = useAuth();
  const copies = useAccountCopies();
  const status = useSyncStatus();
  const state = useKeyring();
  const mine = state.entries.filter((entry) => entry.source === 'mine');
  const practice = state.entries.filter(isPractice);
  return (
    <>
      {(status === 'error' || status === 'offline' || status === 'partial') && (
        <p className="warn" role="status">
          Your keys and contacts are not fully synced with your account.{' '}
          <Link to="/account">See Cloud Sync on the Account page.</Link>
        </p>
      )}
      <div data-guide="my-keys">
        <KeyMade
          session={session}
          next="Next: share your public key, so people can write to you."
        />
        {mine.length === 0 ? (
          <>
            <p>
              <b>You have no key yet.</b> You need one to receive secret messages and to sign.
            </p>
            <MakeMyKey id="make" session={session} />
          </>
        ) : (
          <>
            <ul className="keylist">
              {mine.map((entry) => (
                <MyKey
                  key={entry.id}
                  entry={entry}
                  kept={state.rememberPrivate && !state.storageProblem}
                  copies={copies}
                />
              ))}
            </ul>
          </>
        )}
      </div>
      <div className="storage" data-guide="storage">
        <h2 className="task">Where your private keys are kept</h2>
        <p>
          {accountId
            ? 'In this browser. A private key leaves it only if you choose “Save to my account”, which uploads a copy locked with your password.'
            : 'Only in this browser, never sent anywhere.'}{' '}
          Unless you keep them here, they are forgotten when you reload or close the tab, or when
          you sign out of an account.
        </p>
        {mine.length > 0 && <KeepKeys label="Remember my private keys on this device" />}
        <p className="note">
          This is a teaching lab: it has not been audited and is not for protecting real secrets.
        </p>
        {state.storageProblem && <p className="error">{state.storageProblem}</p>}
      </div>
      {/* with no key left there is no share panel, but old links still need revoking */}
      {accountId && (mine.length === 0 || mine.some((entry) => !entry.privateKey)) && (
        <Collapse title="Your online share links" lazy>
          <ShareLinks onLink={() => {}} />
        </Collapse>
      )}
      <h2 className="task">More ways to get a key</h2>
      {mine.length > 0 && (
        <Collapse title="Make another key">
          <MakeMyKey id="make" session={session} />
        </Collapse>
      )}
      <Collapse title="Import your own RSA key">
        <ImportKey />
      </Collapse>
      <Collapse title="Make a tiny practice key by hand (p, q, e)">
        <HandMade />
      </Collapse>
      <Collapse title="Practice keys (not secret)">
        <p>
          Built into the app so you can try things. Their private keys are public, so nothing locked
          for them is secret.
        </p>
        <ul className="keylist">
          {practice.map((entry) => (
            <li className="keycard" key={entry.id}>
              <div className="keyhead">
                <strong>{entry.name}</strong>
                <span className="badge">{entry.bits}-bit</span>
              </div>
              <Numbers entry={entry} />
            </li>
          ))}
        </ul>
      </Collapse>
    </>
  );
}

function People() {
  const state = useKeyring();
  const people = state.entries.filter((entry) => entry.source === 'contact');
  return (
    <>
      {people.length === 0 ? (
        <p>
          <b>No one saved yet.</b> Add someone’s public key to send them secret messages.
        </p>
      ) : (
        <ul className="keylist">
          {people.map((entry) => (
            <Person key={entry.id} entry={entry} />
          ))}
        </ul>
      )}
      <h2 className="task">Add a person’s RSA public key</h2>
      <AddPerson id="contact" />
    </>
  );
}

export function KeysPage() {
  const state = useKeyring();
  const [params, setParams] = useSearchParams();
  // the address holds the tab, so a reload stays on it
  const tab: 'mine' | 'people' = params.get('tab') === 'people' ? 'people' : 'mine';
  const setTab = (next: 'mine' | 'people') =>
    setParams(next === 'people' ? { tab: next } : {}, { replace: true });
  // held by the page, so changing tabs does not stop a key being made
  const session = useBrowserSession();
  const people = state.entries.filter((entry) => entry.source === 'contact').length;
  return (
    <LessonArticle tool>
      <LessonHeader title="Keys" />
      <Idea>
        To <b>receive</b> secrets you need your own key. To <b>send</b> them you need the other
        person’s <b>public</b> key. A private key is never shared.
      </Idea>
      <SlideRef>ch09 “RSA Key Setup”, “RSA Key Generation” and “Public-Key Cryptography”.</SlideRef>
      <UsedFor>
        A key pair has a public key (e, n) that anyone may have, and a private key (d, n) that only
        its owner keeps. Anybody can lock a message with the public key; only the owner can unlock
        it.
      </UsedFor>
      <Words terms={['publicKey', 'privateKey', 'fingerprint', 'modulus']} />
      <TabList
        id="keys"
        label="Whose keys"
        className="main-tabs"
        items={[
          { id: 'mine', label: 'My keys' },
          {
            id: 'people',
            label: people ? `Other people’s keys (${people})` : 'Other people’s keys',
          },
        ]}
        value={tab}
        onChange={setTab}
      />
      <TabPanel id="keys" value={tab}>
        <div hidden={tab !== 'mine'}>
          <MyKeys session={session} />
        </div>
        {/* removed when hidden, which also switches the camera off */}
        {tab === 'people' && <People />}
      </TabPanel>
    </LessonArticle>
  );
}
