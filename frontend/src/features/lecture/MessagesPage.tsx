import { LessonArticle, withPowers } from './parts';
import { useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useBrowserSession } from '../../app/useBrowserSession';
import { downloadBlob } from '../../components/download';
import { utf8 } from '../../engine/encoding';
import { capabilities, type SignatureResult } from '../../engine/rsa';
import {
  fileSlug,
  isChecked,
  recipientFromEntry,
  useKeyring,
  useKeyringStore,
  type KeyEntry,
  type Recipient,
} from '../../keyring';
import { AccountCopy, useAccountCopies, type AccountCopies } from './AccountCopy';
import {
  knownSenders,
  recipientLimits,
  signingEntries,
  textCapacity,
  type PaddingMode,
} from '../encrypt/model';
import { looksLikeJwe, rawBytes } from '../../engine/standard';
import { messageJob } from '../messages/client';
import { FORMAT_NAMES, TEXT_TYPE, type MessageFormat, type Opened } from '../messages/model';
import { isPractice, signatureNote, startingRecipient, startingSigner } from '../messages/people';
import { checkFileSize, downloadName } from '../files/model';
import { AddPerson, KeyMade, MakeMyKey, SharePanel } from './keyParts';
import {
  Collapse,
  CopyText,
  Idea,
  SlideRef,
  UsedFor,
  Words,
  TabList,
  TabPanel,
  LessonHeader,
} from './parts';

const METHODS: { id: PaddingMode; label: string; text: string }[] = [
  {
    id: 'hybrid',
    label: 'Hybrid (recommended)',
    text: 'A random AES key locks your message (fast, any length); RSA locks only that small AES key. This is how real systems work. Needs a 1024 or 2048-bit key. Result: a standard JWE.',
  },
  {
    id: 'oaep',
    label: 'RSA with OAEP padding',
    text: 'RSA locks the message directly, after adding random padding so the same message never gives the same result. A long message is cut into blocks of up to 190 bytes (2048-bit key), and each block is padded and locked on its own. Result: base64.',
  },
  {
    id: 'textbook',
    label: 'Textbook RSA (for learning only, not safe)',
    text: 'No padding: C = M^e mod n for each block of the message. Predictable and insecure, but it is exactly the formula you learned. Also works with teaching keys, as long as n is at least 256. Result: base64.',
  },
];

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const size = (bytes: number) => `${bytes.toLocaleString()} ${bytes === 1 ? 'byte' : 'bytes'}`;

const ADD = '__add__';
const ONCE = '__once__';

// a file result can be tens of millions of characters. putting that much text in a
// textarea freezes the page, so longer ones are kept but not shown
const LONG_TEXT = 400_000;

const save = (content: BlobPart, type: string, name: string) =>
  downloadBlob(new Blob([content], { type }), name);

type Result = {
  text: string;
  format: MessageFormat;
  recipient: Recipient;
  signerName?: string;
  // set when a file was encrypted
  file?: { name: string; size: number };
  // what it was made from. once any of this changes the result is out of date
  inputs: unknown[];
};

function savedName({ format, file }: Result) {
  if (format !== 'jwe') return 'message.txt';
  // keep the command simple: no spaces or odd characters in the name
  if (!file) return 'message.jwe';
  const dot = file.name.lastIndexOf('.');
  return `${fileSlug(dot > 0 ? file.name.slice(0, dot) : file.name)}.jwe`;
}

// how many RSA blocks a base64 result holds
const oaepBlocks = (result: Result) =>
  rawBytes(result.text).length / capabilities(result.recipient.key).width;

function WhatHappened({ result }: { result: Result }) {
  const who = result.recipient.label;
  return (
    <Collapse title="What just happened?">
      <ol className="lines">
        {result.format === 'jwe' ? (
          <>
            {result.signerName && (
              <li>
                It was signed with the private key of {result.signerName} (RSA-PSS, “PS256”). The
                signature does not say who the message is for, so a receiver could pass it on.
              </li>
            )}
            <li>A fresh random AES-256 key was made.</li>
            <li>
              AES-GCM locked the {result.file ? `${size(result.file.size)} of the file` : 'message'}
              .
            </li>
            <li>RSA-OAEP locked the AES key with {who}’s public key.</li>
            <li>
              The five parts were joined with dots: header, locked key, nonce, ciphertext and tag.
            </li>
          </>
        ) : (
          <>
            <li>
              {result.format === 'oaep'
                ? oaepBlocks(result) > 1
                  ? `The message was cut into ${oaepBlocks(result)} blocks of up to ${capabilities(result.recipient.key).oaepMaxBytes} bytes, and random OAEP padding was added to each. Each block’s padding also records its place, so a moved or missing block is caught.`
                  : 'Random OAEP padding was added to the message.'
                : 'The message was cut into blocks, each smaller than n.'}
            </li>
            <li>
              Each block was raised to the power e modulo n with {who}’s public key (
              {withPowers('C = M^e mod n')}).
            </li>
            <li>The result C was written as base64 text, with nothing added.</li>
          </>
        )}
      </ol>
    </Collapse>
  );
}

