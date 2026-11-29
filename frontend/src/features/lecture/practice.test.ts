import { describe, expect, it } from 'vitest';
import { inverse, modexp, totient } from '../../engine/math';
import { PRACTICE_KINDS, practiceQuestion, practiceSet } from './practice';

const numbers = (text: string) => text.match(/\d+/g)!.map(BigInt);

describe('practice questions', () => {
  it('lecture level uses the slide numbers', () => {
    const byKind = Object.fromEntries(practiceSet(1, 'lecture').map((q) => [q.kind, q]));
    expect(byKind.gcd.answer).toBe(2n);
    expect(byKind.inverse.answer).toBe(355n);
    expect(byKind.d.answer).toBe(23n);
    expect(byKind.encrypt.answer).toBe(11n);
    expect(byKind.decrypt.answer).toBe(88n);
    expect(byKind.phi.answer).toBe(160n);
    expect(byKind.mr.answer).toBe(17n);
    expect(byKind.crt.answer).toBe(52n);
  });
  it('every random answer agrees with independent engine math', () => {
    for (const level of ['random', 'hard'] as const)
      for (let seed = 0; seed < 300; seed++)
        for (const kind of PRACTICE_KINDS) {
          const q = practiceQuestion(kind, seed, level);
          const n = numbers(q.prompt);
          expect(q.answer).toBeGreaterThanOrEqual(0n);
          if (kind === 'phi') expect(q.answer).toBe(totient(n[0] * n[1]));
          if (kind === 'power') expect(q.answer).toBe(modexp(n[0], n[1], n[2]));
          if (kind === 'encrypt') expect(q.answer).toBe(modexp(n[2], n[0], n[1]));
          if (kind === 'decrypt') expect(modexp(n[2], n[0], n[1])).toBe(q.answer);
          if (kind === 'inverse') expect(q.answer).toBe(inverse(n[0], n[1]));
          if (kind === 'd') expect(q.answer).toBe(inverse(n[2], (n[0] - 1n) * (n[1] - 1n)));
          if (kind === 'mr') {
            // prompt numbers: n, 1, 2, k, a  → q = (n − 1) / 2^k
            const [modulus, k, base] = [n[0], n[3], n[4]];
            expect(q.answer).toBe(modexp(base, (modulus - 1n) >> k, modulus));
          }
          if (kind === 'crt') {
            // prompt numbers: 0, top, then each residue followed by its modulus
            expect(n.length).toBe(level === 'hard' ? 8 : 6);
            expect(q.answer).toBeLessThanOrEqual(n[1]);
            for (let i = 2; i < n.length; i += 2) expect(q.answer % n[i + 1]).toBe(n[i]);
          }
        }
  });
  it('uses bigger numbers on the challenging level', () => {
    for (let seed = 0; seed < 100; seed++) {
      const size = (kind: 'gcd' | 'phi', level: 'random' | 'hard') =>
        numbers(practiceQuestion(kind, seed, level).prompt).reduce((sum, x) => sum + x, 0n);
      for (const kind of ['gcd', 'phi'] as const)
        expect(size(kind, 'hard')).toBeGreaterThan(size(kind, 'random'));
    }
  });
  it('is reproducible and rejects bad seeds', () => {
    expect(practiceSet(42, 'random')).toEqual(practiceSet(42, 'random'));
    expect(() => practiceQuestion('gcd', -1, 'random')).toThrow('seed');
  });
});
