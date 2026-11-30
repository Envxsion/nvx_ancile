/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone matching
 *  Ref      |  K2a §1 · research/quick-search.md (ranking)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Decide whether a result matches what was typed, and how
 *           |  well: forgiving typos ("setings"), initials ("nt" for New
 *           |  thread) and nicknames ("cc" for Claude Code).
 *  How      |  Pure. Both sides are folded (lower case, accents off,
 *           |  punctuation to spaces). Then, best first: the whole
 *           |  title, the title's start, initials, the phrase inside
 *           |  the title, and word by word (a word, a word's start, a
 *           |  word inside, one or two letters wrong, or a nickname).
 *           |  Every word typed must match something, so a long query
 *           |  narrows. Words from the result's `words` count for less
 *           |  than its title. Scores run from 0 (no match) to 1.
 *  Note     |  Typos are allowed from four letters (one) and eight
 *           |  (two); shorter words must be right, or "at" would match
 *           |  everything. Fast enough for a few thousand results a
 *           |  key (pnpm perf:keystone holds it under 16 ms): each
 *           |  result's folded text and word lists are prepared once
 *           |  and kept (by their text, so a result built again on the
 *           |  next render is still found), the query is prepared once
 *           |  per key, and the edit distance runs only for a word that
 *           |  no cheaper test decides, behind a letter filter, in a
 *           |  band as wide as the typos allowed. What it finds is
 *           |  pinned by test/keystoneRankPinned.test.ts.
 * ------------------------------------------------------------------
 */

import { expand } from './nicknames';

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

/* ---- folding ----------------------------------------------------------------------------- */

/** Folded text is kept by its source text; a bar that is open for a day never grows past this. */
const FOLD_KEEP = 24_000;
const foldCache = new Map<string, string>();
/** Already folded: lower-case letters and digits with single spaces between. */
const PLAIN = /^[a-z0-9]+(?: [a-z0-9]+)*$/;
const ASCII = /^[ -~]*$/;

/** Lower case, accents off, everything that is not a letter or digit to one space. */
export function fold(s: string): string {
  const hit = foldCache.get(s);
  if (hit !== undefined) return hit;
  let out: string;
  if (PLAIN.test(s)) out = s;
  // Plain ASCII has no accents to take off, and its only letters and digits are a-z and 0-9.
  else if (ASCII.test(s))
    out = s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  else
    out = s
      .normalize('NFD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  if (s.length <= 400) {
    if (foldCache.size >= FOLD_KEEP) foldCache.clear();
    foldCache.set(s, out);
  }
  return out;
}

export const words = (s: string): string[] => (s ? s.split(' ') : []);

/* ---- edit distance, kept cheap ---------------------------------------------------------------- */

const BAND_W = 64;
const ROW_A = new Int32Array(BAND_W + 1);
const ROW_B = new Int32Array(BAND_W + 1);
const ROW_C = new Int32Array(BAND_W + 1);

/**
 * Optimal string alignment distance between `a` and the first `m` letters of `b` (a swap of two letters is
 * one), giving up past `max`: the answer is `max + 1` when it is more. Reuses three rows; gives up as soon
 * as a whole row is over `max`.
 */
function osa(a: string, b: string, m: number, max: number): number {
  const n = a.length;
  if (Math.abs(n - m) > max) return max + 1;
  if (n > BAND_W || m > BAND_W) return osaWide(a, b.slice(0, m), max);
  let prev2 = ROW_A;
  let prev = ROW_B;
  let cur = ROW_C;
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    let best = i;
    const ai = a.charCodeAt(i - 1);
    const ap = i > 1 ? a.charCodeAt(i - 2) : -1;
    for (let j = 1; j <= m; j++) {
      const bj = b.charCodeAt(j - 1);
      let v = (prev[j - 1] as number) + (ai === bj ? 0 : 1);
      const del = (prev[j] as number) + 1;
      if (del < v) v = del;
      const ins = (cur[j - 1] as number) + 1;
      if (ins < v) v = ins;
      if (j > 1 && ap === bj && ai === b.charCodeAt(j - 2)) {
        const swap = (prev2[j - 2] as number) + 1;
        if (swap < v) v = swap;
      }
      cur[j] = v;
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    const spent = prev2;
    prev2 = prev;
    prev = cur;
    cur = spent;
  }
  return Math.min(prev[m] as number, max + 1);
}