// the share menu of the phone or computer. browsers without one keep Copy and Download
function ShareText({ value }: { value: string }) {
  const [failed, setFailed] = useState(false);
  if (typeof navigator.share !== 'function') return null;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setFailed(false);
          navigator.share({ text: value }).catch((cause: unknown) => {
            // closing the share menu is not an error
            if (!(cause instanceof DOMException && cause.name === 'AbortError')) setFailed(true);
          });
        }}
      >
        Share
      </button>
      {failed && (
        <span className="error" role="alert">
          Sharing did not work. Use Copy or Download instead.
        </span>
      )}
    </>
  );
}

// one numbered stage of sending or receiving
function Task({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <div className="task-step">
      <h2 className="task">
        <span className="step-no" aria-hidden="true">
          {number}
        </span>
        {title}
      </h2>
      {children}
    </div>
  );
}

// encrypt
function Send({ onDecrypt }: { onDecrypt: (text: string) => void }) {
  const keys = useKeyring();
  const [params] = useSearchParams();
  // a link from the keys page can name the person
  const [picked, setPicked] = useState<string | null>(() => params.get('to'));
  const [pasted, setPasted] = useState<Recipient | null>(null);
  const selected = picked ?? startingRecipient(keys.entries);
  const chosenEntry = keys.entries.find((entry) => entry.id === selected);
  const recipient =
    selected === ONCE ? pasted : chosenEntry ? recipientFromEntry(chosenEntry) : null;
  const people = keys.entries.filter((entry) => entry.source === 'contact');
  const practice = keys.entries.filter(isPractice);
  const mine = keys.entries.filter((entry) => entry.source === 'mine');
  const [kind, setKind] = useState<'text' | 'file'>('text');
  const [text, setText] = useState('Some things are worth keeping between us.');
  const [file, setFile] = useState<File | null>(null);
  const [method, setMethod] = useState<PaddingMode>('hybrid');
  const [signing, setSigning] = useState(false);
  const signers = signingEntries(keys.entries);
  const [signerId, setSignerId] = useState('');
  const signer = signing
    ? (signers.find((s) => s.id === signerId) ?? startingSigner(signers))
    : undefined;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [result, setResult] = useState<Result | null>(null);
  const limits = recipient ? recipientLimits(recipient) : null;
  const effective: PaddingMode = kind === 'file' || signer ? 'hybrid' : method;
  const capacity =
    recipient && kind === 'text'
      ? textCapacity(recipient, effective, text, { longMessages: true })
      : null;
  const inputs = [
    selected,
    recipient?.fingerprint,
    kind,
    kind === 'text' ? text : file,
    effective,
    signer?.id,
  ];
  const current = result?.inputs.every((value, index) => value === inputs[index]) ? result : null;
  // decrypting here only works when this browser holds the receiver's private key
  const canOpen = keys.entries.some(
    (entry) => entry.privateKey && entry.fingerprint === current?.recipient.fingerprint,
  );
  // say up front when this key cannot be used
  let keyProblem: string | undefined;
  if (recipient && limits) {
    if (kind === 'text' && !limits.textAllowed)
      keyProblem = `This key is too small for messages: n = ${recipient.key.n} is below 256, and one byte can be up to 255. Choose a bigger key, or try numbers this small on the RSA by hand page.`;
    else if (effective === 'hybrid' && limits.hybridProblem)
      keyProblem = `${limits.hybridProblem} Choose a bigger key${kind === 'text' && !signer ? ', or textbook RSA in the options' : ''}.`;
    else if (effective === 'oaep') keyProblem = limits.oaepProblem;
  }

  async function go() {
    if (!recipient) return;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      if (kind === 'file') {
        if (!file) throw new Error('Choose a file first.');
        checkFileSize(file.size);
      }
      const readFile = () =>
        file!.arrayBuffer().catch(() => {
          throw new Error('The file could not be read. If it changed or moved, choose it again.');
        });
      const data = kind === 'file' ? new Uint8Array(await readFile()) : utf8.encode(text);
      const sealed = await messageJob({
        type: 'seal',
        method: effective,
        key: recipient.key,
        data,
        mime: kind === 'file' ? file!.type || 'application/octet-stream' : TEXT_TYPE,
        ...(kind === 'file' ? { filename: file!.name } : {}),
        signer: signer?.privateKey,
      });
      setResult({
        text: sealed.text,
        format: sealed.format,
        recipient,
        inputs,
        ...(signer ? { signerName: signer.name } : {}),
        ...(kind === 'file' ? { file: { name: downloadName(file!.name), size: data.length } } : {}),
      });
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Send a message">
      <Task number={1} title="Receiver">
        <div className="recipient-picker">
          <label htmlFor="recipient">Who is it for?</label>
          <select
            id="recipient"
            value={selected}
            onChange={(event) => setPicked(event.target.value)}
          >
            <option value="">Choose a person…</option>
            {people.length > 0 && (
              <optgroup label="People you saved">
                {people.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name} · {entry.bits}-bit{isChecked(entry) ? '' : ' · not checked'}
                  </option>
                ))}
              </optgroup>
            )}
            <option value={ADD}>+ Add a new person…</option>
            {pasted && <option value={ONCE}>{pasted.label} (used once)</option>}
            <optgroup label="Practice keys (not secret)">
              {practice.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name} · {entry.bits}-bit
                </option>
              ))}
            </optgroup>
            {mine.length > 0 && (
              <optgroup label="My own keys">
                {mine.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name} · {entry.bits}-bit
                    {entry.privateKey ? '' : ' · not confirmed here'}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {chosenEntry && isPractice(chosenEntry) && (
            <p className="practice-warning">
              <b>For practice only:</b> this key is built into the app and its private key is
              public, so anyone can open what you lock with it. Use your own key for real messages.
            </p>
          )}
          {chosenEntry?.source === 'mine' && !chosenEntry.privateKey && (
            <small>
              This device does not hold the private key for this entry, so it cannot confirm that it
              is yours.
            </small>
          )}
          {chosenEntry?.source === 'contact' && !isChecked(chosenEntry) && (
            <small>
              You have not checked that this key is really theirs. Compare fingerprints under
              “Keys”.
            </small>
          )}
        </div>
        {selected === ADD && (
          <div className="inline-panel framed">
            <AddPerson
              id="new"
              stay
              onAdded={(entry) => setPicked(entry.id)}
              onOnce={(value) => {
                setPasted(value);
                setPicked(ONCE);
              }}
            />
          </div>
        )}
        {keyProblem && (
          <p className="error" role="alert">
            {keyProblem}
          </p>
        )}
      </Task>

      <Task number={2} title="Message">
        <TabList
          id="send"
          label="What to send"
          className="small"
          items={[
            { id: 'text', label: 'A message' },
            { id: 'file', label: 'A file' },
          ]}
          value={kind}
          onChange={(next) => {
            // the file box starts empty again, so forget the file that was in it
            setFile(null);
            setKind(next);
          }}
        />
        <TabPanel id="send" value={kind}>
          {kind === 'text' ? (
            <div className="field">
              <label htmlFor="msg-text">Message to encrypt</label>
              <textarea
                id="msg-text"
                rows={4}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
              {capacity && !keyProblem && (
                <small>
                  {capacity.length.toLocaleString()} of {capacity.max.toLocaleString()} bytes
                  {effective !== 'hybrid' &&
                    capacity.blocks > 1 &&
                    ` · ${capacity.blocks.toLocaleString()} blocks`}
                </small>
              )}
              {!keyProblem && capacity?.problem && (
                <p className="error" role="alert">
                  {capacity.problem}
                </p>
              )}
            </div>
          ) : (
            <div className="field">
              <label htmlFor="msg-file">File to encrypt (up to 25 MiB)</label>
              <input
                id="msg-file"
                type="file"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
              {file && (
                <small>
                  {file.name} · {size(file.size)}
                </small>
              )}
            </div>
          )}
        </TabPanel>
      </Task>

      <Task number={3} title="Lock it">
        <label className="check">
          <input
            type="checkbox"
            checked={signing}
            disabled={signers.length === 0}
            onChange={(event) => setSigning(event.target.checked)}
          />{' '}
          Also sign it, so the receiver knows it is from me
        </label>
        {signing && (
          <div className="field">
            <label htmlFor="signer">Sign as</label>
            <select
              id="signer"
              value={signer?.id ?? ''}
              onChange={(event) => setSignerId(event.target.value)}
            >
              {signers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.bits}-bit)
                </option>
              ))}
            </select>
            <small>
              {signer && isPractice(signer)
                ? 'A practice signature: this key is public, so it does not show the message is from you. Make your own key under “Receive”.'
                : 'Signing uses the hybrid method.'}
            </small>
          </div>
        )}
        {signers.length === 0 && (
          <p className="note">Signing needs a 1024 or 2048-bit key with a private part.</p>
        )}
        {kind === 'file' ? (
          <p className="note">
            Files always use the hybrid method: AES for the data, RSA for the AES key.
          </p>
        ) : (
          <fieldset className="methods">
            <legend>Encryption method</legend>
            <div className="method-picks">
              {METHODS.map((item) => (
                <label key={item.id} className={`method${effective === item.id ? ' picked' : ''}`}>
                  <input
                    type="radio"
                    name="method"
                    checked={effective === item.id}
                    disabled={Boolean(signer) && item.id !== 'hybrid'}
                    onChange={() => setMethod(item.id)}
                    aria-describedby="method-note"
                  />
                  <b>{item.label}</b>
                </label>
              ))}
            </div>
            <p className="method-note" id="method-note" aria-live="polite">
              {withPowers(METHODS.find((item) => item.id === effective)!.text)}
            </p>
          </fieldset>
        )}

        <div className="controls">
          <button
            type="button"
            className="primary big"
            disabled={busy || !recipient || Boolean(keyProblem) || Boolean(capacity?.problem)}
            onClick={() => void go()}
          >
            {busy ? 'Encrypting…' : kind === 'file' ? 'Encrypt file' : 'Encrypt message'}
          </button>
          {!recipient && <span className="note">First choose who it is for.</span>}
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </Task>
      {current && (
        <div className="result" role="status">
          <p>
            <strong>Locked.</strong> Send this whole text to {current.recipient.label}. Only{' '}
            {current.recipient.label}’s private key can open it.
          </p>
          {(current.recipient.source === 'demo' || current.recipient.source === 'lecture') && (
            <p className="note">
              Practice only: that private key is built into this app, so anyone can open this.
            </p>
          )}
          <p className="note">Format: {FORMAT_NAMES[current.format]}</p>
          {current.text.length > LONG_TEXT ? (
            <p className="note" id="envelope-long">
              The result is {current.text.length.toLocaleString()} characters, too long to show
              here. Download it{canOpen ? ', or try decrypting it' : ''}.
            </p>
          ) : (
            <>
              <label className="visually" htmlFor="envelope-out">
                Encrypted result
              </label>
              <textarea
                id="envelope-out"
                readOnly
                rows={4}
                value={current.text}
                className="mono-box"
              />
            </>
          )}
          <div className="controls">
            {current.text.length <= LONG_TEXT && <CopyText value={current.text} label="Copy" />}
            {current.text.length <= LONG_TEXT && (
              <ShareText key={current.text} value={current.text} />
            )}
            <button
              type="button"
              onClick={() => save(current.text, 'text/plain', savedName(current))}
            >
              Download
            </button>
            {canOpen && (
              <button type="button" onClick={() => onDecrypt(current.text)}>
                Try decrypting it →
              </button>
            )}
          </div>
          <WhatHappened result={current} />
        </div>
      )}
    </section>
  );
}

