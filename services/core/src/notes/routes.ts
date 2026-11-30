/**
 * ------------------------------------------------------------------
 *  Title    |  Notes routes beyond the list and the editor
 *  Ref      |  NK1a · docs/api.md (the notes section, from
 *           |  docs/fragments/api/nk1a-notes.md)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the Cockpit (and a script with the install key)
 *           |  needs that the plain notes routes do not give: a note
 *           |  as a briefing, its history, comments, the suggestions
 *           |  waiting for you, search, and where the notes are kept.
 *  How      |  A person reads and writes as themselves: the
 *           |  notebook of the note is their notebook, so the access
 *           |  rules that hold an agent back (a private notebook's
 *           |  notes, writing only where it works) do not apply to
 *           |  them. Accepting a suggestion and moving every note
 *           |  between rows and files are the paired browser's alone
 *           |  (http/localAuth.ts, SESSION_WRITES): a suggestion
 *           |  holds words an agent or an outside app wrote.
 *  Note     |  Comments are for you and for agents; resolving one is
 *           |  yours. The notes folder path is shown so it can be
 *           |  opened in Obsidian as it is.
 *           |  NK2a adds what the Cockpit's review needs: each pending
 *           |  suggestion with how it fits (accepting stays the paired
 *           |  window's alone, as does accepting a run's, sending
 *           |  comments to an agent and a notebook's agent-edit
 *           |  setting), the Inbox, the timeline with restore and undo,
 *           |  and what one run did.
 *           |  TODO(phase-3): the notes adapter for HI1's history view.
 * ------------------------------------------------------------------
 */

import {
  AppendNoteRequest,
  CommentNoteRequest,
  DecideRunRequest,
  DecideSuggestionRequest,
  MoveNoteRequest,
  NoteMemoryProposalRequest,
  NoteSettingsRequest,
  RestoreNoteRequest,
  SendCommentsRequest,
  UndoNoteChangeRequest,
} from '@nvx/contracts';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { badRequest } from '../obs/errors';
import type { NoteConversation } from './conversation';
import { noteNotFound, noteOutOfScope } from './errors';
import { memoryUnavailable, type NoteMemory } from './memory';
import type { NotesMove } from './move';
import type { NotesReads, Viewer } from './reads';
import { type NotesService, PERSON } from './service';
import type { NoteTimeline } from './timeline';

const StorageRequest = z.object({ mode: z.enum(['files', 'rows']) }).strict();

export interface NoteRouteDeps {
  svc: NotesService;
  reads: NotesReads;
  conv: NoteConversation;
  move: NotesMove;
  timeline: NoteTimeline;
  /** NK2b: Propose as memory. Absent: the route answers that Memory is not ready. */
  memory?: NoteMemory;
}

