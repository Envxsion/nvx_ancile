/**
 * ------------------------------------------------------------------
 *  Title    |  Trigger words
 *  Ref      |  K2a · K2a §2 · research/quick-search.md part 3 (aliases)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A word of your own on any result or command: type it in
 *           |  Keystone and that result is the first row, ready for
 *           |  Enter ("tt" for "Tide tables", "gg" for nvx-gauges).
 *  How      |  Kept in the workspace preference `keyboard.triggers`
 *           |  (word → the result's key, "thread:thr_1"), so it is in
 *           |  the settings registry, synced and exported with the
 *           |  rest of your settings. Words are folded (lower case,
 *           |  accents off), one or two words, up to 24 characters,
 *           |  and may not start with a prefix character.
 *  Note     |  A word that points at something since deleted simply
 *           |  finds nothing; Settings lists it so it can be removed.
 * ------------------------------------------------------------------
 */

import { fold } from './match';

export const TRIGGERS_MAX = 200;
export const TRIGGER_MAX_LEN = 24;
const PREFIX_CHARS = '>@#/?!$~,';

export type Triggers = Readonly<Record<string, string>>;

/** The word as it is stored and matched. */
export const triggerWord = (raw: string): string => fold(raw);

/** Why this word cannot be used, or null when it can. */
export function triggerProblem(raw: string, triggers: Triggers, forKey: string): string | null {
  const t = raw.trim();
  if (!t) return 'Type a word first.';
  if (PREFIX_CHARS.includes(t[0] ?? ''))
    return `A trigger word cannot start with ${t[0]}: that narrows the search.`;
  const w = triggerWord(t);
  if (!w) return 'Use letters or digits.';
  if (w.length > TRIGGER_MAX_LEN) return `Keep it to ${TRIGGER_MAX_LEN} characters or fewer.`;
  if (w.split(' ').length > 2) return 'Use one or two words.';
  const taken = triggers[w];
  if (taken && taken !== forKey) return `“${w}” already opens something else. Remove it in Settings first.`;
  if (!taken && Object.keys(triggers).length >= TRIGGERS_MAX)
    return `You have ${TRIGGERS_MAX} trigger words. Remove one in Settings first.`;
  return null;
}

/** The triggers with this word added (or moved to this key). */
export function withTrigger(triggers: Triggers, raw: string, key: string): Record<string, string> {
  return { ...triggers, [triggerWord(raw)]: key };
}

export function withoutTrigger(triggers: Triggers, word: string): Record<string, string> {
  const next = { ...triggers };
  delete next[word];
  return next;
}

/** The key a typed query opens, when it is a trigger word. */
export function triggerFor(triggers: Triggers, query: string): string | null {
  const w = triggerWord(query);
  return w ? (triggers[w] ?? null) : null;
}

/** The words that open this key. */
export const wordsFor = (triggers: Triggers, key: string): string[] =>
  Object.entries(triggers)
    .filter(([, k]) => k === key)
    .map(([w]) => w);
