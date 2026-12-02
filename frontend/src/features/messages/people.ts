// choosing who a message is for, who signs it, and what a signature result really means
import { isChecked, type KeyEntry } from '../../keyring';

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

// keys that can check a signature: anyone's public key of a real size
export const verifyingEntries = (entries: readonly KeyEntry[]) =>
  entries.filter((entry) => entry.bits === 1024 || entry.bits === 2048);

// what checking a signature with one chosen key shows. a correct signature only shows that
// this key made it. whether the key belongs to the person depends on how it got saved
export function signatureNote(valid: boolean, entry: KeyEntry): SignatureNote {
  if (!valid)
    return {
      tone: 'bad',
      text: `✗ Not valid with the key of ${entry.name}: someone else signed this, or it was changed after signing.`,
    };
  if (isPractice(entry))
    return {
      tone: 'neutral',
      text: `✓ Valid with the practice key ${entry.name}. But anyone can sign with a practice key, so it does not show who sent this.`,
    };
  // only a private key held here proves that a key is yours. a synced row alone does not
  if (entry.source === 'mine')
    return entry.privateKey
      ? { tone: 'good', text: `✓ Valid: signed with your own key “${entry.name}”.` }
      : {
          tone: 'warn',
          text: `✓ Valid with “${entry.name}” under your keys, but this device does not hold its private key, so it cannot confirm that the key is yours.`,
        };
  return isChecked(entry)
    ? { tone: 'good', text: `✓ Valid: signed by ${entry.name}, whose key you have checked.` }
    : {
        tone: 'warn',
        text: `✓ Valid with the key saved as ${entry.name}. You have not checked that this key is really theirs.`,
      };
}
