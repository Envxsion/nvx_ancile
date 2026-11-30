/**
 * ------------------------------------------------------------------
 *  Title    |  Flow nodes for notes
 *  Ref      |  NK2b · DESIGN.md §16 · spec NK2b
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Three nodes that read and suggest in the notes of a
 *           |  notebook from inside a flow: read a note, query the
 *           |  notes, and suggest a change to a note.
 *  How      |  Each node calls a note verb (note_read, note_search,
 *           |  note_propose), so permissions/decide sees its real
 *           |  arguments at run time, exactly as when an agent calls
 *           |  it, and a note in a private notebook is out of reach
 *           |  from a flow in another. A suggestion is only ever a
 *           |  suggestion: you accept it in the note, from your own
 *           |  window; no node writes a note.
 *  Note     |  The "when a note in this notebook changes" trigger is
 *           |  an automation event (`note_changed`, ops.ts): it
 *           |  starts a flow's automation after a quiet minute, with
 *           |  the same daily cap as every event trigger. Pure data:
 *           |  no imports from flows.ts, so flows.ts can import this.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

export const NOTE_NODE_KINDS = ['note_read', 'note_query', 'note_suggest'] as const;
export type NoteNodeKind = (typeof NOTE_NODE_KINDS)[number];

/** Read one note: the note's id or its title (the text reaching the node by default). */
export const NoteReadParams = z.object({
  note: z.string().max(300).default('{{input}}'),
});

/** Search the notes by their words: the query (the text reaching the node by default), in one notebook or the flow's own. */
export const NoteQueryParams = z.object({
  query: z.string().max(2000).default('{{input}}'),
  /** A notebook id; empty means the notebook the flow runs in. */
  notebook_id: z.string().max(100).default(''),
  limit: z.number().int().min(1).max(20).default(5),
});

/** Suggest a change to a note. `find` empty adds at the end. Never a write: it waits beside the note for your yes. */
export const NoteSuggestParams = z.object({
  note: z.string().max(300).default(''),
  find: z.string().max(10_000).default(''),
  replace: z.string().max(50_000).default('{{input}}'),
  reason: z.string().max(300).default(''),
});

/** The three node schemas, over flows.ts's own base fields, so flows.ts adds them with one line. */
export const noteNodeSchemas = <B extends z.ZodRawShape>(base: B) =>
  [
    z.object({ ...base, kind: z.literal('note_read'), params: NoteReadParams }),
    z.object({ ...base, kind: z.literal('note_query'), params: NoteQueryParams }),
    z.object({ ...base, kind: z.literal('note_suggest'), params: NoteSuggestParams }),
  ] as const;

/** How each note node meets the permission gate: the verb it calls. Nothing here leaves the computer. */
export const NOTE_NODE_GATE: Record<NoteNodeKind, { tool: string; leaves: false }> = {
  note_read: { tool: 'note_read', leaves: false },
  note_query: { tool: 'note_search', leaves: false },
  note_suggest: { tool: 'note_propose', leaves: false },
};

/** Time limits, in seconds: a read is quick; a suggestion may wait for your yes at the gate. */
export const NOTE_NODE_TIMEOUTS: Record<NoteNodeKind, { default: number; cap: number }> = {
  note_read: { default: 30, cap: 120 },
  note_query: { default: 30, cap: 120 },
  note_suggest: { default: 60, cap: 300 },
};

export const isNoteNodeKind = (kind: string): kind is NoteNodeKind =>
  (NOTE_NODE_KINDS as readonly string[]).includes(kind);
