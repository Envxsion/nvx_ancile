/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: what you reach for, learned on this computer
 *  Ref      |  K2a · K2a §1 (Top matches) · research/quick-search.md part 1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Top matches put first what you open often, opened lately
 *           |  and opened from the notebook you are in.
 *  How      |  Counts only: a result's key ("thread:thr_1",
 *           |  "command:new") → how many times, the last time, and how
 *           |  many times from each notebook. Never what was typed,
 *           |  never a title. Kept in this browser (localStorage), the
 *           |  300 strongest. `boostOf` turns them into a lift: more
 *           |  uses help with diminishing returns, and a week of
 *           |  silence halves it.
 *  Note     |  Nothing here leaves the window. `TODO(phase-5): IL1` may
 *           |  read the same counts.
 * ------------------------------------------------------------------
 */

export const LEARN_KEY = 'nvx.ancile.keystone.counts';
export const LEARN_MAX = 300;
const HALF_LIFE_DAYS = 7;

export interface Count {
  n: number;
  last: number;
  /** Uses from inside a notebook, by its id. */
  nb?: Record<string, number>;
}

export type Counts = Record<string, Count>;

export function readCounts(): Counts {
  try {
    const raw = JSON.parse(localStorage.getItem(LEARN_KEY) ?? '{}') as unknown;
    return raw && typeof raw === 'object' ? (raw as Counts) : {};
  } catch {
    return {};
  }
}

function write(all: Counts): void {
  try {
    localStorage.setItem(LEARN_KEY, JSON.stringify(all));
  } catch {
    /* storage blocked or full: ranking simply does not learn */
  }
}

/** The lift a count gives, from 0. */
export function boostOf(c: Count | undefined, notebookId: string | null, now = Date.now()): number {
  if (!c) return 0;
  const days = Math.max(0, (now - c.last) / 86_400_000);
  const fade = 0.5 ** (days / HALF_LIFE_DAYS);
  const use = Math.log2(1 + c.n) * 0.08 * fade;
  const here = notebookId && c.nb?.[notebookId] ? Math.log2(1 + c.nb[notebookId]) * 0.05 : 0;
  return Math.min(0.35, use + here);
}

const strength = (c: Count, now: number) => boostOf(c, null, now);

/** One use of a result. `notebookId`: the notebook in view when it was chosen. */
export function learn(key: string, notebookId: string | null, now = Date.now()): void {
  const all = readCounts();
  const prev = all[key];
  const nb = { ...(prev?.nb ?? {}) };
  if (notebookId) nb[notebookId] = (nb[notebookId] ?? 0) + 1;
  all[key] = { n: (prev?.n ?? 0) + 1, last: now, ...(Object.keys(nb).length ? { nb } : {}) };
  const kept = Object.entries(all)
    .sort((a, b) => strength(b[1], now) - strength(a[1], now))
    .slice(0, LEARN_MAX);
  write(Object.fromEntries(kept));
}

/** Forget everything learned (Settings, "Forget what Keystone learned"). */
export function forgetCounts(): void {
  try {
    localStorage.removeItem(LEARN_KEY);
  } catch {
    /* nothing to do */
  }
}
