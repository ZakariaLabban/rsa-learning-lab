// practice questions like in the lecture. answers come from the same
// functions the lessons use
import { crtSolve, crtSplit, type CrtResult } from './advanced';
import {
  extendedEuclid,
  gcdTable,
  millerRabinRun,
  power,
  rsaSetup,
  type EeaResult,
  type GcdRow,
  type PowerResult,
} from './model';

export type PracticeKind =
  'gcd' | 'phi' | 'inverse' | 'd' | 'power' | 'encrypt' | 'decrypt' | 'mr' | 'crt';
export type Solution =
  | { type: 'gcd'; rows: GcdRow[]; gcd: bigint }
  | { type: 'eea'; run: EeaResult }
  | { type: 'power'; run: PowerResult }
  | { type: 'crt'; run: CrtResult }
  | { type: 'text'; lines: string[] };
export type PracticeQuestion = {
  id: string;
  kind: PracticeKind;
  title: string;
  prompt: string;
  answer: bigint;
  hint: string;
  solution: Solution;
};
// random is the easy level, hard uses bigger numbers that can still be worked by hand
export type Level = 'lecture' | 'random' | 'hard';

export const PRACTICE_KINDS: PracticeKind[] = [
  'gcd',
  'phi',
  'inverse',
  'd',
  'power',
  'encrypt',
  'decrypt',
  'mr',
  'crt',
];

// tiny seeded random generator (same seed = same quiz). not for real crypto
function generator(seed: number) {
  let state = seed >>> 0;
  return (limit: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % limit;
  };
}
const PRIMES = [11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n];
const BIGGER_PRIMES = [41n, 43n, 47n, 53n, 59n, 61n, 67n, 71n, 73n, 79n, 83n, 89n, 97n];

