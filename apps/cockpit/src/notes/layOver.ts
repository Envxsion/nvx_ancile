/**
 * ------------------------------------------------------------------
 *  Title    |  Laying suggestions over a note
 *  Ref      |  NK2a · services/core/src/notes/suggest.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Decide what the editor draws for the suggestions
 *           |  waiting on a note: the ones whose words are still in
 *           |  the note sit inline, as tracked changes; the rest
 *           |  (an addition at the end, a title, one made against an
 *           |  older version) are listed above the text.
 *  How      |  Core already says how each one fits (clean, merged,
 *           |  conflict, stale) and where a clean one starts. This
 *           |  cuts the note into plain runs and changes, leaves out
 *           |  any change that would overlap an earlier one (it is
 *           |  listed instead), and groups the suggestions by the run
 *           |  that made them for "accept everything from this run".
 *           |  A conflict's sides are merged by the same code Core
 *           |  uses (packages/contracts/src/note-merge.ts).
 *  Note     |  Pure: no I/O. A change's words are checked against
 *           |  the text again here, so a note that moved on since
 *           |  the list was read never has the wrong words struck.
 * ------------------------------------------------------------------
 */

import {
  conflictsOf,
  type MergeChoice,
  type MergeHunk,
  mergeLines,
  type NoteActor,
  type NoteSuggestionView,
  resolveHunks,
} from '@nvx/contracts';

export type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'change'; view: NoteSuggestionView; old: string; next: string };

export interface Laid {
  /** The note's text with the clean suggestions marked in place, in order. */
  segments: Segment[];
  /** Additions at the end of the note (an empty `find`). */
  tail: NoteSuggestionView[];
  /** Everything that is not drawn inline: titles, merged, conflicting, stale and overlapped ones. */
  cards: NoteSuggestionView[];
}

const inlineable = (body: string, v: NoteSuggestionView): v is NoteSuggestionView & { at: number } => {
  const s = v.suggestion;
  return (
    s.field === 'body' &&
    v.fit === 'clean' &&
    s.find !== '' &&
    v.at !== null &&
    body.slice(v.at, v.at + s.find.length) === s.find
  );
};

/** Cut `body` into plain runs and the changes suggested for it. */
export function layOver(body: string, views: NoteSuggestionView[]): Laid {
  const cards: NoteSuggestionView[] = [];
  const tail: NoteSuggestionView[] = [];
  const inline: (NoteSuggestionView & { at: number })[] = [];
  for (const v of views) {
    if (v.suggestion.field === 'body' && v.fit === 'clean' && v.suggestion.find === '') tail.push(v);
    else if (inlineable(body, v)) inline.push(v);
    else cards.push(v);
  }
  inline.sort((a, b) => a.at - b.at);
  const segments: Segment[] = [];
  let at = 0;
  for (const v of inline) {
    const end = v.at + v.suggestion.find.length;
    if (v.at < at) {
      // Overlaps the change before it: the two cannot both be drawn in place, so this one is listed.
      cards.push(v);
      continue;
    }
    if (v.at > at) segments.push({ kind: 'text', text: body.slice(at, v.at) });
    segments.push({ kind: 'change', view: v, old: v.suggestion.find, next: v.suggestion.replace });
    at = end;
  }
  if (at < body.length) segments.push({ kind: 'text', text: body.slice(at) });
  return { segments, tail, cards };
}

/** The pending suggestions grouped by the run that made them. A suggestion with no run is in none. */
export function byRun(views: NoteSuggestionView[]): { runId: string; views: NoteSuggestionView[] }[] {
  const map = new Map<string, NoteSuggestionView[]>();
  for (const v of views) {
    const a = v.suggestion.author;
    if (a.kind !== 'agent' || !a.run_id) continue;
    map.set(a.run_id, [...(map.get(a.run_id) ?? []), v]);
  }
  return [...map].map(([runId, list]) => ({ runId, views: list }));
}

/** Who made it, in a few words. */
export function whoIs(a: NoteActor): string {
  if (a.kind === 'person') return 'You';
  if (a.kind === 'agent') return a.name?.replace(/^agent:/, '') || 'An agent';
  return 'NVX Ancile';
}

/** The sides of a conflict as the parts you choose between. */
export function conflictParts(c: { base: string; mine: string; theirs: string }): {
  hunks: MergeHunk[];
  parts: { at: number; mine: string[]; theirs: string[] }[];
} {
  const hunks = mergeLines(c.base, c.mine, c.theirs);
  return { hunks, parts: conflictsOf(hunks) };
}

/** The text with each part resolved as chosen (by hunk position); a part not chosen keeps the note as it is. */
export function putTogether(hunks: MergeHunk[], choices: Record<number, MergeChoice>): string {
  return resolveHunks(hunks, choices, 'theirs');
}

/** How many suggestions wait, in words: "3 changes suggested". */
export function waitingLine(n: number): string {
  return `${n} ${n === 1 ? 'change' : 'changes'} suggested`;
}
