/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: notes as files in git
 *  Ref      |  NK1a · spec NK1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the notes module once and hand main.ts what it
 *           |  uses: the notebook repository (notes kept as files),
 *           |  the note verbs, the notes routes and Ancile's MCP
 *           |  tools. main.ts holds three short calls.
 *  How      |  wireNotes() makes the real repository (rows in
 *           |  Postgres), the notes folder (git, under the data
 *           |  folder beside memory), the index, and wraps the
 *           |  repository so every note write lands in a file. A
 *           |  purged notebook leaves its memory file in Memory, and a
 *           |  new notebook never takes that file's name over (it
 *           |  would take its privacy with it), so the repository is
 *           |  told how to ask Memory. bind() takes what is made
 *           |  later in start-up (the tool registry, threads), then
 *           |  registers the verbs and starts the move to files.
 *  Note     |  The move runs once at start-up, in the background:
 *           |  nothing waits for it, and a note touched before its
 *           |  turn gets its file then. Not in safe mode.
 *           |  NK2a: bind() also gives the comments a way to start a
 *           |  run (a thread in the notebook, one message, the same
 *           |  startTurn the composer uses), once the run store, the
 *           |  worker and the model registry exist.
 * ------------------------------------------------------------------
 */

import { resolve } from 'node:path';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import type { AutomationEventIn } from '../automations/events';
import { emitAutomationEvent } from '../automations/wiring';
import type { Retriever } from '../conductor/retrieval';
import type { Env } from '../env';
import type { ModelRegistry } from '../gateway/registry';
import type { SourceIntegrity } from '../knowledge/integrity';
import type { MemoryService } from '../memory/service';
import { PgNotebookRepo } from '../notebooks/repo';
import { inAutomationWrite } from '../notes/actor';
import { NoteConversation, type StartTask } from '../notes/conversation';
import { FilesNotebookRepo } from '../notes/files-repo';
import { NotesGit } from '../notes/git';
import { NoteMemory } from '../notes/memory';
import { NotesMove } from '../notes/move';
import { PgNoteIndex } from '../notes/pg';
import { NotesReads } from '../notes/reads';
import { noteRoutes } from '../notes/routes';
import { NotesService } from '../notes/service';
import { NotesSource, notesIntegrity, notesRetriever } from '../notes/source';
import { NoteTimeline } from '../notes/timeline';
import { noteTools } from '../notes/tools';
import { logFor } from '../obs/logger';
import type { RunStore } from '../runs/engine';
import type { RunWorker } from '../runs/worker';
import type { ThreadRepo } from '../threads/repo';
import { startTurn } from '../threads/service';
import { overrideFor, type ToolRegistry } from '../tools/registry';

const log = logFor('notes');

export interface NotesWiringDeps {
  sql: Sql;
  dataDir: string;
  owner: { workspaceId: string };
  scopeStore: { isPrivate(notebookId: string): Promise<boolean> };
  config: {
    factcheck?: { web_search?: boolean } | null;
    /** config/tools.yaml's overrides (tools.note.*), as for every built-in tool. */
    tools?: { tools?: Parameters<typeof overrideFor>[0] } | null;
  };
  env: Pick<Env, 'ANCILE_MEMORY_AUTHOR_NAME' | 'ANCILE_MEMORY_AUTHOR_EMAIL'>;
  /** Memory's files, once memory exists (later in start-up than the notebooks). */
  memory: () => { exists(path: string): Promise<boolean> } | undefined;
}

/** What is made after the notebooks: where the verbs are registered, and the threads a link may name. */
export interface NotesBind {
  tools: Pick<ToolRegistry, 'register'>;
  /** config/tools.yaml's overrides (tools.note.*), as for every built-in tool. */
  overrides?: Parameters<typeof overrideFor>[0];
  threads: ThreadRepo;
  /** Start the move to files (not in safe mode). */
  move: boolean;
  /** What a run needs, so "send comments to an agent" can start one (NK2a). */
  runs?: RunStore;
  worker?: Pick<RunWorker, 'kick'>;
  registry?: ModelRegistry;
  /** NK2b: Memory's door for "Propose as memory" (it can only make a proposal). */
  memory?: Pick<MemoryService, 'consider'>;
}

/**
 * Start a run in a notebook with a task: a new thread there, one message, the same startTurn the composer uses.
 * The model is the one named, else the thread's own choice (the default route).
 */
export function taskStarter(d: {
  workspaceId: string;
  threads: ThreadRepo;
  runs: RunStore;
  worker: Pick<RunWorker, 'kick'>;
  registry: ModelRegistry;
}): StartTask {
  return async ({ notebookId, title, text, model }) => {
    const thread = await d.threads.createThread({
      id: `thr_${ulid()}`,
      workspace_id: d.workspaceId,
      title,
      notebook_id: notebookId,
      settings: { model: model ?? null },
    });
    const started = await startTurn(
      { repo: d.threads, runs: d.runs, worker: d.worker, registry: d.registry },
      {
        thread,
        user: { parentId: null, parts: [{ type: 'text', text }] },
        ...(model && { model }),
        provenanceExtra: { note_comments: true },
      },
    );
    return { run_id: started.run_id, thread_id: thread.id };
  };
}