export function noteRoutes(d: NoteRouteDeps) {
  const r = new Hono<AppEnv>();

  /** You, reading a note: from the notebook it is in. */
  const asPerson = async (id: string): Promise<Viewer> => {
    const row = await d.svc.deps.rows.getNote(id);
    if (!row) throw noteNotFound(id);
    return { notebookId: row.notebook_id };
  };

  r.get('/notes/storage', async (c) => c.json(await d.move.storage()));

  r.post('/notes/storage', async (c) => {
    const req = await body(c, StorageRequest);
    const before = await d.move.storage();
    if (req.mode === 'files') await d.move.migrate();
    else if (before.mode === 'files') await d.move.moveBack();
    return c.json(await d.move.storage());
  });

  r.post('/notes/storage/rebuild', async (c) => c.json(await d.move.rebuild()));

  r.get('/notes/search', async (c) => {
    const q = c.req.query('q')?.trim();
    if (!q) throw badRequest('q: what to look for');
    const nb = c.req.query('notebook_id');
    // From the window you are in no one notebook: you may search them all, a private one only when you name it.
    const viewer: Viewer = { notebookId: nb ?? null };
    return c.json({
      items: await d.reads.search(q, viewer, nb ? { notebook_id: nb } : {}),
    });
  });

  /** The notes in a notebook's Inbox: an agent made them, and you have not filed or kept them. */
  r.get('/notes/inbox', async (c) => {
    const nb = c.req.query('notebook_id');
    if (!nb) throw badRequest('notebook_id: whose Inbox');
    return c.json({ notebook_id: nb, note_ids: await d.svc.deps.index.inbox(nb) });
  });

  r.post('/notes/:id/keep', async (c) => {
    const id = c.req.param('id');
    await asPerson(id);
    const kept = await d.svc.keep(id);
    if (!kept) throw noteNotFound(id);
    return c.json({ id, inbox: false });
  });

  /** File a note in another notebook, as you: it moves there and leaves the Inbox. */
  r.post('/notes/:id/move', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, MoveNoteRequest);
    const { row } = await d.reads.note(id, await asPerson(id));
    const priv = (nb: string) => d.svc.deps.isPrivate(nb);
    // As for an agent: a move across a private notebook would carry its words out of it, or someone else's into it.
    if (
      row.notebook_id !== req.to_notebook_id &&
      ((await priv(row.notebook_id)) || (await priv(req.to_notebook_id)))
    )
      throw noteOutOfScope('move');
    if (!(await d.svc.deps.rows.get(req.to_notebook_id))) throw noteNotFound();
    const moved = await d.svc.move(id, req.to_notebook_id, PERSON);
    if (!moved) throw noteNotFound(id);
    await d.svc.keep(id);
    return c.json(moved);
  });

  /** How agents' edits to a notebook's notes arrive. Changing it is the paired window's alone. */
  r.get('/notebooks/:nid/note-settings', async (c) =>
    c.json({
      notebook_id: c.req.param('nid'),
      agent_edits: await d.svc.deps.index.agentEdits(c.req.param('nid')),
      context: await d.svc.deps.index.noteContext(c.req.param('nid')),
    }),
  );

  r.put('/notebooks/:nid/note-settings', async (c) => {
    const nid = c.req.param('nid');
    const req = await body(c, NoteSettingsRequest);
    if (!(await d.svc.deps.rows.get(nid))) throw noteNotFound();
    if (req.agent_edits) await d.svc.deps.index.setAgentEdits(nid, req.agent_edits);
    if (req.context) await d.svc.deps.index.setNoteContext(nid, req.context);
    return c.json({
      notebook_id: nid,
      agent_edits: await d.svc.deps.index.agentEdits(nid),
      context: await d.svc.deps.index.noteContext(nid),
    });
  });

  r.get('/notes/runs/:runId/activity', async (c) => c.json(await d.timeline.activity(c.req.param('runId'))));

  r.post('/notes/runs/:runId/decide', async (c) => {
    const req = await body(c, DecideRunRequest);
    return c.json(await d.conv.decideRun(c.req.param('runId'), req.accept, req.note_id));
  });

  r.get('/notes/:id/briefing', async (c) => {
    const id = c.req.param('id');
    return c.json(await d.reads.briefing(id, await asPerson(id)));
  });

  r.get('/notes/:id/history', async (c) => {
    const id = c.req.param('id');
    await d.reads.note(id, await asPerson(id));
    return c.json({ items: await d.reads.history(id, Math.min(200, Number(c.req.query('limit')) || 20)) });
  });

  r.get('/notes/:id/suggestions', async (c) => {
    const id = c.req.param('id');
    return c.json({ items: await d.conv.views(id, await asPerson(id)) });
  });

  r.get('/notes/:id/versions/:version', async (c) => {
    const id = c.req.param('id');
    return c.json(await d.timeline.version(id, c.req.param('version'), await asPerson(id)));
  });

  r.post('/notes/:id/restore', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, RestoreNoteRequest);
    return c.json(await d.timeline.restore(id, req.version, await asPerson(id)));
  });

  r.post('/notes/:id/undo', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, UndoNoteChangeRequest);
    return c.json(await d.timeline.undo(id, req.version, await asPerson(id)));
  });

  /** NK2b: "Propose as memory": a paragraph or a selection of this note, as a proposal you approve in Memory. */
  r.post('/notes/:id/memory', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, NoteMemoryProposalRequest);
    if (!d.memory) throw memoryUnavailable();
    return c.json(await d.memory.propose(id, req), 201);
  });

  /** NK2b: "Add to a note" from the bar: your own words at the end of it, built on the note as it is now. */
  r.post('/notes/:id/append', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, AppendNoteRequest);
    await d.reads.note(id, await asPerson(id));
    const saved = await d.svc.append(id, req.text, PERSON);
    if (!saved) throw noteNotFound(id);
    return c.json(saved);
  });

  r.post('/notes/:id/comments/send', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, SendCommentsRequest);
    return c.json(await d.conv.send(id, await asPerson(id), req), 202);
  });

  r.post('/notes/:id/comments', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, CommentNoteRequest);
    return c.json(await d.conv.comment(id, await asPerson(id), req), 201);
  });

  r.post('/notes/:id/comments/:cid/resolve', async (c) => {
    const id = c.req.param('id');
    const done = await d.conv.resolve(id, c.req.param('cid'), await asPerson(id));
    if (!done) throw noteNotFound();
    return c.json(done);
  });

  r.post('/notes/suggestions/:sid/decide', async (c) => {
    const req = await body(c, DecideSuggestionRequest);
    const s = await d.svc.deps.index.getSuggestion(c.req.param('sid'));
    if (!s) throw noteNotFound();
    return c.json(
      await d.conv.decide(s.id, req.accept, await asPerson(s.note_id), {
        resolved_text: req.resolved_text,
        base_revision: req.base_revision,
      }),
    );
  });

  return r;
}
