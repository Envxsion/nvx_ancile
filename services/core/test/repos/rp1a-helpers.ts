/**
 * ------------------------------------------------------------------
 *  Title    |  RP1a test helpers
 *  Ref      |  RP1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A real git repository in a temporary folder, a bare
 *           |  temporary remote, and a second clone that plays "someone
 *           |  else", for the repository workspace tests.
 *  How      |  Real git through execFileSync, never the person's own
 *           |  repositories and never the network.
 * ------------------------------------------------------------------
 */

import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Hono } from 'hono';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import { GhCliClient, type Runner } from '../../src/repos/github';
import { repoRoutes } from '../../src/repos/routes';
import { RepoService } from '../../src/repos/service';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';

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

export interface Fixture {
  dir: string;
  work: string;
  remote: string;
  repos: RepoService;
  /** The repository id once `add()` has run. */
  id: string;
  add(): Promise<string>;
  /** A second clone of the remote, as "someone else", with its own commit helper. */
  other(): Promise<{
    dir: string;
    commit(file: string, text: string, message: string): Promise<void>;
    push(): void;
  }>;
  write(file: string, text: string): Promise<void>;
  commit(file: string, text: string, message: string): Promise<void>;
  app(): Hono<AppEnv>;
  cleanup(): Promise<void>;
}

type ServiceDeps = ConstructorParameters<typeof RepoService>[0];

export async function fixture(
  opts: { settings?: MemorySettings; deps?: Partial<ServiceDeps> } = {},
): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), 'ancile-rp1a-'));
  const remote = join(dir, 'remote.git');
  const work = join(dir, 'work');
  execFileSync('git', ['init', '--bare', '-q', '-b', 'main', remote]);
  execFileSync('git', ['init', '-q', '-b', 'main', work]);
  sh(work, 'config', 'user.name', 'Test');
  sh(work, 'config', 'user.email', 'test@example.com');
  sh(work, 'config', 'core.autocrlf', 'false');
  await writeFile(join(work, 'README.md'), '# Hello\n');
  sh(work, 'add', '.');
  sh(work, 'commit', '-q', '-m', 'feat: first');
  sh(work, 'remote', 'add', 'origin', remote);
  const repos = new RepoService({ settings: opts.settings ?? new MemorySettings(), pollMs: 0, ...opts.deps });
  const fx: Fixture = {
    dir,
    work,
    remote,
    repos,
    id: '',
    async add() {
      fx.id = (await repos.add(work)).id;
      return fx.id;
    },
    async other() {
      const o = join(dir, `other-${Math.random().toString(36).slice(2, 7)}`);
      execFileSync('git', ['clone', '-q', remote, o]);
      sh(o, 'config', 'user.name', 'O');
      sh(o, 'config', 'user.email', 'o@example.com');
      sh(o, 'config', 'core.autocrlf', 'false');
      return {
        dir: o,
        async commit(file, text, message) {
          await mkdir(dirname(join(o, file)), { recursive: true });
          await writeFile(join(o, file), text);
          sh(o, 'add', '.');
          sh(o, 'commit', '-q', '-m', message);
        },
        push() {
          sh(o, 'push', '-q');
        },
      };
    },
    async write(file, text) {
      await mkdir(dirname(join(work, file)), { recursive: true });
      await writeFile(join(work, file), text);
    },
    async commit(file, text, message) {
      await fx.write(file, text);
      sh(work, 'add', '.');
      sh(work, 'commit', '-q', '-m', message);
    },
    app() {
      const a = new Hono<AppEnv>();
      a.onError(errorHandler);
      const fakeRun: Runner = async () => ({ code: 127, stdout: '', stderr: '', truncated: false });
      a.route(
        '/',
        repoRoutes({
          repos,
          github: new GhCliClient(fakeRun),
          secrets: new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64'))),
          run: fakeRun,
        }),
      );
      return a;
    },
    async cleanup() {
      repos.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
  return fx;
}

export const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
