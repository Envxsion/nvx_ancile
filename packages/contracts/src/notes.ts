/**
 * ------------------------------------------------------------------
 *  Title    |  Notes as files: who changed them, what a read returns
 *  Ref      |  NK1a · spec NK1a · DESIGN.md Notes
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A note is a markdown file in git; Postgres is an index
 *           |  of it. These are the shapes around that: the person or
 *           |  agent who made a change (kept in the commit's trailers),
 *           |  a history entry, the briefing every read returns, a
 *           |  comment, a suggestion, a link, a search hit and the
 *           |  state of the move from rows to files.
 *  How      |  `Note` (knowledge.ts) is unchanged, so the notes list
 *           |  and editor keep working. Everything here is new.
 *  Note     |  A link holds a kind and an id only. Its name is read
 *           |  live and only when the reader may see it; recognising a
 *           |  link never grants access to what it points at.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { Note } from './knowledge';
import { NoteContext } from './note-paragraphs';

/** Who made a change: you, an agent (with its run and model), or Core itself (a move, an outside edit). */
export const NoteActor = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('person') }),
  z.object({
    kind: z.literal('agent'),
    /** The persona or tool that acted (`agent:coder`, `mcp:<client>`). */
    name: z.string().max(120).nullable().default(null),
    run_id: z.string().max(120).nullable().default(null),
    model: z.string().max(200).nullable().default(null),
  }),
  z.object({ kind: z.literal('system'), why: z.enum(['migration', 'outside', 'restore']) }),
]);
export type NoteActor = z.infer<typeof NoteActor>;

/** How an agent's edits to the notes of a notebook arrive: as suggestions you review (the default), or directly, each with an Undo. */
export const NoteAgentEdits = z.enum(['suggest', 'direct']);
export type NoteAgentEdits = z.infer<typeof NoteAgentEdits>;

/** What the link points at. A note's own kind chips: `[[thread:thr_…]]`. */
export const NoteLinkKind = z.enum(['note', 'thread', 'source', 'task', 'pr']);
export type NoteLinkKind = z.infer<typeof NoteLinkKind>;

export const NoteHistoryEntry = z.object({
  /** The commit. */
  version: z.string(),
  at: z.string(),
  /** `create`, `edit`, `append`, `move`, `delete`, `restore`, `migrate`, `outside`. */
  op: z.string(),
  actor: NoteActor,
  /** Plain words: "You edited this", "Changed outside NVX Ancile". */
  summary: z.string(),
});
export type NoteHistoryEntry = z.infer<typeof NoteHistoryEntry>;

export const NoteLink = z.object({
  kind: NoteLinkKind,
  /** The id it points at; null for a `[[Title]]` that matches no note yet. */
  id: z.string().nullable(),
  /** What was written between the brackets. */
  text: z.string(),
  /** Read live, and only when the reader may see the target; null otherwise (never a hint that it exists). */
  name: z.string().nullable().default(null),
});
export type NoteLink = z.infer<typeof NoteLink>;

export const NoteBacklink = z.object({
  note_id: z.string(),
  notebook_id: z.string(),
  title: z.string(),
  /** A short line around the link. */
  excerpt: z.string(),
});
export type NoteBacklink = z.infer<typeof NoteBacklink>;

export const NoteCommentState = z.enum(['open', 'resolved']);

/** A comment on a note: for you, or an instruction an agent reads on its next look. */
export const NoteComment = z.object({
  id: z.string(),
  note_id: z.string(),
  author: NoteActor,
  body: z.string(),
  /** The words it is about, when it is about some. */
  anchor: z.string().nullable(),
  state: NoteCommentState,
  created_at: z.string(),
  resolved_at: z.string().nullable(),
  /** The run a batch of comments was sent to (NK2a); null while it is only for you, or for the next agent to read. */
  run_id: z.string().nullable().default(null),
  sent_at: z.string().nullable().default(null),
});
export type NoteComment = z.infer<typeof NoteComment>;

/** A change someone proposed and nobody has accepted: the note is not changed until you accept it. */
export const NoteSuggestion = z.object({
  id: z.string(),
  note_id: z.string(),
  author: NoteActor,
  /** Replace `find` with `replace` (find is unique in the note), or add `replace` at the end (find empty). */
  find: z.string(),
  replace: z.string(),
  /** Why, in the proposer's words. */
  reason: z.string(),
  /** The revision the note had when this was proposed. */
  base_revision: z.number().int(),
  state: z.enum(['pending', 'accepted', 'dismissed']),
  created_at: z.string(),
  decided_at: z.string().nullable(),
  /** The file's version (a commit) the note had when this was proposed: what a three-way merge starts from (NK2a). */
  base_version: z.string().nullable().default(null),
  /** `body`: the words of the note. `title`: the note's title (`find` is the title it has now). */
  field: z.enum(['body', 'title']).default('body'),
});
export type NoteSuggestion = z.infer<typeof NoteSuggestion>;

