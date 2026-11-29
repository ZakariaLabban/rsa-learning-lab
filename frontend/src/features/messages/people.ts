// choosing who a message is for, who signs it, and what a signature result really means
import type { SignatureResult } from '../../engine/rsa';
import { isChecked, type KeyEntry } from '../../keyring';
import { describeSignature } from '../encrypt/model';

export const isPractice = (entry: { source: string }) =>
  entry.source === 'demo' || entry.source === 'lecture';

// never your own key. with saved people the student picks one, otherwise practice with Alice
export function startingRecipient(entries: readonly KeyEntry[]): string {
  return entries.some((entry) => entry.source === 'contact') ? '' : 'demo-alice';
}

// your newest key signs when you have one, otherwise the practice key Alice
export function startingSigner(signers: readonly KeyEntry[]): KeyEntry | undefined {
  return (
    signers.filter((entry) => entry.source === 'mine').at(-1) ??
    signers.find((entry) => entry.id === 'demo-alice') ??
    signers[0]
  );
}

export type SignatureNote = { tone: 'good' | 'warn' | 'bad' | 'neutral'; text: string };

// a correct signature only shows which saved key made it. whether that key
// belongs to the person depends on how it got saved
export function signatureNote(
  signature: SignatureResult,
  entries: readonly KeyEntry[],
): SignatureNote {
  if (signature.status === 'unknown-sender')
    return {
      tone: 'warn',
      text: 'Signed by a key you have not saved. Add the sender’s public key to see who it is.',
    };
  if (signature.status !== 'valid') return describeSignature(signature);
  const matches = entries.filter((entry) => entry.fingerprint === signature.sender);
  // only a private key held here proves that a key is yours. a synced row alone does not
  const mine = matches.find((entry) => entry.source === 'mine' && entry.privateKey);
  if (mine) return { tone: 'good', text: `✓ Signed with your own key “${mine.name}”.` };
  const person = matches.find((entry) => entry.source === 'contact');
  if (person && isChecked(person))
    return { tone: 'good', text: `✓ Signed by ${person.name}, whose key you have checked.` };
  if (person)
    return {
      tone: 'warn',
      text: `The signature matches the key saved as ${person.name}. You have not checked that this key is really theirs.`,
    };
  const listed = matches.find((entry) => entry.source === 'mine');
  if (listed)
    return {
      tone: 'warn',
      text: `The signature matches “${listed.name}” under your keys, but this device does not hold its private key, so it cannot confirm that the key is yours.`,
    };
  const practice = matches.find(isPractice);
  return {
    tone: 'warn',
    text: `The signature matches the practice key ${practice?.name ?? 'built into the app'}. Anyone can sign with it, so it does not show who sent this.`,
  };
}
