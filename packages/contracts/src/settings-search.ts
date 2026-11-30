/**
 * ------------------------------------------------------------------
 *  Title    |  Settings search
 *  Ref      |  ST1 §5.6 (spec ST1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Find a setting from what a person types or says:
 *           |  its name, a synonym, or a plain request such as "text
 *           |  too small at night". Offline, on this computer.
 *  How      |  Words are lowercased, cut to a stem and matched against
 *           |  each row's label, search phrases, one line, section and
 *           |  group, each with its own weight. A whole phrase found
 *           |  in the request scores most. A word one letter off still
 *           |  counts. With no match, `closest` lists the three rows
 *           |  whose letters are nearest, so the page never ends in
 *           |  nothing. A question ("does Kimi train on my chats?") is
 *           |  flagged so the screen can offer to ask Keystone; search
 *           |  itself never changes a setting.
 *  Note     |  TODO(phase-6): the fastembed model that Knowledge runs
 *           |  locally can rank by meaning once ST1c lands; the keyword
 *           |  search stays as its fallback.
 * ------------------------------------------------------------------
 */
import { groupById, REGISTRY, type SettingEntry, type SettingGroupId } from './settings-registry';

export interface SettingHit {
  entry: SettingEntry;
  score: number;
}

export interface SettingSearchResult {
  /** Rows that match, best first. */
  hits: SettingHit[];
  /** When nothing matches: the nearest rows by spelling. */
  closest: SettingHit[];
  /** The request reads as a question, so Keystone can be offered. */
  question: boolean;
}

const STOP = new Set(
  (
    'a an the is are am was be been to of in on at for from with and or but not no my me i we you it its ' +
    'this that these those there here too very so just can could would should will do does did how why what ' +
    'when where which who whom please want need like get got make set let some any about into out up down ' +
    'again really also more less than then them they their our your'
  ).split(' '),
);

/** Words that mean the same thing in a request. The first word of each set is the one stored. */
const SAME: string[][] = [
  ['small', 'tiny', 'little', 'smaller', 'minuscule'],
  ['large', 'big', 'bigger', 'larger', 'huge', 'magnify', 'enlarge', 'increase'],
  ['dark', 'darker', 'night', 'dim', 'black'],
  ['light', 'bright', 'brighter', 'day', 'white'],
  ['colour', 'color', 'hue'],
  ['animation', 'motion', 'moving', 'move', 'moves', 'moved', 'movement', 'animate', 'animated'],
  ['notification', 'notify', 'alert', 'popup', 'pop', 'toast', 'interrupt', 'interrupting'],
  ['silence', 'mute', 'quiet', 'disturb'],
  ['shortcut', 'hotkey', 'keybinding', 'binding', 'keymap'],
  ['font', 'typeface', 'typography'],
  ['show', 'display', 'reveal', 'visible'],
  ['hide', 'remove', 'invisible', 'disappear'],
  ['slow', 'laggy', 'lag', 'sluggish', 'stutter', 'choppy', 'jank', 'freezing'],
  ['zoom', 'scale', 'magnification'],
  ['sound', 'audio', 'chime', 'beep', 'noise'],
  ['copy', 'clipboard'],
  ['read', 'reading', 'readable', 'readability', 'legible'],
  ['contrast', 'faint', 'washed', 'pale'],
];
const CANON = new Map<string, string>();
for (const set of SAME) for (const w of set) CANON.set(w, set[0] as string);

function stem(w: string): string {
  let s = w;
  if (s.length > 4 && s.endsWith('ies')) s = `${s.slice(0, -3)}y`;
  else if (s.length > 4 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 3 && s.endsWith('ed')) s = s.slice(0, -2);
  else if (s.length > 4 && s.endsWith('es')) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  if (s.length > 5 && s.endsWith('er')) s = s.slice(0, -2);
  if (s.length > 3 && s.endsWith('e')) s = s.slice(0, -1);
  return s;
}

const canon = (w: string): string => {
  const c = CANON.get(w);
  return c ? stem(c) : stem(w);
};

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const tokens = (text: string): string[] =>
  words(text)
    .filter((w) => !STOP.has(w))
    .map(canon);

