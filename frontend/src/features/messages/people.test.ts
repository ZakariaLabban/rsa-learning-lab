import { describe, expect, it } from 'vitest';
import refs from '../../engine/__vectors__/reference-vectors.json';
import { deriveKey } from '../../engine/math';
import { Keyring } from '../../keyring';
import { signingEntries } from '../encrypt/model';
import { signatureNote, startingRecipient, startingSigner, verifyingEntries } from './people';

const keys = refs.keys.map((k) => deriveKey(BigInt(k.p), BigInt(k.q), BigInt(k.e)));

describe('who a message is for and from', () => {
  it('never starts on your own key', async () => {
    const ring = new Keyring(null);
    await ring.ready;
    const mine = await ring.addMine(keys[0], 'Me');
    await ring.setActive(mine.id);
    expect(startingRecipient(ring.getState().entries)).toBe('demo-alice');
    await ring.addContact(keys[1], 'Sami');
    expect(startingRecipient(ring.getState().entries)).toBe('');
  });
  it('signs with your own key, and with Alice only when you have none', async () => {
    const ring = new Keyring(null);
    await ring.ready;
    const signers = () => signingEntries(ring.getState().entries);
    expect(startingSigner(signers())?.id).toBe('demo-alice');
    await ring.addMine(keys[0], 'Old');
    const newest = await ring.addMine(keys[1], 'Newest');
    expect(startingSigner(signers())?.id).toBe(newest.id);
  });
  it('trusts a signature only as far as the saved key was checked', async () => {
    const ring = new Keyring(null);
    await ring.ready;
    const person = await ring.addContact(keys[0], 'Sami');
    const note = (id: string, valid = true) => signatureNote(valid, ring.get(id)!);
    expect(note(person.id)).toMatchObject({ tone: 'warn' });
    expect(note(person.id).text).toContain('have not checked');
    ring.setVerified(person.id, true);
    expect(note(person.id)).toMatchObject({ tone: 'good' });
    expect(note(person.id, false)).toMatchObject({ tone: 'bad' });
    expect(note('demo-alice').text).toContain('practice key Alice');
    const mine = await ring.addMine(keys[1], 'Me');
    expect(note(mine.id).text).toContain('your own key');
    expect(verifyingEntries(ring.getState().entries).map((e) => e.id)).not.toContain('lecture');
  });
});
