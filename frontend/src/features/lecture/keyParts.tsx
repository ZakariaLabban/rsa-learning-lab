// the pieces for making, sharing and adding keys. the keys page and the messages
// page both use them, so nobody has to leave a page to finish a task
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { useBrowserSession } from '../../app/useBrowserSession';
import { useAuth } from '../../auth/AuthProvider';
import { downloadBlob } from '../../components/download';
import { groupFingerprint } from '../../engine/encoding';
import { publicPem } from '../../engine/standard/pem';
import {
  fileSlug,
  useKeyring,
  useKeyringStore,
  type KeyEntry,
  type Recipient,
} from '../../keyring';
import { lookupSharedKey } from '../../lib/supabase';
import { parseContact, shareText } from '../contacts/model';
import { QrScanner } from '../contacts/QrScanner';
import { ShareLinks, shareSlug } from '../contacts/ShareLinks';
import { Collapse, CopyText } from './parts';

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export type Session = ReturnType<typeof useBrowserSession>;

export const saveText = (content: string, type: string, name: string) =>
  downloadBlob(new Blob([content], { type }), name);

// one setting for every private key on this device. turning it off erases the saved copies
export function KeepKeys({ label }: { label: string }) {
  const keyring = useKeyringStore();
  const state = useKeyring();
  const count = state.entries.filter((entry) => entry.source === 'mine' && entry.privateKey).length;
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={state.rememberPrivate}
        onChange={(event) => {
          const keep = event.target.checked;
          const warning = `Stop keeping private keys on this device? ${count === 1 ? 'The saved copy of your private key is' : `The saved copies of your ${count} private keys are`} erased now. ${count === 1 ? 'It keeps' : 'They keep'} working only until you reload or close this tab, so download what you need first.`;
          if (!keep && count > 0 && !window.confirm(warning)) return;
          keyring.setRememberPrivate(keep);
        }}
      />{' '}
      {label}
    </label>
  );
}

// the check code of a key, large enough to read aloud
export function Fingerprint({ value, label }: { value: string; label: string }) {
  return (
    <p className="fingerprint">
      <span>{label}</span>
      <code>{groupFingerprint(value)}</code>
    </p>
  );
}

// "My key", then "My key 2" and so on
function freeName(taken: readonly KeyEntry[]) {
  let name = 'My key';
  for (let i = 2; taken.some((entry) => entry.name === name); i++) name = `My key ${i}`;
  return name;
}