/** The same for a word too long for the shared rows (a pasted string): rows made as needed. */
function osaWide(a: string, b: string, max: number): number {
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
  return Math.min(prev[m] ?? max + 1, max + 1);
}

/** Optimal string alignment distance, giving up past `max` (a swap of two letters is one). */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  if (a === b) return 0;
  return osa(a, b, b.length, max);
}

/** Which letters a word holds, one bit each (folded onto 32 bits). */
function maskOf(w: string, to = w.length): number {
  let m = 0;
  for (let i = 0; i < to; i++) m |= 1 << ((w.charCodeAt(i) - 97) & 31);
  return m;
}

function popcount(x: number): number {
  let v = x - ((x >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/**
 * Each edit changes the letters a word holds by at most two (one taken out, one put in), so two words that
 * differ in more than 2 x max letters are further apart than `max`. A test that costs a few operations, to
 * keep the distance for the few words it cannot rule out.
 */
const farApart = (a: number, b: number, max: number): boolean => popcount(a ^ b) > 2 * max;

/** How many letters may be wrong in a word of this length. */
export const typosAllowed = (len: number): number => (len >= 8 ? 2 : len >= 4 ? 1 : 0);

/* ---- what is prepared once ---------------------------------------------------------------------- */

/** A result's text, folded and split once. `tw`, `kw` and their letter masks are made when first needed. */
interface Prep {
  /** The words it answers to, as given (a result is kept by its title, then by these). */
  extra: string;
  /** Folded title and words. */
  t: string;
  k: string;
  tw?: string[];
  tm?: number[];
  ini?: string;
  kw?: string[];
  km?: number[];
  /** Another result with the same title and other words. */
  next?: Prep;
}

const PREP_KEEP = 40_000;
const preps = new Map<string, Prep>();

function prepOf(title: string, extra: string): Prep {
  const head = preps.get(title);
  for (let p = head; p; p = p.next) if (p.extra === extra) return p;
  const made: Prep = { extra, t: fold(title), k: extra ? fold(extra) : '' };
  if (head) {
    made.next = head.next;
    head.next = made;
  } else {
    if (preps.size >= PREP_KEEP) preps.clear();
    preps.set(title, made);
  }
  return made;
}

const titleWords = (p: Prep): string[] => (p.tw ??= words(p.t));
const titleMasks = (p: Prep): number[] => (p.tm ??= titleWords(p).map((w) => maskOf(w)));
const extraWords = (p: Prep): string[] => (p.kw ??= words(p.k));
const extraMasks = (p: Prep): number[] => (p.km ??= extraWords(p).map((w) => maskOf(w)));

/** A nickname's phrase, ready to look for. */
interface Nick {
  phrase: string;
  /** One word: found as a word or the start of one. More: found inside the text. */
  single: boolean;
}
const nicksOf = (q: string): Nick[] => expand(q).map((phrase) => ({ phrase, single: !phrase.includes(' ') }));

interface Term {
  s: string;
  allowed: number;
  mask: number;
  nicks: Nick[];
}

/** What is typed, folded and split once for all the results a key is tried on. */
interface Typed {
  q: string;
  /** The typed letters with the spaces taken out, for initials. */
  compact: string;
  spaced: boolean;
  terms: Term[];
  whole: Nick[];
}

const typedCache = new Map<string, Typed | null>();
let lastQuery = '';
let lastTyped: Typed | null = null;

function typedOf(query: string): Typed | null {
  if (query === lastQuery) return lastTyped;
  let t = typedCache.get(query);
  if (t === undefined) {
    const q = fold(query);
    if (!q) t = null;
    else {
      const typed = words(q);
      const meaningful = typed.length > 1 ? typed.filter((w) => !STOP.has(w)) : typed;
      const terms = (meaningful.length ? meaningful : typed).map((s) => ({
        s,
        allowed: typosAllowed(s.length),
        mask: maskOf(s),
        nicks: nicksOf(s),
      }));
      t = { q, compact: q.replace(/ /g, ''), spaced: q.includes(' '), terms, whole: nicksOf(q) };
    }
    if (typedCache.size >= 64) typedCache.clear();
    typedCache.set(query, t);
  }
  lastQuery = query;
  lastTyped = t;
  return t;
}

/* ---- scoring ------------------------------------------------------------------------------------ */

/** How well one typed word matches a list of words: 1 a word, .9 a word's start, .72 inside, .62 a typo. */
function wordScore(term: Term, list: readonly string[], p: Prep, ofTitle: boolean, joined: string): number {
  const q = term.s;
  const qLen = q.length;
  let best = 0;
  // The cheap tests, on every word: a word, a word's start, a word inside.
  for (const w of list) {
    if (w === q) return 1;
    if (w.startsWith(q)) best = 0.9;
    else if (qLen >= 3 && best < 0.72 && w.includes(q)) best = 0.72;
  }
  // A typo is worth less than any of those, so it is looked for only when nothing better was found.
  if (best < 0.72 && term.allowed) {
    const allowed = term.allowed;
    const m = ofTitle ? titleMasks(p) : extraMasks(p);
    for (let i = 0; i < list.length; i++) {
      const w = list[i] as string;
      // A typo in the whole word...
      if (
        Math.abs(w.length - qLen) <= allowed &&
        !farApart(term.mask, m[i] as number, allowed) &&
        osa(q, w, w.length, allowed) <= allowed
      )
        return 0.62;
      // ...or in the start of a longer one ("setin" for "settings").
      if (
        best < 0.58 &&
        w.length > qLen &&
        !farApart(term.mask, maskOf(w, qLen), allowed) &&
        osa(q, w, qLen, allowed) <= allowed
      )
        best = 0.58;
    }
  }
  if (!best && qLen >= 3 && joined.includes(q)) best = 0.7;
  return best;
}

/** The nickname's phrases found among these words, as a score. */
function nicknameScore(nicks: readonly Nick[], list: readonly string[], joined: string): number {
  for (const n of nicks) {
    if (
      n.single
        ? list.includes(n.phrase) || list.some((w) => w.startsWith(n.phrase))
        : joined.includes(n.phrase)
    )
      return 0.85;
  }
  return 0;
}

/** The initials of the title's words: "New thread" → "nt". */
export const initials = (titleWords: readonly string[]): string => titleWords.map((w) => w[0] ?? '').join('');

/** How well `query` matches `hay`. */
export function match(query: string, hay: Haystack): Match {
  const typed = typedOf(query);
  if (!typed) return NO_MATCH;
  const p = prepOf(hay.title, hay.words ?? '');
  const t = p.t;
  if (!t) return NO_MATCH;
  const q = typed.q;
  if (t === q) return { score: 1, kind: 'exact' };
  if (t.startsWith(q)) return { score: 0.92 + 0.04 * (q.length / t.length), kind: 'prefix' };

  const tw = titleWords(p);
  const compact = typed.compact;
  if (!typed.spaced && compact.length >= 2 && tw.length >= compact.length) {
    p.ini ??= initials(tw);
    const ini = p.ini;
    if (ini === compact) return { score: 0.88, kind: 'acronym' };
    if (ini.startsWith(compact)) return { score: 0.82, kind: 'acronym' };
  }
  if (q.length >= 3 && t.includes(q)) return { score: 0.8, kind: 'phrase' };

  // A whole-query nickname ("dark mode").
  const k = p.k;
  const kw = extraWords(p);
  const whole = typed.whole.length ? nicknameScore(typed.whole, tw, t) : 0;
  if (whole) return { score: whole, kind: 'nickname' };

  const terms = typed.terms;
  let sum = 0;
  let worst: MatchKind = 'words';
  for (const term of terms) {
    const inTitle = wordScore(term, tw, p, true, t);
    // A word or the start of one in the title beats every other way of matching it.
    if (inTitle >= 0.9) {
      sum += inTitle;
      continue;
    }
    const nickTitle = term.nicks.length ? nicknameScore(term.nicks, tw, t) : 0;
    const inWords = kw.length ? wordScore(term, kw, p, false, k) * 0.8 : 0;
    const nickWords = kw.length && term.nicks.length ? nicknameScore(term.nicks, kw, k) * 0.8 : 0;
    const best = Math.max(inTitle, nickTitle, inWords, nickWords);
    if (!best) {
      const wholeKw = typed.whole.length && kw.length ? nicknameScore(typed.whole, kw, k) : 0;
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
      const i = t.indexOf(term.s, at + 1);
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
