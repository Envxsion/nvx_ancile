/**
 * Test support for NK1a: a real notes repository in a temp folder (real git), the in-memory notebook rows
 * and index, the service, and the routes the Cockpit calls.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Hono } from 'hono';
import type { KnowledgeClient } from '../../src/knowledge/client';
import { MemoryNotebookRepo, type NotebookRepo } from '../../src/notebooks/repo';
import { notebookRoutes } from '../../src/notebooks/routes';
import { NoteConversation } from '../../src/notes/conversation';
import { FilesNotebookRepo } from '../../src/notes/files-repo';
import { NotesGit } from '../../src/notes/git';
import { NotesMove } from '../../src/notes/move';
import { NotesReads } from '../../src/notes/reads';
import { noteRoutes } from '../../src/notes/routes';
import { NotesService } from '../../src/notes/service';
import { MemoryNoteIndex } from '../../src/notes/store';
import { NoteTimeline } from '../../src/notes/timeline';
import { noteTools } from '../../src/notes/tools';
import { errorHandler } from '../../src/obs/errors';
import { MemoryThreadRepo } from '../../src/threads/repo';
import type { ToolSpec } from '../../src/tools/registry';

const run = promisify(execFile);

export const WS = 'wsp_test';

export interface Rig {
  dir: string;
  git: NotesGit;
  inner: MemoryNotebookRepo;
  index: MemoryNoteIndex;
  svc: NotesService;
  move: NotesMove;
  reads: NotesReads;
  conv: NoteConversation;
  timeline: NoteTimeline;
  /** Tasks the comments were sent as (what startTask was asked to run). */
  tasks: { notebookId: string; title: string; text: string; model?: string | null }[];
  /** The note verbs, as the registry holds them. */
  tools: Map<string, ToolSpec>;
  /** The repository the routes use: notes as files. */
  repo: FilesNotebookRepo;
  app: Hono;
  /** Private notebooks, by id. */
  priv: Set<string>;
  /** A real git call in the notes folder. */
  gitRun: (...args: string[]) => Promise<string>;
  /** Notebook ids and names make a note with the person's own hand: the route. */
  call: (method: string, path: string, body?: unknown) => Promise<Response>;
  cleanup: () => Promise<void>;
}

const noKn: KnowledgeClient = {
  get: async () => ({}) as never,
  post: async () => ({}) as never,
  put: async () => ({}) as never,
  patch: async () => ({}) as never,
  del: async () => undefined,
  stream: async () => new Response('{}'),
};

/** `files: false` builds the rig before the move (notes still rows), for the move-across tests. */
export async function rig(
  opts: { files?: boolean; notebooks?: { id: string; title: string }[] } = {},
): Promise<Rig> {
  const dir = await mkdtemp(join(tmpdir(), 'nk1a-'));
  const git = new NotesGit({
    root: join(dir, 'notes'),
    author: { name: 'Ancile Test', email: 'test@example.invalid' },
  });
  const inner = new MemoryNotebookRepo();
  for (const nb of opts.notebooks ?? [{ id: 'nbk_a', title: 'Alpha' }])
    await inner.create({ id: nb.id, workspace_id: WS, title: nb.title });
  const index = new MemoryNoteIndex(async () =>
    [...inner.noteMap.values()]
      .filter((n) => !n.deleted_at)
      .map((n) => ({ id: n.id, notebook_id: n.notebook_id, title: n.title, content_md: n.content_md })),
  );
  const priv = new Set<string>();
  const svc = new NotesService({
    git,
    index,
    rows: inner as NotebookRepo,
    workspaceId: WS,
    isPrivate: async (id) => priv.has(id),
  });
  if (opts.files !== false) await svc.setMode('files');
  const move = new NotesMove(svc);
  const reads = new NotesReads(svc, {});
  const conv = new NoteConversation(svc, reads);
  const timeline = new NoteTimeline(svc, reads);
  const tasks: Rig['tasks'] = [];
  conv.startTask = async (t) => {
    tasks.push(t);
    return { run_id: `run_task${tasks.length}`, thread_id: `thr_task${tasks.length}` };
  };
  const tools = new Map(
    noteTools({
      svc,
      reads,
      conv,
      agent: async () => ({ name: 'agent:coder', model: 'claude-test-1' }),
    }).map((t) => [t.name, t] as const),
  );
  const repo = new FilesNotebookRepo(inner, svc);
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/', noteRoutes({ svc, reads, conv, move, timeline }) as unknown as Hono);
  app.route(
    '/',
    notebookRoutes({
      workspaceId: WS,
      notebooks: repo,
      threads: new MemoryThreadRepo(),
      kn: noKn,
    }) as unknown as Hono,
  );
  return {
    dir,
    git,
    inner,
    index,
    svc,
    move,
    reads,
    conv,
    timeline,
    tasks,
    tools,
    repo,
    app,
    priv,
    gitRun: async (...args) => (await run('git', args, { cwd: git.root })).stdout,
    call: (method, path, body) =>
      Promise.resolve(
        app.request(path, {
          method,
          ...(body !== undefined && {
            body: JSON.stringify(body),
            headers: { 'content-type': 'application/json' },
          }),
        }),
      ),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

/** Every markdown file in the notes folder, as relative paths. */
export async function filesIn(r: Rig): Promise<string[]> {
  return r.git.files();
}

export async function readNoteFile(r: Rig, path: string): Promise<string> {
  return readFile(join(r.git.root, path), 'utf8');
}

export async function writeNoteFile(r: Rig, path: string, text: string): Promise<void> {
  await writeFile(join(r.git.root, path), text, 'utf8');
}

export async function listDir(r: Rig, rel = ''): Promise<string[]> {
  return readdir(join(r.git.root, rel));
}
