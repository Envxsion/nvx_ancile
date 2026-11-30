/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone matching as it was before the 25 Nov speed-up
 *  Ref      |  K2a · keystone/match.ts at 81d55988
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The reference for keystoneMatchEquivalence.test.ts: the
 *           |  slow matcher, kept word for word, so that a random
 *           |  sweep can prove the fast one finds the same things with
 *           |  the same scores.
 *  How      |  A copy of the old match.ts, nothing changed but this
 *           |  header and the path of its one import. It folds,
 *           |  splits and edit-distances on every call.
 *  Note     |  Test support only. Never imported by the app.
 * ------------------------------------------------------------------
 */

import { expand } from '../../src/keystone/nicknames';

export interface Haystack {
  title: string;
  /** Other words the result answers to (its kind, tags, a note), weighed less than the title. */
  words?: string | undefined;
}

export type MatchKind = 'exact' | 'prefix' | 'acronym' | 'phrase' | 'words' | 'nickname' | 'typo' | 'keyword';

export interface Match {
  score: number;
  kind: MatchKind;
}

export const NO_MATCH: Match = { score: 0, kind: 'words' };

/** Words that carry no meaning in a search ("the threads about drift"). */
const STOP = new Set([
  'a',
  'an',
  'and',
  'the',
  'of',
  'to',
  'for',
  'in',
  'on',
  'my',
  'me',
  'is',
  'it',
  'with',
]);

/** Lower case, accents off, everything that is not a letter or digit to one space. */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export const words = (s: string): string[] => (s ? s.split(' ') : []);

/** Optimal string alignment distance, giving up past `max` (a swap of two letters is one). */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  if (a === b) return 0;
  const n = a.length;
  const m = b.length;
  let prev2: number[] = [];
  let prev: number[] = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const row: number[] = [i];
    let best = i;
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, (prev2[j - 2] ?? 0) + 1);
      row[j] = v;
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = row;
  }
  return prev[m] ?? max + 1;
}

/** How many letters may be wrong in a word of this length. */
export const typosAllowed = (len: number): number => (len >= 8 ? 2 : len >= 4 ? 1 : 0);

/** How well one typed word matches a list of words: 1 a word, .9 a word's start, .72 inside, .62 a typo. */
function wordScore(q: string, list: readonly string[], joined: string): number {
  let best = 0;
  const allowed = typosAllowed(q.length);
  for (const w of list) {
    if (w === q) return 1;
    if (w.startsWith(q)) best = Math.max(best, 0.9);
    else if (q.length >= 3 && w.includes(q)) best = Math.max(best, 0.72);
    else if (allowed && best < 0.62) {
      // A typo in the whole word, or in the start of a longer one ("setin" for "settings").
      if (distance(q, w, allowed) <= allowed) best = 0.62;
      else if (w.length > q.length && distance(q, w.slice(0, q.length), allowed) <= allowed) best = 0.58;
    }
  }
  if (!best && q.length >= 3 && joined.includes(q)) best = 0.7;
  return best;
}

/** The nickname's phrases found among these words, as a score. */
function nicknameScore(q: string, list: readonly string[], joined: string): number {
  for (const phrase of expand(q)) {
    const parts = phrase.split(' ');
    if (
      parts.length === 1
        ? list.includes(phrase) || list.some((w) => w.startsWith(phrase))
        : joined.includes(phrase)
    )
      return 0.85;
  }
  return 0;
}

/** The initials of the title's words: "New thread" → "nt". */
export const initials = (titleWords: readonly string[]): string => titleWords.map((w) => w[0] ?? '').join('');

/** How well `query` matches `hay`. */
export function match(query: string, hay: Haystack): Match {
  const q = fold(query);
  if (!q) return NO_MATCH;
  const t = fold(hay.title);
  if (!t) return NO_MATCH;
  if (t === q) return { score: 1, kind: 'exact' };
  if (t.startsWith(q)) return { score: 0.92 + 0.04 * (q.length / t.length), kind: 'prefix' };

  const tw = words(t);
  const compact = q.replace(/ /g, '');
  if (!q.includes(' ') && compact.length >= 2 && tw.length >= compact.length) {
    const ini = initials(tw);
    if (ini === compact) return { score: 0.88, kind: 'acronym' };
    if (ini.startsWith(compact) && compact.length >= 2) return { score: 0.82, kind: 'acronym' };
  }
  if (q.length >= 3 && t.includes(q)) return { score: 0.8, kind: 'phrase' };

  // A whole-query nickname ("dark mode").
  const k = hay.words ? fold(hay.words) : '';
  const kw = words(k);
  const whole = nicknameScore(q, tw, t);
  if (whole) return { score: whole, kind: 'nickname' };
  const wholeKw = nicknameScore(q, kw, k);

  const typed = words(q);
  const meaningful = typed.length > 1 ? typed.filter((w) => !STOP.has(w)) : typed;
  const terms = meaningful.length ? meaningful : typed;
  let sum = 0;
  let worst: MatchKind = 'words';
  for (const term of terms) {
    const inTitle = wordScore(term, tw, t);
    const nickTitle = nicknameScore(term, tw, t);
    const inWords = kw.length ? wordScore(term, kw, k) * 0.8 : 0;
    const nickWords = kw.length ? nicknameScore(term, kw, k) * 0.8 : 0;
    const best = Math.max(inTitle, nickTitle, inWords, nickWords);
    if (!best) {
      if (wholeKw) return { score: wholeKw * 0.8, kind: 'nickname' };
      return NO_MATCH;
    }
    if (best === nickTitle || best === nickWords) worst = worst === 'typo' ? worst : 'nickname';
    if (best === inTitle && inTitle <= 0.62 && inTitle > 0.5) worst = 'typo';
    if (best === inWords && worst === 'words') worst = 'keyword';
    sum += best;
  }
  const avg = sum / terms.length;
  // Words typed in the title's own order read as meant.
  let order = 0;
  if (terms.length > 1) {
    let at = -1;
    order = 0.04;
    for (const term of terms) {
      const i = t.indexOf(term, at + 1);
      if (i < 0) {
        order = 0;
        break;
      }
      at = i;
    }
  }
  return { score: Math.min(0.86, 0.3 + 0.52 * avg + order), kind: worst };
}

/** Just the score. */
export const scoreOf = (query: string, hay: Haystack): number => match(query, hay).score;