function SignatureLine({
  format,
  signature,
}: {
  format: MessageFormat;
  signature: SignatureResult;
}) {
  const keys = useKeyring();
  if (format !== 'jwe')
    return (
      <p className="sigline neutral">
        No signature to check: this method cannot carry one, so nothing here proves who sent it. To
        prove the sender, encrypt with the hybrid method and choose “Also sign”.
      </p>
    );
  const { tone, text } = signatureNote(signature, keys.entries);
  return <p className={`sigline ${tone}`}>{text}</p>;
}

// my keys that are saved in the account but whose private part is not on this device
const waitingKeys = (entries: readonly KeyEntry[], copies: AccountCopies) =>
  entries.filter(
    (entry) => entry.source === 'mine' && !entry.privateKey && copies.saved?.has(entry.fingerprint),
  );

// your own key comes first: without one nobody can write to you
function MyAddress({ copies }: { copies: AccountCopies }) {
  const keys = useKeyring();
  const session = useBrowserSession();
  const mine = keys.entries.filter(
    (entry) => entry.source === 'mine' && entry.privateKey && entry.bits >= 1024,
  );
  const [id, setId] = useState('');
  const shared = mine.find((entry) => entry.id === id) ?? mine.at(-1);
  const waiting = waitingKeys(keys.entries, copies);
  const looking = Boolean(copies.accountId) && !copies.saved && !copies.failed;
  const needKey = (
    <>
      <p>
        <b>To receive messages you first need your own key.</b> A key you make here is the same as
        one made on the <Link to="/lecture/keys">Keys page</Link>, and appears there too.
      </p>
      <MakeMyKey id="receive" session={session} />
    </>
  );
  return (
    <div className="inline-panel">
      <KeyMade session={session} next="Now give the sender your public key, shown below." />
      {keys.storageProblem && !session.made && <p className="error">{keys.storageProblem}</p>}
      {waiting.map((entry) => (
        <div key={entry.id}>
          <p>
            <b>“{entry.name}” is saved in your account.</b> Get it with your password to read
            messages sent to it.
          </p>
          <AccountCopy entry={entry} copies={copies} />
        </div>
      ))}
      {!shared ? (
        looking ? (
          <p role="status">Looking for keys saved in your account…</p>
        ) : waiting.length ? (
          <Collapse title="Make a new key instead">
            <p className="warn">A new key cannot open messages locked for your saved one.</p>
            <MakeMyKey id="receive" session={session} />
          </Collapse>
        ) : (
          needKey
        )
      ) : (
        <Collapse title="Your public key and fingerprint" open lazy>
          {mine.length > 1 && (
            <div className="field">
              <label htmlFor="share-key">Which of your keys?</label>
              <select id="share-key" value={shared.id} onChange={(e) => setId(e.target.value)}>
                {mine.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name} ({entry.bits}-bit)
                  </option>
                ))}
              </select>
            </div>
          )}
          <SharePanel key={shared.id} entry={shared} />
        </Collapse>
      )}
    </div>
  );
}

