/**
 * ------------------------------------------------------------------
 *  Title    |  Fixtures: a note with an agent's changes waiting
 *  Ref      |  NK2a · the gallery stories in this folder
 *  ID       |  cockpit (stories only)
 * ------------------------------------------------------------------
 *  Purpose  |  One note, and what can wait beside it: suggestions
 *           |  that sit in the text, one made against an older
 *           |  version, one that conflicts, comments (some sent to
 *           |  an agent), a timeline with an agent's run in it.
 *  How      |  Plain data in the contract's shapes. `serve()` puts
 *           |  the same answers in the query cache and in the
 *           |  fake Core, so a story shows them and the polling
 *           |  read finds the same thing.
 * ------------------------------------------------------------------
 */

import type {
  Note,
  NoteBriefing,
  NoteComment,
  NoteHistoryEntry,
  NoteRunActivity,
  NoteSuggestion,
  NoteSuggestionView,
} from '@nvx/contracts';
import { noteKeys } from './api';

/** What the fixtures need of a story's context (a story's own context has all of it). */
export interface FixtureCtx {
  hard: boolean;
  str: { title: string; paragraph: string; sentence: string };
  ago: (ms: number) => string;
  query: (key: readonly unknown[], data: unknown) => void;
  api: (method: string, path: string, reply: unknown) => void;
}

export const NOTE_ID = 'not_gallery';
export const NOTEBOOK_ID = 'nbk_gallery';
export const BODY = 'Prime the pump first.\n\nThen check the seal.\n\nServe when the gauge reads 9.';

export const note = (c: FixtureCtx, over: Partial<Note> = {}): Note => ({
  id: NOTE_ID,
  notebook_id: NOTEBOOK_ID,
  kind: 'human',
  title: c.hard ? c.str.title : 'Pack ideas',
  // Hard: the long text comes after BODY, so a suggestion's offset (at) still lands on its words.
  content_md: c.hard ? `${BODY}\n\n${c.str.paragraph}` : BODY,
  from_message_id: null,
  pinned: false,
  revision: 3,
  created_at: c.ago(86_400_000),
  updated_at: c.ago(3_600_000),
  ...over,
});

export const agent = (run = 'run_gallery_1') =>
  ({ kind: 'agent', name: 'agent:coder', run_id: run, model: 'claude-sonnet-5-5' }) as const;

export const suggestion = (c: FixtureCtx, over: Partial<NoteSuggestion> = {}): NoteSuggestion => ({
  id: 'nsg_1',
  note_id: NOTE_ID,
  author: agent(),
  find: 'check the seal',
  replace: 'test the seal twice',
  reason: c.hard ? c.str.sentence : 'Once is not enough for a seal',
  base_revision: 3,
  state: 'pending',
  created_at: c.ago(120_000),
  decided_at: null,
  base_version: 'a'.repeat(40),
  field: 'body',
  ...over,
});

const at = (find: string) => BODY.indexOf(find);

/** A suggestion whose words are still in the note: drawn in place. */
export const inline = (
  c: FixtureCtx,
  id: string,
  find: string,
  replace: string,
  run = 'run_gallery_1',
): NoteSuggestionView => ({
  suggestion: suggestion(c, { id, find, replace, author: agent(run) }),
  fit: 'clean',
  at: at(find),
  result: null,
  conflict: null,
});

export const conflicting = (c: FixtureCtx): NoteSuggestionView => ({
  suggestion: suggestion(c, { id: 'nsg_conflict', find: 'gauge reads 9', replace: 'gauge reads 9 or more' }),
  fit: 'conflict',
  at: null,
  result: null,
  conflict: {
    base: 'Prime the pump first.\n\nServe when the gauge reads 9.',
    mine: 'Prime the pump first.\n\nServe when the gauge reads 9 or more.',
    theirs: 'Prime the pump first.\n\nServe when the pressure gauge shows 9.',
    revision: 3,
  },
});

export const merged = (c: FixtureCtx): NoteSuggestionView => ({
  suggestion: suggestion(c, { id: 'nsg_merged', find: 'Prime', replace: 'Start by priming' }),
  fit: 'merged',
  at: null,
  result: 'Start by priming the pump first.',
  conflict: null,
});

export const stale = (c: FixtureCtx): NoteSuggestionView => ({
  suggestion: suggestion(c, {
    id: 'nsg_stale',
    find: 'a passage that is gone',
    replace: 'something else',
    base_version: null,
  }),
  fit: 'stale',
  at: null,
  result: null,
  conflict: null,
});

export const titleChange = (c: FixtureCtx): NoteSuggestionView => ({
  suggestion: suggestion(c, {
    id: 'nsg_title',
    field: 'title',
    find: 'Pack ideas',
    replace: 'Packing the pump',
  }),
  fit: 'clean',
  at: null,
  result: null,
  conflict: null,
});

