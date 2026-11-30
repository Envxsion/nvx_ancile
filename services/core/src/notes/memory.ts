/**
 * ------------------------------------------------------------------
 *  Title    |  Propose a passage of a note as memory
 *  Ref      |  NK2b · memory/capture.ts (the poisoning rule)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  "Propose as memory" on a paragraph or a selected
 *           |  passage of a note. It goes to the memory module as a
 *           |  proposal you approve in Memory, never as a memory.
 *  How      |  The words are read from the note here, not taken from
 *           |  the request: a paragraph by its number, or a selection
 *           |  that must be in the note as written. So a proposal can
 *           |  only quote what the note says, and a note that an
 *           |  agent or another program wrote in (it may say
 *           |  anything) is treated as a source: provenance
 *           |  `source_content` and `proposeOnly`, which memory never
 *           |  applies on its own in any autonomy tier. Where it goes:
 *           |  the notebook's own project file (the default), your
 *           |  own preferences, or the rules every notebook shares. A
 *           |  private notebook's words go only to its own file.
 *  Note     |  With memory learning switched off nothing is proposed
 *           |  and the reply says so.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type NoteMemoryProposalReply,
  type NoteMemoryProposalRequest,
  paragraphsOf,
} from '@nvx/contracts';
import type { CaptureCandidate } from '../memory/capture';
import type { NotebookInfo } from '../memory/service';
import { noteNotFound } from './errors';
import { actorOf } from './git';
import type { NotesReads } from './reads';
import type { NotesService } from './service';

const MAX_PASSAGE = 1_200;

export interface NoteMemoryDeps {
  svc: NotesService;
  reads: NotesReads;
  /** The memory module's door (`memory.consider`): it may make a proposal; here it can never apply one. */
  consider?: (
    c: CaptureCandidate,
    o: { notebook?: NotebookInfo | null },
  ) => Promise<{ id: string; status: string } | null>;
  /** A notebook's file name in Memory. */
  notebook: (id: string) => Promise<NotebookInfo | null>;
}

const passageGone = (what: 'paragraph' | 'selection') =>
  new AncileError({
    code: what === 'paragraph' ? 'note.paragraph_not_found' : 'note.selection_not_found',
    title: what === 'paragraph' ? 'The note has no such paragraph' : 'Those words are not in the note',
    hint:
      what === 'paragraph'
        ? 'The note may have changed since you looked. Open it again and choose the paragraph.'
        : 'The note may have changed since you selected them. Select them again.',
    status: 404,
    errorClass: 'permanent',
  });

const tooLong = () =>
  new AncileError({
    code: 'note.memory_passage_too_long',
    title: 'That passage is too long to remember as one thing',
    hint: 'Select the sentence you mean, and propose that.',
    status: 422,
    errorClass: 'permanent',
  });

const privateScope = () =>
  new AncileError({
    code: 'note.memory_scope_private',
    title: 'Words from a private notebook stay in that notebook',
    hint: 'Propose it for this notebook, or copy the words out yourself if you mean to share them.',
    status: 403,
    errorClass: 'policy',
  });

export const memoryUnavailable = () =>
  new AncileError({
    code: 'note.memory_unavailable',
    title: 'Memory is not ready',
    hint: 'Wait a moment and try again. If it keeps failing, open Settings, Health.',
    status: 503,
    errorClass: 'transient',
    retryable: true,
  });

export class NoteMemory {
  /** Set when Memory exists (later in start-up than the notes). */
  consider: NoteMemoryDeps['consider'];

  constructor(private readonly d: NoteMemoryDeps) {
    this.consider = d.consider;
  }

  async propose(noteId: string, req: NoteMemoryProposalRequest): Promise<NoteMemoryProposalReply> {
    const row = await this.d.svc.deps.rows.getNote(noteId);
    if (!row) throw noteNotFound(noteId);
    // You, in the window: the note is read from its own notebook, brought up to date with its file first.
    const { row: note } = await this.d.reads.note(noteId, { notebookId: row.notebook_id });
    const body = note.content_md;
    let text: string;
    let where: string;
    if (req.paragraph !== undefined) {
      const p = paragraphsOf(body)[req.paragraph - 1];
      if (!p) throw passageGone('paragraph');
      text = p.text;
      where = `¶${p.n}`;
    } else {
      const sel = (req.selection ?? '').trim();
      if (!sel || !body.includes(sel)) throw passageGone('selection');
      text = sel;
      const at = body.indexOf(sel);
      const p = paragraphsOf(body).find((x) => at >= x.start && at < x.end);
      where = p ? `¶${p.n}` : 'a selection';
    }
    text = text.replace(/\s+/g, ' ').trim();
    if (text.length > MAX_PASSAGE) throw tooLong();

    const isPrivate = await this.d.svc.deps.isPrivate(note.notebook_id).catch(() => true);
    if (isPrivate && req.scope !== 'notebook') throw privateScope();
    const consider = this.consider;
    if (!consider) throw memoryUnavailable();

    const nb = await this.d.notebook(note.notebook_id).catch(() => null);
    const slug = req.scope === 'notebook' ? (nb?.slug ?? null) : null;
    const targetPath = req.scope === 'everywhere' ? 'AGENTS.md' : slug ? `PROJECTS/${slug}.md` : 'USER.md';
    const section = targetPath === 'AGENTS.md' ? 'Rules' : slug ? 'Decisions' : 'Preferences';
    const mixed = (await this.d.svc.deps.git.history(noteId, 50)).some(
      (c) => actorOf(c.trailers).kind !== 'person',
    );
    const made = await consider(
      {
        kind: slug ? 'project_finding' : 'preference',
        targetPath,
        section,
        text,
        confidence: 0.6,
        evidence: [{ quote: text.slice(0, 300) }],
        // A note can hold anything an agent, a page or another program put in it: it is a source, so it only proposes.
        provenance: 'source_content',
        proposeOnly: true,
        // You picked these words yourself, so one sighting is enough for them to wait in Memory for your yes.
        verified: true,
        note: `From your note "${note.title}", ${where}.${mixed ? ' An agent or another program has written in this note.' : ''}`,
      },
      { notebook: nb },
    );
    return made
      ? { result: 'proposed', proposal_id: made.id, file: targetPath, text }
      : { result: 'none', proposal_id: null, file: null, text };
  }
}