export function practiceQuestion(kind: PracticeKind, seed: number, level: Level): PracticeQuestion {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error('Use a seed from 0 to 4294967295.');
  const draw = generator(seed + PRACTICE_KINDS.indexOf(kind) * 7919);
  const lecture = level === 'lecture',
    hard = level === 'hard';
  // a random number from low up to low + count - 1
  const from = (low: number, count: number) => BigInt(low + draw(count));
  const primes = hard ? BIGGER_PRIMES : PRIMES;
  const p = lecture ? 17n : primes[draw(primes.length)];
  const others = primes.filter((x) => x !== p);
  const q = lecture ? 11n : others[draw(others.length)];
  const phi = (p - 1n) * (q - 1n);
  const choices = hard ? [7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n] : [3n, 5n, 7n, 11n, 13n];
  const exponents = choices.filter((x) => x < phi && gcdTable(x, phi).gcd === 1n);
  const e = lecture ? 7n : exponents[draw(exponents.length)];
  const setup = rsaSetup(p, q, e);
  const id = `${kind}-${seed}-${level}`;
  switch (kind) {
    case 'gcd': {
      const a = lecture ? 1970n : hard ? from(2000, 8000) : from(100, 900),
        b = lecture ? 1066n : hard ? from(1000, 5000) : from(50, 500);
      const run = gcdTable(a, b);
      return {
        id,
        kind,
        title: 'Greatest common divisor',
        prompt: `Find gcd(${a}, ${b}).`,
        answer: run.gcd,
        hint: 'gcd(a, b) = gcd(b, a mod b). Repeat until the remainder is 0.',
        solution: { type: 'gcd', ...run },
      };
    }
    case 'phi':
      return {
        id,
        kind,
        title: 'Euler’s totient',
        prompt: `n = ${p} × ${q}, both primes. Find φ(n).`,
        answer: phi,
        hint: 'φ(pq) = (p − 1)(q − 1).',
        solution: {
          type: 'text',
          lines: [`φ(n) = (p − 1)(q − 1) = ${p - 1n} × ${q - 1n} = ${phi}`],
        },
      };
    case 'inverse': {
      const m = lecture ? 1759n : hard ? from(1000, 4000) : from(200, 800);
      let b = lecture ? 550n : BigInt(2 + draw(Number(m) - 3));
      while (gcdTable(b, m).gcd !== 1n) b++;
      const run = extendedEuclid(m, b);
      return {
        id,
        kind,
        title: 'Inverse mod m',
        prompt: `Find ${b}⁻¹ mod ${m}, using the Extended Euclid table.`,
        answer: run.inverse!,
        hint: 'Start with (1, 0, m) and (0, 1, b). Stop when B3 = 1: the inverse is B2 (add m if it is negative).',
        solution: { type: 'eea', run },
      };
    }
    case 'd': {
      const run = extendedEuclid(phi, e);
      return {
        id,
        kind,
        title: 'Private exponent',
        prompt: `An RSA key has p = ${p}, q = ${q} and e = ${e}. Find d.`,
        answer: setup.d,
        hint: 'First φ(n) = (p − 1)(q − 1). Then d = e⁻¹ mod φ(n).',
        solution: { type: 'eea', run },
      };
    }
    case 'power': {
      const a = lecture ? 7n : hard ? from(11, 89) : from(2, 10),
        b = lecture ? 13n : hard ? from(40, 160) : from(5, 30),
        n = lecture ? 53n : hard ? from(100, 900) : from(53, 20);
      const run = power(a, b, n);
      return {
        id,
        kind,
        title: 'Powers mod n',
        prompt: `Compute ${a}^${b} mod ${n}.`,
        answer: run.result,
        hint: 'Square and reduce: a¹, a², a⁴, a⁸ … then multiply the powers that add up to the exponent.',
        solution: { type: 'power', run },
      };
    }
    case 'encrypt': {
      const M = lecture ? 88n : BigInt(2 + draw(Number(setup.n) - 3));
      const run = power(M, setup.e, setup.n);
      return {
        id,
        kind,
        title: 'Encrypt',
        prompt: `Public key {e = ${setup.e}, n = ${setup.n}}. Encrypt M = ${M}.`,
        answer: run.result,
        hint: 'C = M^e mod n. Use square and multiply.',
        solution: { type: 'power', run },
      };
    }
    case 'decrypt': {
      const M = lecture ? 88n : BigInt(2 + draw(Number(setup.n) - 3));
      const C = power(M, setup.e, setup.n).result;
      const run = power(C, setup.d, setup.n);
      return {
        id,
        kind,
        title: 'Decrypt',
        prompt: `Private key {d = ${setup.d}, n = ${setup.n}}. Decrypt C = ${C}.`,
        answer: M,
        hint: 'M = C^d mod n. Use square and multiply.',
        solution: { type: 'power', run },
      };
    }
    case 'mr': {
      // the harder list also has composite numbers
      const candidates = hard
        ? [221n, 341n, 561n, 569n, 641n, 761n, 881n, 1009n, 1105n, 1729n]
        : [29n, 37n, 41n, 53n, 61n];
      const n = lecture ? 29n : candidates[draw(candidates.length)];
      const a = lecture ? 10n : BigInt(2 + draw(Number(n) - 4));
      const run = millerRabinRun(n, a);
      return {
        id,
        kind,
        title: 'Miller–Rabin',
        prompt: `n = ${n}, so n − 1 = 2^${run.k} × q with q odd. With a = ${a}, find a^q mod n.`,
        answer: run.terms[0].value,
        hint: 'Find q by halving n − 1 until it is odd, then use square and multiply.',
        solution: { type: 'power', run: power(a, run.q, n) },
      };
    }
    case 'crt': {
      // no two moduli in a group share a factor
      const groups = hard
        ? [
            [7n, 11n, 13n],
            [5n, 9n, 11n],
            [8n, 9n, 11n],
            [11n, 13n, 17n],
            [7n, 9n, 13n],
            [9n, 11n, 14n],
          ]
        : [
            [7n, 11n],
            [9n, 11n],
            [8n, 15n],
            [9n, 13n],
            [11n, 13n],
            [7n, 15n],
          ];
      const moduli = lecture ? groups[0] : groups[draw(groups.length)];
      const M = moduli.reduce((product, m) => product * m, 1n);
      const A = lecture ? 52n : BigInt(draw(Number(M)));
      const residues = crtSplit(A, moduli);
      const run = crtSolve(moduli, residues);
      const conditions = moduli.map((m, i) => `A ≡ ${residues[i]} (mod ${m})`);
      return {
        id,
        kind,
        title: 'Chinese Remainder Theorem',
        prompt: `Find A in 0 … ${M - 1n} with ${conditions.slice(0, -1).join(', ')} and ${conditions.at(-1)}.`,
        answer: run.A,
        hint: 'M is the product of the moduli, Mᵢ = M/mᵢ, cᵢ = Mᵢ(Mᵢ⁻¹ mod mᵢ), A = Σ aᵢcᵢ mod M.',
        solution: { type: 'crt', run },
      };
    }
  }
}

export function practiceSet(seed: number, level: Level): PracticeQuestion[] {
  return PRACTICE_KINDS.map((kind) => practiceQuestion(kind, seed, level));
}
