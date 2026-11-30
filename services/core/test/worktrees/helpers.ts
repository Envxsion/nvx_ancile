/**
 * ------------------------------------------------------------------
 *  Title    |  RP2a test helpers
 *  Ref      |  RP2a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A real git project in a temporary folder, a data folder
 *           |  beside it, and a worktree service wired to fakes for
 *           |  the three things that are not git: which runs are
 *           |  live, the gate, and the command runner.
 *  How      |  Real git through execFileSync; never the person's own
 *           |  repositories and never the network.
 * ------------------------------------------------------------------
 */

import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Hono } from 'hono';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import { worktreeRoutes } from '../../src/worktrees/routes';
import { type WorktreeDeps, WorktreeService } from '../../src/worktrees/service';

export const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });

let template: Promise<string> | null = null;

/**
 * The project every git fixture starts from (`main` with one commit), made once per test process and copied for each
 * test: on Windows each git call is a process start of about 120 ms, and six of them per test added up.
 */
function firstCommit(): Promise<string> {
  template ??= (async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'ancile-rp2a-first-')));
    process.once('exit', () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
    execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    sh(dir, 'config', 'user.name', 'Test');
    sh(dir, 'config', 'user.email', 'test@example.com');
    sh(dir, 'config', 'core.autocrlf', 'false');
    await writeFile(join(dir, '.gitignore'), 'node_modules/\n.env.local\n');
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n');
    await writeFile(join(dir, 'b.txt'), 'b\n');
    sh(dir, 'add', '.');
    sh(dir, 'commit', '-q', '-m', 'first');
    return dir;
  })();
  return template;
}

export type RunState = 'live' | 'completed' | 'ended' | 'unknown';

export interface Fixture {
  root: string;
  /** The project: a git repository on `main`. */
  work: string;
  data: string;
  runs: Map<string, RunState>;
  gateCalls: { command: string; cwd: string; confirmed: boolean }[];
  gateAnswer: { outcome: 'allow' | 'ask' | 'deny'; reason?: string };
  commands: { command: string; cwd: string }[];
  checkpoints: { folder: string; runId: string }[];
  service: WorktreeService;
  write(file: string, text: string): Promise<void>;
  read(file: string): Promise<string>;
  commit(file: string, text: string, message: string): Promise<void>;
  /** A project folder without git, with a few files. */
  plain(): Promise<string>;
  app(): Hono<AppEnv>;
  cleanup(): Promise<void>;
}

export async function fixture(
  opts: { deps?: Partial<WorktreeDeps>; noGit?: boolean } = {},
): Promise<Fixture> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ancile-rp2a-')));
  const work = join(root, 'work');
  const data = join(root, 'data');
  await mkdir(work, { recursive: true });
  await mkdir(data, { recursive: true });
  if (!opts.noGit) await cp(await firstCommit(), work, { recursive: true });
  const runs = new Map<string, RunState>();
  const fx: Fixture = {
    root,
    work,
    data,
    runs,
    gateCalls: [],
    gateAnswer: { outcome: 'allow' },
    commands: [],
    checkpoints: [],
    service: undefined as never,
    async write(file, text) {
      await mkdir(dirname(join(work, file)), { recursive: true });
      await writeFile(join(work, file), text);
    },
    read: (file) => readFile(join(work, file), 'utf8'),
    async commit(file, text, message) {
      await fx.write(file, text);
      sh(work, 'add', '-A');
      sh(work, 'commit', '-q', '-m', message);
    },
    async plain() {
      const dir = join(root, 'plain');
      await mkdir(join(dir, 'src'), { recursive: true });
      await writeFile(join(dir, 'src', 'app.txt'), 'app\n');
      await writeFile(join(dir, 'notes.txt'), 'notes\n');
      return dir;
    },
    app() {
      const app = new Hono<AppEnv>();
      app.route('/', worktreeRoutes({ service: fx.service }));
      app.onError(errorHandler);
      return app;
    },
    cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 3 }),
  };
  fx.service = new WorktreeService({
    dataDir: data,
    runState: async (id) => runs.get(id) ?? 'unknown',
    gate: async (c) => {
      fx.gateCalls.push({ command: c.command, cwd: c.cwd, confirmed: c.confirmed });
      return fx.gateAnswer;
    },
    runCommand: async (c) => {
      fx.commands.push({ command: c.command, cwd: c.cwd });
      return { code: 0, output: 'ok' };
    },
    checkpoint: async (c) => void fx.checkpoints.push({ folder: c.folder, runId: c.runId }),
    modelOf: async () => 'anthropic/claude-test',
    graceMs: 0,
    ...opts.deps,
  });
  return fx;
}

export const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
