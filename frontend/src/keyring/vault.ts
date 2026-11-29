// a private key saved to the account is encrypted here, in the browser, with the user's
// password. the server only ever gets the encrypted copy
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  fromBase64,
  randomBytes,
  toBase64,
  utf8,
} from '../engine/encoding';
import type { PrivateKey } from '../engine/math';
import { privatePem } from '../engine/standard/pem';
import { parseKeyFile } from './files';

export const MIN_PASSWORD = 12;
// slow on purpose, so guessing passwords from a stolen copy takes a long time
const ITERATIONS = 600_000;
const MAX_ITERATIONS = 10_000_000;
const MAX_BYTES = 6000;

export type LockedKey = {
  fingerprint: string;
  salt: string;
  iv: string;
  ciphertext: string;
  iterations: number;
};

const WRONG = 'Wrong password, or the saved copy is damaged.';

// AES needs a 256 bit key and a password is not one, so PBKDF2 turns it into one
async function aesKey(password: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey(
    'raw',
    // the same password typed on two devices must give the same bytes
    utf8.encode(password.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      base,
      256,
    ),
  );
}

// ties a saved copy to one account and one key, so copies cannot be swapped around
const boundTo = (accountId: string, keyFingerprint: string) =>
  utf8.encode(`rsa-lab.vault.v1:${accountId}:${keyFingerprint}`);

export async function lockKey(
  key: PrivateKey,
  keyFingerprint: string,
  password: string,
  accountId: string,
): Promise<LockedKey> {
  const typed = Array.from(password.trim());
  if (typed.length < MIN_PASSWORD)
    throw new Error(`Use a password of at least ${MIN_PASSWORD} characters.`);
  if (new Set(typed).size < 5)
    throw new Error('This password is too easy to guess. Use more different characters.');
  const salt = randomBytes(16),
    iv = randomBytes(12);
  const sealed = await aesGcmEncrypt(
    utf8.encode(privatePem(key)),
    await aesKey(password, salt, ITERATIONS),
    iv,
    boundTo(accountId, keyFingerprint),
  );
  return {
    fingerprint: keyFingerprint,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(sealed),
    iterations: ITERATIONS,
  };
}

export async function unlockKey(
  locked: LockedKey,
  password: string,
  accountId: string,
): Promise<PrivateKey> {
  const { iterations } = locked;
  // fewer rounds would be weaker, and far more would freeze the page
  if (!Number.isInteger(iterations) || iterations < ITERATIONS || iterations > MAX_ITERATIONS)
    throw new Error(WRONG);
  let text: string;
  try {
    const plain = await aesGcmDecrypt(
      fromBase64(locked.ciphertext, MAX_BYTES),
      await aesKey(password, fromBase64(locked.salt, 16), iterations),
      fromBase64(locked.iv, 12),
      boundTo(accountId, locked.fingerprint),
    );
    text = new TextDecoder().decode(plain);
  } catch {
    throw new Error(WRONG);
  }
  const parsed = await parseKeyFile(text);
  if (parsed.kind !== 'pair' || parsed.fingerprint !== locked.fingerprint)
    throw new Error('The saved copy does not belong to this key.');
  return parsed.key;
}