export const comment = (c: FixtureCtx, over: Partial<NoteComment> = {}): NoteComment => ({
  id: 'ncm_1',
  note_id: NOTE_ID,
  author: { kind: 'person' },
  body: 'How long should the seal be checked for?',
  anchor: 'check the seal',
  state: 'open',
  created_at: c.ago(900_000),
  resolved_at: null,
  run_id: null,
  sent_at: null,
  ...over,
});

export const history = (c: FixtureCtx): NoteHistoryEntry[] => [
  {
    version: 'c'.repeat(40),
    at: c.ago(120_000),
    op: 'edit',
    actor: agent(),
    summary: 'coder edited this',
  },
  {
    version: 'b'.repeat(40),
    at: c.ago(3_600_000),
    op: 'edit',
    actor: { kind: 'person' },
    summary: 'You edited this',
  },
  {
    version: 'a'.repeat(40),
    at: c.ago(86_400_000),
    op: 'create',
    actor: { kind: 'person' },
    summary: 'You created this',
  },
];

export const activity = (c: FixtureCtx): NoteRunActivity => ({
  run_id: 'run_gallery_1',
  changes: [
    {
      note_id: NOTE_ID,
      notebook_id: NOTEBOOK_ID,
      title: 'Pack ideas',
      version: 'c'.repeat(40),
      at: c.ago(120_000),
      op: 'edit',
      summary: 'coder edited this',
    },
    {
      note_id: 'not_other',
      notebook_id: NOTEBOOK_ID,
      title: 'Pump checklist',
      version: 'd'.repeat(40),
      at: c.ago(110_000),
      op: 'create',
      summary: 'coder created this',
    },
  ],
  suggestions: [{ ...suggestion(c), title: 'Pack ideas' }],
  comments: [],
});

export const briefing = (
  c: FixtureCtx,
  over: Partial<Pick<NoteBriefing, 'comments' | 'suggestions' | 'agent_edits' | 'inbox'>> = {},
): NoteBriefing => ({
  note: note(c),
  tags: [],
  version: 'c'.repeat(40),
  path: 'pack-ideas/pack-ideas--not_gallery.md',
  links: [{ kind: 'note', id: 'not_other', text: 'Pump checklist', name: 'Pump checklist' }],
  backlinks: [
    {
      note_id: 'not_other',
      notebook_id: NOTEBOOK_ID,
      title: 'Pump checklist',
      excerpt: 'see [[Pack ideas]]',
    },
  ],
  history: history(c),
  comments: [],
  suggestions: [],
  changed_outside: false,
  inbox: false,
  agent_edits: 'suggest',
  provenance: 'mixed',
  ...over,
});

/** The note and what waits beside it, in the query cache and in the fake Core. */
export function serve(
  c: FixtureCtx,
  what: {
    views?: NoteSuggestionView[];
    briefing?: NoteBriefing;
    history?: NoteHistoryEntry[];
    inbox?: string[];
    activity?: NoteRunActivity;
    edits?: 'suggest' | 'direct';
  },
): void {
  const views = what.views ?? [];
  c.query(noteKeys.suggestions(NOTE_ID), views);
  c.api('GET', `/notes/${NOTE_ID}/suggestions`, { items: views });
  const b = what.briefing ?? briefing(c, { suggestions: views.map((v) => v.suggestion) });
  c.query(noteKeys.briefing(NOTE_ID), b);
  c.api('GET', `/notes/${NOTE_ID}/briefing`, b);
  const h = what.history ?? history(c);
  c.query(noteKeys.history(NOTE_ID), h);
  c.api('GET', `/notes/${NOTE_ID}/history`, { items: h });
  const ids = what.inbox ?? [];
  c.query(noteKeys.inbox(NOTEBOOK_ID), ids);
  c.api('GET', '/notes/inbox', { notebook_id: NOTEBOOK_ID, note_ids: ids });
  const edits = what.edits ?? 'suggest';
  c.query(noteKeys.settings(NOTEBOOK_ID), edits);
  c.api('GET', `/notebooks/${NOTEBOOK_ID}/note-settings`, { notebook_id: NOTEBOOK_ID, agent_edits: edits });
  const storage = {
    mode: 'files',
    notes: 3,
    files: 3,
    moved_at: c.ago(86_400_000),
    folder: 'C:\\Users\\you\\.ancile\\data\\notes',
  };
  c.query(noteKeys.storage, storage);
  c.api('GET', '/notes/storage', storage);
  if (what.activity) {
    c.query(noteKeys.activity(what.activity.run_id), what.activity);
    c.api('GET', `/notes/runs/${what.activity.run_id}/activity`, what.activity);
  }
}
