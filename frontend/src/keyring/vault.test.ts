// the encrypted copy of a private key that is saved to an account
import { describe, expect, it } from 'vitest';
import refs from '../engine/__vectors__/reference-vectors.json';
import { deriveKey } from '../engine/math';
import { fingerprint } from '../engine/encoding';
import { lockKey, unlockKey } from './vault';

const full = deriveKey(
  BigInt(refs.keys.at(-1)!.p),
  BigInt(refs.keys.at(-1)!.q),
  BigInt(refs.keys.at(-1)!.e),
);
const tiny = deriveKey(61n, 53n, 17n);
const account = '11111111-1111-4111-8111-111111111111';
const password = 'correct horse battery';
const flip = (text: string) => (text[0] === 'A' ? 'B' : 'A') + text.slice(1);

describe('private keys saved to an account', () => {
  it.each([
    ['a full size key', full],
    ['a teaching key', tiny],
  ])('brings back %s with the right password', async (_, key) => {
    const mark = await fingerprint(key);
    const locked = await lockKey(key, mark, password, account);
    expect((await unlockKey(locked, password, account)).d).toBe(key.d);
    // nothing readable is in what gets uploaded
    const sent = JSON.stringify(locked);
    expect(sent).not.toContain('PRIVATE');
    expect(sent).not.toContain(password);
    expect(sent).not.toContain(String(key.d));
  });

  it('uses a new salt and nonce every time', async () => {
    const mark = await fingerprint(tiny);
    const [a, b] = [
      await lockKey(tiny, mark, password, account),
      await lockKey(tiny, mark, password, account),
    ];
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('refuses a wrong password and any change to the copy', async () => {
    const mark = await fingerprint(tiny);
    const locked = await lockKey(tiny, mark, password, account);
    await expect(unlockKey(locked, `${password}!`, account)).rejects.toThrow('Wrong password');
    for (const changed of [
      { ...locked, ciphertext: flip(locked.ciphertext) },
      { ...locked, iv: flip(locked.iv) },
      { ...locked, salt: flip(locked.salt) },
      { ...locked, fingerprint: 'a'.repeat(64) },
      { ...locked, iterations: 1000 },
      { ...locked, iterations: 2_000_000_000 },
    ])
      await expect(unlockKey(changed, password, account)).rejects.toThrow('Wrong password');
    await expect(
      unlockKey(locked, password, '22222222-2222-4222-8222-222222222222'),
    ).rejects.toThrow('Wrong password');
  });

  it('asks for a password of at least 12 characters', async () => {
    await expect(lockKey(tiny, await fingerprint(tiny), 'short pass', account)).rejects.toThrow(
      'at least 12',
    );
  });

  it('treats the same password typed in two ways as one', async () => {
    const mark = await fingerprint(tiny);
    const locked = await lockKey(tiny, mark, 'café and a long tail', account);
    await expect(unlockKey(locked, 'café and a long tail', account)).resolves.toBeDefined();
  });
});