// decrypt
function Receive({ text, setText }: { text: string; setText: (value: string) => void }) {
  const keyring = useKeyringStore();
  const keys = useKeyring();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [opened, setOpened] = useState<Opened | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [holderId, setHolderId] = useState('');
  const holders = keys.entries.filter((entry) => entry.privateKey);
  const copies = useAccountCopies();
  const pool = holderId ? holders.filter((entry) => entry.id === holderId) : holders;
  const change = (value: string) => {
    setText(value);
    setOpened(null);
    setError('');
  };

  async function go() {
    setBusy(true);
    setError('');
    setOpened(null);
    try {
      setOpened(
        await messageJob({
          type: 'open',
          text,
          keys: pool.map((entry) => entry.privateKey!),
          // read at this moment, so a sender added a second ago is included
          senders: knownSenders(keyring.getState().entries),
        }),
      );
    } catch (cause) {
      const reason = message(cause);
      const lost = !reason.includes('None of your private keys')
        ? ''
        : waitingKeys(keyring.getState().entries, copies).length
          ? ' A key saved in your account is not on this device yet: get it with your password in step 1 above, then press Decrypt again.'
          : // other tools make bare ciphertext the lab cannot read, so a new key would not help
            !looksLikeJwe(text.replace(/\s+/g, ''))
            ? ''
            : ' If the key you gave the sender is missing here, for example after a reload, import its private key file on the Keys page. Without a copy, make a new key and ask the sender to send again.';
      setError(
        holderId
          ? `${reason} You chose to decrypt with one specific private key. If the message was locked for someone else, choose “Any of my keys”.`
          : reason + lost,
      );
    } finally {
      setBusy(false);
    }
  }
  const opener = opened && holders.find((entry) => entry.fingerprint === opened.keyId);

  return (
    <section aria-label="Receive a message">
      <Task number={1} title="Give the sender your public key">
        <MyAddress copies={copies} />
      </Task>
      <Task number={2} title="Open the message you received">
        {text.length > LONG_TEXT ? (
          <div className="field">
            <span className="label">Message you received</span>
            <p className="note">
              A long message is loaded ({text.length.toLocaleString()} characters). It is not shown,
              to keep the page responsive.
            </p>
            <div className="controls">
              <button type="button" onClick={() => change('')}>
                Remove it
              </button>
            </div>
          </div>
        ) : (
          <div className="field">
            <label htmlFor="envelope-in">Message you received</label>
            <textarea
              id="envelope-in"
              rows={5}
              value={text}
              spellCheck={false}
              onChange={(event) => change(event.target.value)}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData('text');
                if (pasted.length <= LONG_TEXT) return;
                event.preventDefault();
                change(pasted);
              }}
              placeholder="Paste the whole locked message here"
            />
          </div>
        )}
        <Collapse title="Choose the private key (found automatically)">
          <div className="field">
            <label htmlFor="holder">Decrypt with the private key of</label>
            <select
              id="holder"
              value={holderId}
              onChange={(event) => setHolderId(event.target.value)}
            >
              <option value="">Any of my keys (the lab finds the right one)</option>
              {holders.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name} · {entry.bits}-bit
                </option>
              ))}
            </select>
            <small>
              Only keys whose private part is in this browser are listed. For a message made with
              another tool, first import its private key on the <Link to="/lecture/keys">Keys</Link>{' '}
              page.
            </small>
          </div>
        </Collapse>
        <div className="controls">
          <button type="button" className="primary big" disabled={busy} onClick={() => void go()}>
            {busy ? 'Decrypting…' : 'Decrypt'}
          </button>
          <button type="button" onClick={() => picker.current?.click()}>
            Choose a file…
          </button>
          <input
            ref={picker}
            type="file"
            hidden
            accept=".jwe,.txt,text/plain"
            aria-label="Encrypted file"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              // a 25 MiB file becomes about 64 million characters at most
              if (file.size > 70_000_000) {
                change('');
                setError('This file is too large to be an encrypted message.');
                return;
              }
              change(await file.text());
            }}
          />
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {opened && (
          <div className="result" role="status">
            {opened.text !== null ? (
              <>
                <p>
                  Decrypted with{' '}
                  {opener ? (
                    <>
                      <b>{opener.name}</b>’s private key:
                    </>
                  ) : (
                    'your private key:'
                  )}
                </p>
                {opened.text ? (
                  <p className="recovered">{opened.text}</p>
                ) : (
                  <p className="note">The message is empty.</p>
                )}
              </>
            ) : (
              <>
                <p>
                  Decrypted the file <b>{opened.filename}</b> ({size(opened.data.length)}).
                </p>
                <button
                  type="button"
                  onClick={() =>
                    save(new Uint8Array(opened.data).buffer, opened.mime, opened.filename)
                  }
                >
                  Save the file
                </button>
              </>
            )}
            <SignatureLine format={opened.format} signature={opened.signature} />
            {opened.signature.status === 'unknown-sender' && (
              <Collapse title="Add the sender" lazy>
                <AddPerson id="sender" stay onAdded={() => void go()} />
              </Collapse>
            )}
          </div>
        )}
      </Task>
    </section>
  );
}