/**
 * NK2b: tell the automations a note changed. A change an automation made itself (its own write to a note, or a run
 * an automation started) is marked, and the event is dropped: an automation never starts itself or a chain.
 */
export async function noteChanged(
  sql: Sql,
  e: { note_id: string; notebook_id: string; actor: { kind: string; run_id?: string | null } },
  emit: (e: AutomationEventIn) => Promise<void> = emitAutomationEvent,
): Promise<void> {
  try {
    let fromAutomation = inAutomationWrite();
    if (!fromAutomation && e.actor.kind === 'agent' && e.actor.run_id) {
      const r = await sql`select parent_run_id from core.runs where id = ${e.actor.run_id}`;
      fromAutomation = r.length > 0 && r[0]?.parent_run_id != null;
    }
    await emit({ event: 'note_changed', notebook_id: e.notebook_id, from_automation: fromAutomation });
  } catch (err) {
    log.warn({ err }, 'a note change could not be told to the automations');
  }
}

export function wireNotes(d: NotesWiringDeps) {
  const inner = new PgNotebookRepo(d.sql, {
    webDefault: () => d.config.factcheck?.web_search !== false,
    slugTaken: async (slug) => (await d.memory()?.exists(`PROJECTS/${slug}.md`)) === true,
  });
  const git = new NotesGit({
    root: resolve(d.dataDir, 'notes'),
    author: { name: d.env.ANCILE_MEMORY_AUTHOR_NAME, email: d.env.ANCILE_MEMORY_AUTHOR_EMAIL },
  });
  const isPrivate = (id: string) => d.scopeStore.isPrivate(id).catch(() => true);
  const service = new NotesService({
    git,
    index: new PgNoteIndex(d.sql),
    rows: inner,
    workspaceId: d.owner.workspaceId,
    isPrivate,
    // NK2b: "a note in this notebook changed" starts the automations that listen for it (after their quiet minute).
    onChanged: (e) => void noteChanged(d.sql, e),
  });
  let threads: NotesBind['threads'] | undefined;
  const reads = new NotesReads(service, {
    // A thread's name is read live, and only for a reader who may see its notebook. Other kinds have no lookup yet.
    names: async (kind, id, viewer) => {
      if (kind !== 'thread') return null;
      const t = await threads?.getThread(id);
      if (!t || t.workspace_id !== d.owner.workspaceId) return null;
      if (t.notebook_id && t.notebook_id !== viewer.notebookId && (await isPrivate(t.notebook_id)))
        return null;
      return t.title;
    },
  });
  const conv = new NoteConversation(service, reads);
  const move = new NotesMove(service);
  const timeline = new NoteTimeline(service, reads);
  const noteMemory = new NoteMemory({
    svc: service,
    reads,
    notebook: async (id) => {
      const n = await inner.get(id);
      return n ? { id: n.id, slug: n.slug, title: n.title } : null;
    },
  });
  const notebooks = new FilesNotebookRepo(inner, service);

  /** Which model and persona a run is, for the commit: best effort, from the answer being written. */
  const agent = async (runId: string | undefined) => {
    if (!runId) return { name: null, model: null };
    const [m] = await d.sql<{ model: string | null }[]>`
      select coalesce(model_id, requested_model_id) as model from core.messages
      where run_id = ${runId} and role = 'assistant' order by created_at desc limit 1`;
    return { name: null, model: m?.model ?? null };
  };

  // NK2b: a notebook's notes are passages a turn can read (the search the conductor makes, plus the notes).
  const noteSource = new NotesSource({ svc: service });

  return {
    notebooks,
    service,
    move,
    reads,
    /** NK2b: wrap the search a turn makes so a notebook's notes are read as passages too. */
    retriever: (inner: Retriever) => notesRetriever(inner, noteSource),
    /** NK2b: the citation check, for note paragraphs as well as sources. */
    integrity: (inner: SourceIntegrity | undefined) => notesIntegrity(inner, noteSource),
    noteSource,
    /** The notes routes beyond the list and the editor (briefing, history, comments, suggestions, storage). */
    routes: noteRoutes({ svc: service, reads, conv, move, timeline, memory: noteMemory }),
    conv,
    timeline,
    /** What Ancile's MCP server serves: note search, read and suggest. */
    mcp: { reads, conv },
    /** Register the verbs, and move the notes to files (once, in the background). */
    bind(b: NotesBind) {
      threads = b.threads;
      const memory = b.memory;
      if (memory) noteMemory.consider = (c, o) => memory.consider(c, o);
      // NK2a: comments sent to an agent are one thread in the notebook with one message: the task.
      if (b.runs && b.worker && b.registry)
        conv.startTask = taskStarter({
          workspaceId: d.owner.workspaceId,
          threads: b.threads,
          runs: b.runs,
          worker: b.worker,
          registry: b.registry,
        });
      for (const t of noteTools({ svc: service, reads, conv, agent }))
        b.tools.register(t, overrideFor(b.overrides ?? d.config.tools?.tools, t.action));
      if (b.move)
        void move.ensure().catch((err: unknown) => log.error({ err }, 'notes could not be moved to files'));
    },
  };
}

export type NotesKit = ReturnType<typeof wireNotes>;
