/**
 * ------------------------------------------------------------------
 *  Title    |  Lab undo, on the shadow store
 *  Ref      |  spec LB5 (item 8) · HO2c
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The lab's routes still answer the Cockpit (diff, undo,
 *           |  undo-file) but read the shadow store: there is no 50 MB
 *           |  cap and no "last run only". A run still working cannot
 *           |  be undone. Undo of a file is recorded in the task state
 *           |  as reverted, with the bytes it was put back to.
 * ------------------------------------------------------------------
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { type LabCheckpoint, labPlace } from '../../src/lab/handler';
import { labRoutes } from '../../src/lab/routes';
import { errorHandler } from '../../src/obs/errors';
import type { RunRecord } from '../../src/runs/engine';
import { MemoryRunStore } from '../../src/runs/store';
import { LabFileMirror } from '../../src/taskstate/files';
import { hashContent, TaskRecorder } from '../../src/taskstate/recorder';
import { MemoryTaskBackend, TaskStateLog } from '../../src/taskstate/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { ToolRegistry } from '../../src/tools/registry';
import { wireUndo } from '../../src/undo/wire';

let root = '';
afterEach(async () => rm(root, { recursive: true, force: true }));
const WS = 'wsp_1';

async function setup() {
  root = await mkdtemp(join(tmpdir(), 'lab-undo-'));
  const repo = new MemoryThreadRepo();
  const runs = new MemoryRunStore();
  const log = new TaskStateLog(new MemoryTaskBackend());
  const recorder = new TaskRecorder(log, async (runId) => ({
    runId,
    threadId: 'thr_1',
    notebookId: null,
    private: false,
    baseRunId: null,
    title: 'Lab',
  }));
  const labFiles = new LabFileMirror(recorder);
  const undo = wireUndo({
    dataDir: join(root, 'data'),
    tools: new ToolRegistry(),
    workspace: { dir: join(root, 'ws') },
    hostGuard: { guard: { diskLevel: () => 'ok' } },
    runStore: runs,
    threads: repo,
    labFiles,
  });
  const deps = {
    engine: null,
    repo,
    runs,
    worker: { kick: () => undefined },
    workspaceId: WS,
    workspaceDir: join(root, 'ws'),
    workspaceRoot: '/workspace',
    undo,
  };
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.route('/', labRoutes(deps));
  const thread = await repo.createThread({ id: 'thr_1', workspace_id: WS });
  const lab = labPlace(deps, thread.id).realDir;
  await mkdir(lab, { recursive: true });

  /** A lab run: its baseline is taken now, `change` plays what the engine does, then it finishes. */
  const labRun = async (
    id: string,
    change: () => Promise<void>,
    status: 'succeeded' | 'running' = 'succeeded',
  ) => {
    const messageId = `msg_${id}`;
    await repo.insertMessage({
      id: messageId,
      thread_id: thread.id,
      parent_id: null,
      role: 'assistant',
      parts: [],
      status: 'complete',
      trace_id: 't'.repeat(32),
    });
    const cp: LabCheckpoint = {
      v: 1,
      threadId: thread.id,
      workspaceId: WS,
      messageId,
      prompt: 'x',
      sessionId: 'ses_1',
      promptMessageId: null,
    };
    const run = await runs.create({
      id,
      kind: 'agent',
      traceId: 't'.repeat(32),
      threadId: thread.id,
      messageId,
      checkpoint: cp,
    });
    await undo.lab.begin(id, lab);
    await change();
    await undo.lab.onStep({ runId: id, folder: lab, call: `${id}_c1`, tool: 'edit', input: {} });
    if (status === 'succeeded')
      await runs.save({ ...run, status: 'succeeded' } as RunRecord, { status: 'queued' });
  };
  const post = async (path: string, body: unknown = {}) => {
    const res = await app.request(path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });
    // biome-ignore lint/suspicious/noExplicitAny: a test reads whatever the route said
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  return { repo, runs, lab, labRun, post, app, log, labFiles };
}

describe('lab undo', () => {
  it('puts the files back, and says so when asked a second time', async () => {
    const t = await setup();
    await writeFile(join(t.lab, 'a.md'), 'before');
    await t.labRun('run_1', async () => {
      await writeFile(join(t.lab, 'a.md'), 'after');
      await writeFile(join(t.lab, 'new.md'), 'created');
    });
    const diff = (await (await t.app.request('/runs/run_1/diff')).json()) as {
      items: { file: string }[];
      undo: boolean;
    };
    expect(diff.undo).toBe(true);
    expect(diff.items.map((i) => i.file).sort()).toEqual(['a.md', 'new.md']);

    const first = await t.post('/runs/run_1/undo');
    expect(first.status).toBe(200);
    expect(first.body.undone).toBe(true);
    expect(first.body.counts).toMatchObject({ put_back: 1, removed: 1 });
    expect(await readFile(join(t.lab, 'a.md'), 'utf8')).toBe('before');
    const again = await t.post('/runs/run_1/undo');
    expect(again.body.undone).toBe(false);
    expect(again.body.state).toBe('nothing');

    // Redo returns what the undo took away.
    const redo = await t.post(`/undo/${first.body.undo_id}/redo`);
    expect(redo.body.state).toBe('done');
    expect(await readFile(join(t.lab, 'a.md'), 'utf8')).toBe('after');
  });

  it('is not limited to the last lab run, nor to a folder under 50 MB', async () => {
    const t = await setup();
    await writeFile(join(t.lab, 'a.md'), 'zero');
    await writeFile(join(t.lab, 'big.bin'), Buffer.alloc(60 * 1024 * 1024, 1));
    await t.labRun('run_1', () => writeFile(join(t.lab, 'a.md'), 'one'));
    await t.labRun('run_2', () => writeFile(join(t.lab, 'b.md'), 'two'));
    const r = await t.post('/runs/run_1/undo');
    expect(r.status).toBe(200);
    expect(r.body.undone).toBe(true);
    expect(await readFile(join(t.lab, 'a.md'), 'utf8')).toBe('zero');
    expect(await readFile(join(t.lab, 'b.md'), 'utf8')).toBe('two');
  });

  it('refuses while the run is still working', async () => {
    const t = await setup();
    await t.labRun('run_1', () => writeFile(join(t.lab, 'a.md'), 'x'), 'running');
    const r = await t.post('/runs/run_1/undo');
    expect(r.status).toBe(409);
    expect(r.body.error?.code).toBe('run.already_running');
  });

  it('puts one file back and records it as reverted with the bytes it was put back to', async () => {
    const t = await setup();
    await writeFile(join(t.lab, 'a.md'), 'before');
    await writeFile(join(t.lab, 'b.md'), 'bee');
    await t.labRun('run_1', async () => {
      await writeFile(join(t.lab, 'a.md'), 'after');
      await writeFile(join(t.lab, 'b.md'), 'bee, edited');
    });
    const r = await t.post('/runs/run_1/undo-file', { path: 'a.md' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ run_id: 'run_1', path: 'a.md', result: 'restored' });
    expect(await readFile(join(t.lab, 'a.md'), 'utf8')).toBe('before');
    expect(await readFile(join(t.lab, 'b.md'), 'utf8')).toBe('bee, edited');
    const files = (await t.log.get('run_1'))?.state.files ?? [];
    expect(files.find((f) => f.path === 'a.md')).toMatchObject({
      status: 'reverted',
      hash_after: hashContent('before'),
    });
    expect((await t.post('/runs/run_1/undo-file', { path: 'nope.md' })).status).toBe(404);
  });
});