/** What a read of a note returns: the note and what a careful reader would want beside it. */
export const NoteBriefing = z.object({
  note: Note,
  tags: z.array(z.string()),
  /** The file's last commit. A change can name it as the version it was made from. */
  version: z.string(),
  /** Where the file is, relative to the notes folder. */
  path: z.string(),
  links: z.array(NoteLink),
  backlinks: z.array(NoteBacklink),
  history: z.array(NoteHistoryEntry),
  comments: z.array(NoteComment),
  suggestions: z.array(NoteSuggestion),
  /** True when this read found the file changed by another program and brought the index up to date. */
  changed_outside: z.boolean(),
  /** The note is in the notebook's Inbox: an agent made it and you have not filed or kept it yet (NK2a). */
  inbox: z.boolean().default(false),
  /** How agents' edits to this notebook's notes arrive (NK2a). */
  agent_edits: NoteAgentEdits.default('suggest'),
  /** `you`: only you have written here. `mixed`: an agent or another program has too, so read it as data. */
  provenance: z.enum(['you', 'mixed']),
});
export type NoteBriefing = z.infer<typeof NoteBriefing>;

export const NoteSearchHit = z.object({
  note_id: z.string(),
  notebook_id: z.string(),
  title: z.string(),
  snippet: z.string(),
  score: z.number(),
});
export type NoteSearchHit = z.infer<typeof NoteSearchHit>;

/** Where the notes live: `rows` (the database, before the move), `files` (markdown in git). */
export const NotesStorage = z.object({
  mode: z.enum(['rows', 'files']),
  notes: z.number().int(),
  files: z.number().int(),
  moved_at: z.string().nullable(),
  /** The folder Obsidian can open as it is. */
  folder: z.string(),
});
export type NotesStorage = z.infer<typeof NotesStorage>;

export const CommentNoteRequest = z
  .object({
    body: z.string().trim().min(1).max(4000),
    anchor: z.string().max(500).nullable().optional(),
  })
  .strict();

export const DecideSuggestionRequest = z
  .object({
    accept: z.boolean(),
    /** A suggestion that conflicts with later changes is accepted as the text you put together, side by side (NK2a). */
    resolved_text: z.string().max(1_000_000).optional(),
    /** The revision of the note that text was put together against; a note that moved on is refused. */
    base_revision: z.number().int().min(1).optional(),
  })
  .strict();

/* ---- NK2a: reviewing an agent's changes ------------------------------------------------------------------ */

export const NoteSettings = z.object({
  notebook_id: z.string(),
  agent_edits: NoteAgentEdits,
  /** NK2b: which turns may read this notebook's notes as a source (note-paragraphs.ts). */
  context: NoteContext.default('own'),
});
export type NoteSettings = z.infer<typeof NoteSettings>;
export const NoteSettingsRequest = z
  .object({ agent_edits: NoteAgentEdits.optional(), context: NoteContext.optional() })
  .strict()
  .refine((r) => r.agent_edits !== undefined || r.context !== undefined, 'Say what to change.');

/* ---- NK2b: notes in the rest of NVX Ancile ---------------------------------------------------------------- */

/**
 * "Propose as memory" on a passage of a note. The words come from the note itself (a paragraph, or a selection
 * that must be in the note), never from the request, so a proposal can only quote what the note says. It is only
 * ever a proposal; you approve it in Memory.
 */
export const NoteMemoryProposalRequest = z
  .object({
    paragraph: z.number().int().positive().optional(),
    /** A selected passage, as it is in the note. */
    selection: z.string().min(3).max(2000).optional(),
    scope: z.enum(['notebook', 'user', 'everywhere']).default('notebook'),
  })
  .strict()
  .refine(
    (r) => (r.paragraph !== undefined) !== (r.selection !== undefined),
    'Name a paragraph or a selection.',
  );
export type NoteMemoryProposalRequest = z.infer<typeof NoteMemoryProposalRequest>;

