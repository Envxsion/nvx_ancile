/**
 * ------------------------------------------------------------------
 *  Title    |  Undo test harness
 *  Ref      |  spec LB5 (tests)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A temp project folder, an UndoService over a temp data
 *           |  folder, and small helpers that play an engine: a step is
 *           |  "begin, change the disk the way a tool would, step".
 *  How      |  Every test makes its own folders and deletes them.
 * ------------------------------------------------------------------
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type RunInfo, UndoService } from '../../src/undo/service';

export interface Harness {
  root: string;
  folder: string;
  svc: UndoService;
  infos: Record<string, RunInfo>;
  put(rel: string, data: string | Buffer): void;
  read(rel: string): Buffer;
  del(rel: string): void;
  mv(from: string, to: string): void;
  /** The tree of the folder as it is now. */
  tree(): Promise<string>;
  /** The tree a checkpoint holds. */
  treeAt(commit: string): Promise<string>;
  /** Play a step: baseline if needed, change the disk, checkpoint. Returns the tree after it. */
  step(run: string, call: string, change: () => void | Promise<void>, tool?: string): Promise<string>;
  /** Tell the service which run answers which message. */
  runFor(run: string, message: string, thread?: string): void;
  /** Freeze the service's clock at a time (ms), or null to let it tick again. */
  setNow(ms: number | null): void;
  cleanup(): void;
}

export function harness(opts: { diskLevel?: () => 'ok' | 'paused' } = {}): Harness {
  const root = mkdtempSync(join(tmpdir(), 'undo-svc-'));
  const folder = join(root, 'project');
  mkdirSync(folder, { recursive: true });
  const infos: Record<string, RunInfo> = {};
  let clock = Date.now() - 60_000;
  let frozen: number | null = null;
  const svc = new UndoService({
    root: join(root, 'data', 'undo'),
    runInfo: async (id) => infos[id] ?? null,
    now: () => {
      if (frozen !== null) return frozen;
      clock += 1_000;
      return clock;
    },
    ...(opts.diskLevel && { diskLevel: opts.diskLevel }),
  });
  const abs = (rel: string) => join(folder, ...rel.split('/'));
  const h: Harness = {
    root,
    folder,
    svc,
    infos,
    put(rel, data) {
      mkdirSync(join(abs(rel), '..'), { recursive: true });
      writeFileSync(abs(rel), data);
    },
    read: (rel) => readFileSync(abs(rel)),
    del: (rel) => rmSync(abs(rel), { recursive: true, force: true }),
    mv(from, to) {
      mkdirSync(join(abs(to), '..'), { recursive: true });
      renameSync(abs(from), abs(to));
    },
    async tree() {
      return (await (await svc.openStore(folder)).currentTree()).tree;
    },
    async treeAt(commit) {
      return (await svc.openStore(folder)).treeOf(commit);
    },
    async step(run, call, change, tool = 'fs_write') {
      await svc.begin({ runId: run, folder, engine: 'builtin' });
      await change();
      await svc.step({ runId: run, folder, call, tool, engine: 'builtin' });
      return h.tree();
    },
    runFor(run, message, thread = 'thr_1') {
      infos[run] = {
        threadId: thread,
        userMessageId: message,
        answerMessageId: `${message}_a`,
        engine: 'builtin',
        model: 'fake/model',
      };
    },
    setNow(ms) {
      frozen = ms;
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
  return h;
}

/** Run the person's own git in a folder, with a fixed identity, never touching global settings. */
export function git(cwd: string, ...args: string[]): string {
  const r = spawnSync(
    'git',
    ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8' },
  );
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