export function MakeMyKey({ id, session }: { id: string; session: Session }) {
  const [name, setName] = useState('');
  const mine = useKeyring().entries.filter((entry) => entry.source === 'mine');
  return (
    <div className="make-key">
      <div className="fields">
        <div className="field">
          <label htmlFor={`${id}-name`}>A name for your key</label>
          <input
            id={`${id}-name`}
            value={name}
            maxLength={60}
            autoComplete="off"
            placeholder="For example, your first name"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}-bits`}>Key size</label>
          <select
            id={`${id}-bits`}
            value={session.bits}
            disabled={session.generating}
            onChange={(event) => session.setBits(Number(event.target.value))}
          >
            <option value={2048}>2048 bits (recommended)</option>
            <option value={1024}>1024 bits (course size, not safe for real use)</option>
            <option value={64}>64 bits (tiny, for learning only)</option>
          </select>
        </div>
      </div>
      <KeepKeys label="Keep my private keys on this device after closing the tab (saved unencrypted)" />
      <div className="controls">
        {/* stays in place while working, so a double click cannot land on Cancel */}
        <button
          type="button"
          className="primary big"
          disabled={session.generating}
          onClick={(event) => {
            // tabs and line breaks would be refused as a name, after the key was made
            const typed = name.replace(/\p{Cc}/gu, ' ').trim();
            if (event.detail < 2) void session.createNamedKey(typed || freeName(mine));
          }}
        >
          Make my key
        </button>
        {session.generating && (
          <>
            <button type="button" onClick={session.cancelGeneration}>
              Cancel
            </button>
            <span role="status">
              Working… {session.seconds}s, {session.candidates} candidates tested
            </span>
          </>
        )}
      </div>
      {session.error && (
        <p className="error" role="alert">
          {session.error}
        </p>
      )}
    </div>
  );
}

// shown after a key is made: what happens to it, and what to do next
export function KeyMade({ session, next }: { session: Session; next: string }) {
  const state = useKeyring();
  const made = state.entries.find((entry) => entry.id === session.made);
  if (!made) return null;
  return (
    <div className="result" role="status">
      <p>
        <strong>Your key “{made.name}” is ready.</strong> {next}
      </p>
      {/* the choice sits right here, because the form that held it is gone now */}
      {state.rememberPrivate && !state.storageProblem ? (
        <p className="note">It is saved on this device and will still be here next time.</p>
      ) : (
        <p className="keep-warning">
          <b>Not saved yet.</b>{' '}
          {state.storageProblem
            ? `${state.storageProblem} To keep this key, download it from “Private key (secret)” on the Keys page.`
            : 'This key is lost when you reload or close this tab. Keep it on this device, or download a copy of its private key below.'}
        </p>
      )}
      <KeepKeys label="Keep it on this device (all my private keys, saved unencrypted)" />
    </div>
  );
}

export function SharePanel({ entry }: { entry: KeyEntry }) {
  const { accountId } = useAuth();
  const [link, setLink] = useState<string>();
  const [qr, setQr] = useState<{ source: string; url: string }>(),
    [qrError, setQrError] = useState('');
  const [showQr, setShowQr] = useState(false);
  const text = shareText(entry);
  const source = link || text;
  useEffect(() => {
    if (!showQr) return;
    let cancelled = false;
    import('qrcode')
      .then((module) =>
        module.toDataURL(source, { errorCorrectionLevel: 'M', margin: 4, width: 512 }),
      )
      .then((url) => {
        if (!cancelled) {
          setQr({ source, url });
          setQrError('');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQr(undefined);
          setQrError('The QR code could not be made. Copy the key or download the file instead.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [showQr, source]);
  return (
    <div className="share-panel">
      <p>
        <b>Your public key.</b> Send it to anyone who wants to write to you. It is safe to share.
      </p>
      <div className="controls">
        <CopyText value={publicPem(entry.key)} label="Copy my public key" className="primary" />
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
          Download my public key
        </button>
      </div>
      <Fingerprint
        value={entry.fingerprint}
        label="Your fingerprint. Read it aloud so they know the key is yours."
      />
      {accountId && (
        <Collapse title="Online share link" lazy>
          <ShareLinks entry={entry} onLink={setLink} />
        </Collapse>
      )}
      <details className="collapse" onToggle={(event) => setShowQr(event.currentTarget.open)}>
        <summary>Show a QR code to scan</summary>
        <div className="collapse-body">
          {qr && qr.source === source ? (
            <img className="qr" src={qr.url} alt={`QR code of the public key ${entry.name}`} />
          ) : (
            <p role="status">{qrError || 'Making the QR code…'}</p>
          )}
          <p className="note">Only the public key is in this code.</p>
        </div>
      </details>
    </div>
  );
}

type Found = Awaited<ReturnType<typeof parseContact>>;

export function AddPerson({
  id,
  stay = false,
  onAdded,
  onOnce,
}: {
  // start of the field ids, so two copies can sit on one page
  id: string;
  // true when leaving the page would lose what was typed
  stay?: boolean;
  onAdded?: (entry: KeyEntry) => void;
  // set when the key may be used one time without saving it
  onOnce?: (recipient: Recipient) => void;
}) {
  const navigate = useNavigate();
  const keyring = useKeyringStore();
  const [text, setText] = useState(''),
    [name, setName] = useState(''),
    [error, setError] = useState(''),
    [done, setDone] = useState(''),
    [shared, setShared] = useState<Found>();
  const fileInput = useRef<HTMLInputElement>(null);

  const fail = (cause: unknown) => {
    setDone('');
    setError(message(cause));
  };
  async function save(found: Found) {
    const entry = await keyring.addContact(found.key, name.trim() || found.name);
    setDone(`Added ${entry.name}. Compare the fingerprint with them before you trust it.`);
    setError('');
    setText('');
    setName('');
    setShared(undefined);
    onAdded?.(entry);
  }
  // a share link is looked up and shown first. nothing is saved until it is confirmed
  async function lookUp(slug: string) {
    const row = await lookupSharedKey(slug, new AbortController().signal).catch(() => {
      throw new Error('Could not open this share link. Check your connection and try again.');
    });
    if (!row) throw new Error('This link is invalid or has been revoked.');
    return parseContact(JSON.stringify({ format: 'rsa-lab-public-v2', ...row }));
  }
  async function add(value = text) {
    setShared(undefined);
    try {
      const slug = shareSlug(value.trim());
      if (slug && !stay) return navigate('/k/' + slug);
      if (slug) {
        setError('');
        return setShared(await lookUp(slug));
      }
      await save(await parseContact(value.trim()));
    } catch (cause) {
      fail(cause);
    }
  }
  async function once() {
    try {
      const slug = shareSlug(text.trim());
      const found = slug ? await lookUp(slug) : await parseContact(text.trim());
      setError('');
      onOnce?.({
        label: name.trim() || found.name || 'Pasted key',
        key: found.key,
        fingerprint: found.fingerprint,
        source: 'pasted',
      });
    } catch (cause) {
      fail(cause);
    }
  }
  return (
    <div className="add-person">
      <div className="field">
        <label htmlFor={`${id}-text`}>Their RSA public key</label>
        <textarea
          id={`${id}-text`}
          rows={4}
          value={text}
          spellCheck={false}
          placeholder="-----BEGIN PUBLIC KEY-----"
          aria-describedby={`${id}-text-help`}
          onChange={(event) => setText(event.target.value)}
        />
        <small id={`${id}-text-help`}>
          Paste everything they sent: the text of their RSA public key, or their share link. Never a
          private key.
        </small>
      </div>
      <div className="field">
        <label htmlFor={`${id}-name`}>Their name (optional)</label>
        <input
          id={`${id}-name`}
          value={name}
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="controls">
        <button type="button" className="primary" onClick={() => void add()}>
          Add contact
        </button>
        <button type="button" onClick={() => fileInput.current?.click()}>
          Choose their key file…
        </button>
        {onOnce && (
          <button type="button" disabled={!text.trim()} onClick={() => void once()}>
            Use once, don’t save
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          hidden
          accept=".pem,.pub,.json,.txt"
          aria-label="Public key file"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) await add(await file.text());
          }}
        />
      </div>
      <Collapse title="Scan or upload their QR code" lazy>
        <QrScanner onRead={(value) => void add(value)} />
      </Collapse>
      {shared && (
        <div className="result">
          <p>
            This link holds the RSA public key of <strong>{shared.name}</strong>.
          </p>
          <Fingerprint value={shared.fingerprint} label="Fingerprint" />
          <button type="button" onClick={() => void save(shared).catch(fail)}>
            Add to contacts
          </button>
        </div>
      )}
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
    </div>
  );
}
