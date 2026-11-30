/**
 * ------------------------------------------------------------------
 *  Title    |  Reverted files, the recorded environment, summaries
 *  Ref      |  spec RL1 (3.7, 3.8, 7) · HO2c
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A Claude Code checkpoint rewind is recorded as reverted
 *           |  with the hash the file has now (a path outside the
 *           |  folder is not recorded). The environment of a run is
 *           |  written once and again only when it changed. The
 *           |  finest summary that fits a window is the one a handover
 *           |  reports, and the branch you came from is the one a
 *           |  merge keeps.
 * ------------------------------------------------------------------
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EnvCapture, type EnvFacts } from '../../src/taskstate/env';
import { ToolFileMirror } from '../../src/taskstate/files';
import { pickSummary, type SummarySource } from '../../src/taskstate/handover';
import { hashContent, TaskRecorder } from '../../src/taskstate/recorder';
import { MemoryTaskBackend, TaskStateLog } from '../../src/taskstate/store';
import { cameFrom } from '../../src/threads/merge';
import type { TreeRecord } from '../../src/threads/repo';

let dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
  dirs = [];
});
const tmp = async () => {
  const d = await mkdtemp(join(tmpdir(), 'ancile-rev-'));
  dirs.push(d);
  return d;
};

function setup() {
  const log = new TaskStateLog(new MemoryTaskBackend());
  const recorder = new TaskRecorder(log, async (runId) => ({
    runId,
    threadId: 'thr_1',
    notebookId: null,
    private: false,
    baseRunId: null,
    title: 'Work',
  }));
  return { log, recorder };
}

describe('a Claude Code checkpoint rewind', () => {
  it('is recorded as reverted with the bytes the file has now, for files inside the folder only', async () => {
    const cwd = await tmp();
    const other = await tmp();
    await mkdir(join(cwd, 'src'), { recursive: true });
    await writeFile(join(cwd, 'src', 'a.ts'), 'rewound bytes');
    await writeFile(join(other, 'x.ts'), 'not ours');
    const { log, recorder } = setup();
    const m = new ToolFileMirror(recorder);
    // The run edited it first.
    const e = {
      runId: 'run_1',
      callId: 'c1',
      tool: 'Edit',
      input: { file_path: join(cwd, 'src', 'a.ts') },
      cwd,
    };
    await writeFile(join(cwd, 'src', 'a.ts'), 'edited bytes');
    await m.allowed(e);
    await m.done({ ...e, ok: true });
    expect((await log.get('run_1'))?.state.files[0]?.status).toBe('applied');
    // Then Claude Code rewound the files to an earlier prompt.
    await writeFile(join(cwd, 'src', 'a.ts'), 'rewound bytes');
    const n = await m.rewound({
      runId: 'run_1',
      cwd,
      paths: [join(cwd, 'src', 'a.ts'), join(other, 'x.ts'), '../escape.ts'],
    });
    expect(n).toBe(1);
    const files = (await log.get('run_1'))?.state.files ?? [];
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      path: 'src/a.ts',
      status: 'reverted',
      hash_after: hashContent('rewound bytes'),
    });
  });
});

describe('the recorded environment', () => {
  const facts = (over: Partial<EnvFacts> = {}): EnvFacts => ({
    folderPath: 'C:/work/app',
    gitRoot: null,
    engine: 'claude_code',
    engineVersion: '2.1.0',
    models: ['claude-haiku'],
    ...over,
  });

  it('writes the environment once per run and again only when it changed', async () => {
    const { log, recorder } = setup();
    let now = facts();
    let reads = 0;
    const cap = new EnvCapture({
      recorder,
      current: async (id) => (await log.get(id))?.state.env ?? null,
      read: async () => {
        reads++;
        return now;
      },
    });
    await cap.capture('run_1');
    await cap.capture('run_1');
    await cap.capture('run_1');
    // Read once; the later steps of the run cost nothing.
    expect(reads).toBe(1);
    expect((await log.events('run_1')).filter((e) => e.body.kind === 'env.recorded')).toHaveLength(1);
    expect((await log.get('run_1'))?.state.env).toMatchObject({
      folder_path: 'C:/work/app',
      engine: 'claude_code',
      engine_version: '2.1.0',
      models: ['claude-haiku'],
    });
    // The models it used are known when it settles: written again, because they changed.
    now = facts({ models: ['claude-haiku', 'claude-sonnet'] });
    await cap.capture('run_1', { again: true });
    await cap.capture('run_1', { again: true });
    expect((await log.events('run_1')).filter((e) => e.body.kind === 'env.recorded')).toHaveLength(2);
    expect((await log.get('run_1'))?.state.env?.models).toEqual(['claude-haiku', 'claude-sonnet']);
  });

  it('never stops a run when it cannot read the world', async () => {
    const { recorder } = setup();
    const cap = new EnvCapture({
      recorder,
      current: async () => null,
      read: async () => {
        throw new Error('the database is busy');
      },
    });
    await expect(cap.capture('run_1')).resolves.toBeUndefined();
  });
});

describe('the summary a handover reports', () => {
  const src = (rows: Awaited<ReturnType<SummarySource['summaries']>>, ids: string[]): SummarySource => ({
    summaries: async () => rows,
    pathIds: async () => ids,
  });
  const row = (upto: string, level: 'page' | 'paragraph' | 'line', tokens: number, kind = 'compaction') => ({
    upto_message_id: upto,
    level,
    tokens,
    content: `${level} of ${upto}`,
    kind,
  });
  const ids = ['m1', 'm2', 'm3', 'm4'];

  it('takes the finest size of the newest cut on the path that fits the window', async () => {
    const rows = [
      row('m1', 'page', 1500),
      row('m3', 'page', 1500),
      row('m3', 'paragraph', 400),
      row('m3', 'line', 80),
      row('mX', 'page', 100), // not on this path
      row('m3', 'page', 10, 'tldr'),
    ];
    // A big window reads the page.
    expect(await pickSummary(src(rows, ids), 't', null, 200_000, 1_500)).toMatchObject({ level: 'page' });
    // A small window (a quarter of it, less the state) reads the paragraph, then the line.
    expect(await pickSummary(src(rows, ids), 't', null, 5_000, 700)).toMatchObject({ level: 'paragraph' });
    expect(await pickSummary(src(rows, ids), 't', null, 2_000, 400)).toMatchObject({ level: 'line' });
    // The newest cut on the path wins, not the oldest.
    expect((await pickSummary(src(rows, ids), 't', null, 200_000, 0))?.text).toBe('page of m3');
  });

  it('is null when nothing on the path was summarised', async () => {
    expect(await pickSummary(src([row('mX', 'page', 100)], ids), 't', null, 8_000, 0)).toBeNull();
    expect(await pickSummary(src([], ids), 't', null, 8_000, 0)).toBeNull();
  });
});

describe('the branch you came from', () => {
  const node = (id: string, parent: string | null) =>
    ({ id, parentId: parent, parent_id: parent }) as unknown as TreeRecord;
  const tree = [
    node('r', null),
    node('s', 'r'),
    node('a1', 's'),
    node('a2', 'a1'),
    node('b1', 's'),
    node('b2', 'b1'),
  ];
  const byId = new Map(tree.map((m) => [m.id, m] as const));
  const path = (id: string) => {
    const out: TreeRecord[] = [];
    for (let cur: string | null = id; cur; cur = byId.get(cur)?.parentId ?? null)
      out.unshift(byId.get(cur) as TreeRecord);
    return out;
  };

  it('is the side that shares more of the open path, whichever side it is', () => {
    expect(cameFrom(byId, 'a2', path('a2'), path('b2'))).toBe('a');
    expect(cameFrom(byId, 'b2', path('a2'), path('b2'))).toBe('b');
    // The same heads the other way round.
    expect(cameFrom(byId, 'b2', path('b2'), path('a2'))).toBe('a');
    // Open on a message in the middle of one branch.
    expect(cameFrom(byId, 'b1', path('a2'), path('b2'))).toBe('b');
  });

  it('falls back to A when there is no open path to read', () => {
    expect(cameFrom(byId, null, path('a2'), path('b2'))).toBe('a');
    expect(cameFrom(byId, 'gone', path('a2'), path('b2'))).toBe('a');
  });
});