export function MessagesPage() {
  const [task, setTask] = useState<'encrypt' | 'decrypt'>('encrypt');
  const [inbox, setInbox] = useState('');
  // goes up when a result is sent over, which clears the old decryption
  const [round, setRound] = useState(0);
  return (
    <LessonArticle tool>
      <LessonHeader title="Send and receive secret messages" />
      <Idea>
        To <b>send</b>, lock a message with the receiver’s <b>public</b> key. To <b>receive</b>,
        open it with your own <b>private</b> key. This app locks and opens messages. You send them
        with any app you like.
      </Idea>
      <SlideRef>ch09 “RSA Use” and “Authentication and confidentiality”.</SlideRef>
      <UsedFor>
        This is RSA used for real: any text or file, locked for a chosen person, optionally signed.
        For long messages and files RSA locks a small AES key, and AES does the heavy work. To work
        with the numbers by hand, use <Link to="/lecture/rsa">RSA by hand</Link>.
      </UsedFor>
      <Words terms={['aes', 'publicKey', 'privateKey', 'signature', 'plaintext', 'ciphertext']} />
      <TabList
        id="messages"
        label="What do you want to do?"
        className="main-tabs"
        items={[
          { id: 'encrypt', label: 'Send' },
          { id: 'decrypt', label: 'Receive' },
        ]}
        value={task}
        onChange={setTask}
      />
      {/* both stay on the page, so switching tabs keeps what you typed */}
      <TabPanel id="messages" value={task}>
        <div hidden={task !== 'encrypt'}>
          <Send
            onDecrypt={(value) => {
              setInbox(value);
              setRound((count) => count + 1);
              setTask('decrypt');
            }}
          />
        </div>
        <div hidden={task !== 'decrypt'}>
          <Receive key={round} text={inbox} setText={setInbox} />
        </div>
      </TabPanel>
    </LessonArticle>
  );
}