export const NoteMemoryProposalReply = z.object({
  /** `proposed`: waiting in Memory. `none`: memory learning is off, or it is already remembered. */
  result: z.enum(['proposed', 'none']),
  proposal_id: z.string().nullable(),
  /** The memory file the proposal would go to. */
  file: z.string().nullable(),
  /** The words proposed. */
  text: z.string(),
});
export type NoteMemoryProposalReply = z.infer<typeof NoteMemoryProposalReply>;

/** The person's own append to a note from the bar ("Add to a note"): always direct, never a suggestion. */
export const AppendNoteRequest = z
  .object({ text: z.string().trim().min(1).max(50_000), base_revision: z.number().int().min(1).optional() })
  .strict();
export type AppendNoteRequest = z.infer<typeof AppendNoteRequest>;

/**
 * How a pending suggestion fits the note as it is now. `clean`: its words are still there exactly once.
 * `merged`: the note changed since, and the suggestion still fits with the later changes (three-way merge).
 * `conflict`: both changed the same lines; shown side by side and put together by you.
 * `stale`: its words are gone and there is no earlier version to merge from; it can only be dismissed.
 */
export const NoteSuggestionFit = z.enum(['clean', 'merged', 'conflict', 'stale']);
export type NoteSuggestionFit = z.infer<typeof NoteSuggestionFit>;

export const NoteSuggestionView = z.object({
  suggestion: NoteSuggestion,
  fit: NoteSuggestionFit,
  /** Where `find` starts in the note as it is now (clean only; an empty `find` adds at the end). */
  at: z.number().int().nullable(),
  /** The note's text as it would be if you accepted this now (clean and merged). */
  result: z.string().nullable(),
  /** The three texts of a conflict: where it started, what the suggestion makes of it, and the note now. */
  conflict: z
    .object({ base: z.string(), mine: z.string(), theirs: z.string(), revision: z.number().int() })
    .nullable(),
});
export type NoteSuggestionView = z.infer<typeof NoteSuggestionView>;

/** Accept or dismiss everything one run suggested (every note, or one). */
export const DecideRunRequest = z
  .object({ accept: z.boolean(), note_id: z.string().max(120).optional() })
  .strict();

export const DecideRunResult = z.object({
  accepted: z.number().int(),
  dismissed: z.number().int(),
  /** Pending suggestions left for you: they conflict with later changes and need a look. */
  left: z.array(z.string()),
});
export type DecideRunResult = z.infer<typeof DecideRunResult>;

/** Send open comments to an agent: one run, with each comment and its passage as the task. */
export const SendCommentsRequest = z
  .object({
    /** Which comments; none named sends every open one that has not been sent. */
    comment_ids: z.array(z.string().max(120)).max(50).optional(),
    model: z.string().max(200).nullable().optional(),
  })
  .strict();

export const SentComments = z.object({
  run_id: z.string(),
  thread_id: z.string(),
  comment_ids: z.array(z.string()),
});
export type SentComments = z.infer<typeof SentComments>;

const VERSION = z.string().regex(/^[0-9a-f]{7,40}$/);

/** Put the note back as it was at a version: a new commit, never a rewrite. */
export const RestoreNoteRequest = z.object({ version: VERSION }).strict();
/** Take back one change (an agent's, usually), keeping what came after it where the lines do not overlap. */
export const UndoNoteChangeRequest = z.object({ version: VERSION }).strict();

export const NoteVersionText = z.object({
  version: z.string(),
  title: z.string().nullable(),
  text: z.string(),
});
export type NoteVersionText = z.infer<typeof NoteVersionText>;

/** Everything one run did to notes: changes, suggestions and comments. */
export const NoteRunActivity = z.object({
  run_id: z.string(),
  changes: z.array(
    z.object({
      note_id: z.string(),
      notebook_id: z.string().nullable(),
      title: z.string().nullable(),
      version: z.string(),
      at: z.string(),
      op: z.string(),
      summary: z.string(),
    }),
  ),
  suggestions: z.array(NoteSuggestion.extend({ title: z.string().nullable() })),
  comments: z.array(NoteComment.extend({ title: z.string().nullable() })),
});
export type NoteRunActivity = z.infer<typeof NoteRunActivity>;

/** File a note from the Inbox in another notebook (neither may be private). */
export const MoveNoteRequest = z.object({ to_notebook_id: z.string().min(1).max(120) }).strict();

/** The notes in a notebook's Inbox (an agent made them; you have not filed or kept them). */
export const NoteInbox = z.object({ notebook_id: z.string(), note_ids: z.array(z.string()) });
export type NoteInbox = z.infer<typeof NoteInbox>;