function oneOff(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      if (++edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else {
        i++;
        j++;
      }
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

interface Indexed {
  entry: SettingEntry;
  label: Set<string>;
  phrases: Set<string>[];
  phraseWords: Set<string>;
  line: Set<string>;
  place: Set<string>;
  letters: string;
}

let index: Indexed[] | null = null;

function build(): Indexed[] {
  return REGISTRY.map((entry) => {
    const phrases = entry.phrases.map((p) => new Set(tokens(p)));
    return {
      entry,
      label: new Set(tokens(entry.label)),
      phrases,
      phraseWords: new Set(phrases.flatMap((p) => [...p])),
      line: new Set(tokens(`${entry.line} ${entry.help ?? ''}`)),
      place: new Set(tokens(`${entry.section} ${groupById(entry.group)?.label ?? ''}`)),
      letters: `${entry.label} ${entry.phrases.join(' ')}`.toLowerCase().replace(/[^a-z0-9]+/g, ' '),
    };
  });
}

const W = { label: 3, phrase: 2.4, line: 1, place: 0.8 } as const;

function has(set: Set<string>, t: string): boolean {
  if (set.has(t)) return true;
  if (t.length < 5) return false;
  for (const w of set) if (oneOff(w, t)) return true;
  return false;
}

function score(ix: Indexed, q: string[]): number {
  let sum = 0;
  let any = 0;
  for (const t of q) {
    const w = has(ix.label, t)
      ? W.label
      : has(ix.phraseWords, t)
        ? W.phrase
        : has(ix.line, t)
          ? W.line
          : has(ix.place, t)
            ? W.place
            : 0;
    if (w > 0) any++;
    sum += w;
  }
  if (any === 0) return 0;
  // A phrase the request holds whole is the strongest sign: "text too small" in "my text is too small at night".
  let best = 0;
  let whole = false;
  const qs = new Set(q);
  for (const p of ix.phrases) {
    if (p.size === 0) continue;
    let inside = 0;
    for (const t of p) if (qs.has(t) || [...qs].some((x) => oneOff(x, t))) inside++;
    if (inside === p.size) {
      whole = true;
      best = Math.max(best, 2.2 + p.size * 1.1);
    } else if (p.size > 1 && inside / p.size >= 0.5) best = Math.max(best, (inside / p.size) * p.size * 0.6);
  }
  // A request of several words must be mostly understood, or one stray word ("mode") would match anything.
  if (!whole && any < Math.ceil(q.length * 0.6)) return 0;
  // A request that is a row's whole name is exact.
  const exact = q.length > 0 && q.length === ix.label.size && q.every((t) => ix.label.has(t)) ? 4 : 0;
  // Words nothing matched make a row less likely; a request that is all matches is likely.
  const coverage = any / q.length;
  return (sum / q.length) * (0.5 + coverage * 0.5) + best + exact;
}

function trigrams(s: string): Set<string> {
  const t = ` ${s} `;
  const out = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}

const QUESTION_START = /^(why|how|what|when|where|who|which|does|do|is|are|can|will|should|could)\b/i;

/** Whether a request reads as a question, not as the name of a setting. */
export function looksLikeQuestion(query: string): boolean {
  const q = query.trim();
  return q.endsWith('?') || (QUESTION_START.test(q) && words(q).length >= 4);
}

const THRESHOLD = 1.1;

export function searchSettings(
  query: string,
  opts: { limit?: number; groups?: readonly SettingGroupId[] } = {},
): SettingSearchResult {
  const q = [...new Set(tokens(query))];
  const question = looksLikeQuestion(query);
  if (q.length === 0) return { hits: [], closest: [], question };
  index ??= build();
  const pool = opts.groups ? index.filter((ix) => opts.groups?.includes(ix.entry.group)) : index;
  const scored = pool
    .map((ix) => ({ entry: ix.entry, score: score(ix, q) }))
    .filter((h) => h.score >= THRESHOLD)
    .sort((a, b) => b.score - a.score || a.entry.label.localeCompare(b.entry.label));
  const limit = opts.limit ?? 40;
  if (scored.length) {
    // A far-weaker tail is noise beside a strong match: keep what is within reach of the best.
    const top = scored[0]?.score ?? 0;
    const hits = scored.filter((h) => h.score >= Math.max(THRESHOLD, top * 0.28)).slice(0, limit);
    return { hits, closest: [], question };
  }
  const grams = trigrams(
    query
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim(),
  );
  const closest = pool
    .map((ix) => {
      const g = trigrams(ix.letters);
      let shared = 0;
      for (const x of grams) if (g.has(x)) shared++;
      return { entry: ix.entry, score: shared / Math.max(1, grams.size) };
    })
    .filter((h) => h.score > 0.08)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  return { hits: [], closest, question };
}
