/**
 * ------------------------------------------------------------------
 *  Title    |  Turning an edit into suggestions, and fitting one to a note
 *  Ref      |  NK2a · DESIGN.md Notes (reviewing an agent's changes)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An agent's change to a note arrives as suggestions you
 *           |  accept part by part. Two pure jobs: cut a whole-text
 *           |  change into parts (each part names words that appear
 *           |  exactly once, plus the lines around them when needed),
 *           |  and say how a pending suggestion fits the note as it is
 *           |  now.
 *  How      |  partsOf() diffs by lines (the same diff the Cockpit's
 *           |  merge uses), then widens each part by neighbouring lines
 *           |  until its words are unique in the text it was made
 *           |  from, so the part can be found again. fitOf() tries the
 *           |  words as they are (clean); if they moved or changed it
 *           |  merges three ways, from the version the suggestion was
 *           |  made against (merged); if both changed the same lines
 *           |  it hands back the three texts for a side-by-side choice
 *           |  (conflict); with no version to merge from it can only
 *           |  say stale.
 *  Note     |  No model and no I/O here. The merged text is built by
 *           |  code from the lines, never by a model.
 * ------------------------------------------------------------------
 */

import {
  conflictsOf,
  mergeLines,
  type NoteSuggestion,
  type NoteSuggestionFit,
  regionsOf,
  resolveHunks,
  splitLines,
} from '@nvx/contracts';
import { suggestionStale, textNotFound } from './errors';

/** `content` with `find` (which must appear exactly once) replaced; with no `find`, `replace` added at the end. */
export function applyEdit(content: string, find: string, replace: string, stale = false): string {
  if (find === '') {
    const sep = content === '' || content.endsWith('\n') ? '' : '\n';
    return `${content}${sep}${replace}`;
  }
  const first = content.indexOf(find);
  if (first < 0) throw stale ? suggestionStale() : textNotFound(0);
  // One step on, not a whole `find` on: words that overlap themselves ("aa" in "aaa") are in two places.
  if (content.indexOf(find, first + 1) >= 0) throw stale ? suggestionStale() : textNotFound(2);
  return content.slice(0, first) + replace + content.slice(first + find.length);
}

export interface Part {
  find: string;
  replace: string;
}

/** The most parts a single change is cut into; a bigger change becomes one part over the lines it touches. */
const MAX_PARTS = 40;
/** How many neighbouring lines a part may take to become unique; a note of repeated lines gives up (the proposal then says so). */
const MAX_CONTEXT = 60;

const count = (text: string, find: string): number => {
  if (find === '') return 0;
  let n = 0;
  for (let at = text.indexOf(find); at >= 0; at = text.indexOf(find, at + 1)) n++;
  return n;
};

/** One region of change, widened to words that are unique in `base` and leave the line breaks right. */
function widen(lines: string[], base: string, start: number, end: number, now: string[]): Part {
  let a = start;
  let b = end;
  // A pure insertion or deletion has nothing (or only whole lines) to hold on to: take a neighbouring line.
  if (a === b || now.length === 0) {
    if (a > 0) a--;
    else if (b < lines.length) b++;
  }
  const text = () => lines.slice(a, b).join('\n');
  while (count(base, text()) !== 1 && (a > 0 || b < lines.length) && b - a < MAX_CONTEXT * 2) {
    if (a > 0) a--;
    if (count(base, text()) === 1) break;
    if (b < lines.length) b++;
  }
  const before = lines.slice(a, start);
  const after = lines.slice(end, b);
  return { find: text(), replace: [...before, ...now, ...after].join('\n') };
}

/** The parts that turn `base` into `next`, in order. None when they are the same. */
export function partsOf(base: string, next: string): Part[] {
  if (base === next) return [];
  const lines = splitLines(base);
  const regions = regionsOf(lines, splitLines(next));
  if (!regions.length) return [];
  if (base === '') return [{ find: '', replace: next }];
  const whole = (): Part[] => {
    const first = regions[0]?.start ?? 0;
    const last = regions[regions.length - 1]?.end ?? lines.length;
    const now = splitLines(next);
    const tailNow = lines.length - last;
    return [widen(lines, base, first, last, now.slice(first, Math.max(first, now.length - tailNow)))];
  };
  // A part whose words are not in the note once cannot be found again (a note of repeated lines): the one part that
  // always can is the whole text for the whole text.
  const unique = (ps: Part[]) => ps.every((p) => count(base, p.find) === 1);
  const coarse = (): Part[] => {
    const one = whole();
    return unique(one) ? one : [{ find: base, replace: next }];
  };
  if (regions.length > MAX_PARTS) return coarse();
  const parts = regions.map((r) => widen(lines, base, r.start, r.end, r.lines));
  if (!unique(parts)) return coarse();
  // Parts that reach into each other (a shared neighbouring line) cannot be taken one by one: make them one.
  for (let i = 1; i < regions.length; i++) {
    const prev = regions[i - 1];
    const cur = regions[i];
    if (prev && cur && cur.start - prev.end <= 2) return coarse();
  }
  return parts;
}

/**
 * Does fitting this suggestion need the text it was made against? Not while its words are in the note once: that
 * is `clean`, and finding the older text (a trip into git) is for the ones that moved.
 */
export const needsBase = (s: Pick<NoteSuggestion, 'find' | 'field'>, current: string): boolean =>
  s.field === 'body' && s.find !== '' && count(current, s.find) !== 1;

export interface Fit {
  fit: NoteSuggestionFit;
  at: number | null;
  result: string | null;
  conflict: { base: string; mine: string; theirs: string } | null;
}

/**
 * How a suggestion fits the note as it is now. `base` is the note's text when the suggestion was made, if known.
 * A title suggestion fits only while the title is what it was.
 */
export function fitOf(
  s: Pick<NoteSuggestion, 'find' | 'replace' | 'field'>,
  current: string,
  base: string | null,
): Fit {
  const none = { at: null, result: null, conflict: null };
  if (s.field === 'title') return { fit: current === s.find ? 'clean' : 'stale', ...none };
  if (s.find === '')
    return { fit: 'clean', at: current.length, result: applyEdit(current, '', s.replace), conflict: null };
  const first = current.indexOf(s.find);
  if (first >= 0 && count(current, s.find) === 1)
    return { fit: 'clean', at: first, result: applyEdit(current, s.find, s.replace), conflict: null };
  if (base === null || count(base, s.find) !== 1) return { fit: 'stale', ...none };
  const mine = applyEdit(base, s.find, s.replace);
  const hunks = mergeLines(base, mine, current);
  if (!conflictsOf(hunks).length)
    return { fit: 'merged', at: null, result: resolveHunks(hunks), conflict: null };
  return { fit: 'conflict', at: null, result: null, conflict: { base, mine, theirs: current } };
}
