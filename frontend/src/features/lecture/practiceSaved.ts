// the practice page remembers the chosen numbers and which answers were right,
// per profile, until local data is cleared
import { dataKeyAtRevision, localClearRevision, localDataKey } from '../../auth/localDataKey';

export const savedPracticeKey = 'rsa-lab.lecture-practice.v1';
const LEVELS = ['lecture', 'random', 'hard'] as const;
export type SavedLevel = (typeof LEVELS)[number];
export type SavedPractice = {
  level: SavedLevel;
  seed: number;
  results: Record<string, boolean>;
  current: number;
};

const keyFor = (accountId: string | null) =>
  dataKeyAtRevision(localDataKey(savedPracticeKey, accountId), localClearRevision(accountId));

export function readPractice(accountId: string | null): SavedPractice | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(keyFor(accountId)) ?? 'null');
    if (!value || typeof value !== 'object') return null;
    const { level, seed, results, current } = value as Record<string, unknown>;
    if (!LEVELS.includes(level as SavedLevel)) return null;
    if (!Number.isInteger(seed) || (seed as number) < 0 || (seed as number) > 4294967295)
      return null;
    if (!Number.isInteger(current) || (current as number) < 0 || (current as number) > 50)
      return null;
    if (!results || typeof results !== 'object' || Array.isArray(results)) return null;
    const entries = Object.entries(results);
    if (entries.length > 50 || entries.some(([, right]) => typeof right !== 'boolean')) return null;
    return {
      level: level as SavedLevel,
      seed: seed as number,
      results: Object.fromEntries(entries) as Record<string, boolean>,
      current: current as number,
    };
  } catch {
    return null;
  }
}

export function writePractice(accountId: string | null, value: SavedPractice) {
  try {
    localStorage.setItem(keyFor(accountId), JSON.stringify(value));
  } catch {
    // storage is full or blocked: the page still works, it just forgets on reload
  }
}
