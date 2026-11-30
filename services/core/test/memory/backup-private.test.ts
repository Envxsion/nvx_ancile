/**
 * PF1: the memory backup never pushes what a private notebook taught memory. Real git: a memory
 * folder, a bare remote on disk, and the real backup job.
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scheduledJobs } from '../../src/automations/jobs';
import { MemoryObsStore } from '../../src/obs/store';

// Real git, spawned many times: slow on some machines.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const sh = promisify(execFile);
const ID = ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
const git = async (cwd: string, ...args: string[]) =>
  (await sh('git', [...ID, ...args], { cwd, maxBuffer: 16 * 1024 * 1024 })).stdout;

const SECRET = 'the grant budget is 480000';
const PRIVATE_LATER = 'the clinic address is 12 Elm Row';

let root: string;
let mem: string;
let remote: string;

const commit = async (path: string, text: string, msg: string) => {
  await mkdir(join(mem, path, '..'), { recursive: true });
  await writeFile(join(mem, path), text);
  await git(mem, 'add', '-A');
  await git(mem, 'commit', '-q', '-m', msg);
};

const job = (shareable: (() => Promise<readonly string[] | null>) | undefined) =>
  scheduledJobs({
    obs: new MemoryObsStore(),
    memoryDir: mem,
    memoryRemote: remote,
    ...(shareable && { memoryShareable: shareable }),
    retention: { logsDays: 1, spansDays: 1, runEventsDays: 1 },
  }).memory_backup as NonNullable<ReturnType<typeof scheduledJobs>['memory_backup']>;

const run = (shareable?: () => Promise<readonly string[] | null>) =>
  job(shareable)({}, new AbortController().signal, { id: 'memory_backup', title: 'Back up memory' });

/** Everything the remote holds: every commit's files and every diff. */
const remoteEverything = async () =>
  (await git(remote, 'log', '--all', '-p', '--no-color').catch(() => '')) +
  (await git(remote, 'log', '--all', '--name-only', '--format=%s').catch(() => ''));

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pf1-backup-'));
  mem = join(root, 'memory');
  remote = join(root, 'remote.git');
  await mkdir(mem, { recursive: true });
  await git(mem, 'init', '-q', '-b', 'main');
  await commit('USER.md', '- likes tea\n', 'user');
  await commit('PROJECTS/open.md', '- the open notebook decided on blue\n', 'open');
  await commit('PROJECTS/secret.md', `- ${SECRET}\n`, 'secret');
  await commit('PROJECTS/gone.md', '- a deleted notebook said purple\n', 'gone');
  await git(mem, 'rm', '-q', 'PROJECTS/gone.md');
  await git(mem, 'commit', '-q', '-m', 'notebook deleted');
  await mkdir(remote, { recursive: true });
  await git(remote, 'init', '-q', '--bare', '-b', 'main');
});
afterEach(async () => rm(root, { recursive: true, force: true }));

describe('memory backup and private notebooks', () => {
  it('pushes everything else and none of a private (or deleted) notebook’s memory, in any commit', async () => {
    const r = await run(async () => ['PROJECTS/open.md']);
    expect(r).toMatchObject({ status: 'succeeded' });
    expect(String((r as { detail: string }).detail)).toMatch(/without the private notebooks/);

    const all = await remoteEverything();
    expect(all).toContain('likes tea');
    expect(all).toContain('decided on blue');
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain('purple');
    expect(all).not.toContain('secret.md');
    expect(all).not.toContain('gone.md');

    // The memory folder keeps all of it.
    expect(await git(mem, 'log', '--all', '-p')).toContain(SECRET);
    expect(await git(mem, 'ls-files')).toContain('PROJECTS/secret.md');
  });

  it('keeps adding to the same history: the next push is a plain fast-forward, with a later private edit left out', async () => {
    await run(async () => ['PROJECTS/open.md']);
    const first = (await git(remote, 'rev-parse', 'main')).trim();
    await commit('PROJECTS/secret.md', `- ${SECRET}\n- ${PRIVATE_LATER}\n`, 'secret again');
    await commit('USER.md', '- likes tea\n- prefers mornings\n', 'user again');
    expect((await run(async () => ['PROJECTS/open.md'])).status).toBe('succeeded');

    expect(
      await git(remote, 'merge-base', '--is-ancestor', first, 'main').then(
        () => 'yes',
        () => 'no',
      ),
    ).toBe('yes');
    const all = await remoteEverything();
    expect(all).toContain('prefers mornings');
    expect(all).not.toContain(PRIVATE_LATER);
  });

  it('a notebook that stops being private cannot be added back to a remote cleaned of it, and nothing is forced', async () => {
    await run(async () => ['PROJECTS/open.md']);
    // Made public: the history on the remote was cleaned, so adding it back is not a fast-forward and is said plainly.
    const err = await run(async () => ['PROJECTS/open.md', 'PROJECTS/secret.md']).catch(
      (e: unknown) => e as Error,
    );
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/Nothing was forced/);
  });

  it('pushes the plain history when no notebook is private', async () => {
    const r = await run(async () => ['PROJECTS/open.md', 'PROJECTS/secret.md', 'PROJECTS/gone.md']);
    expect(r).toMatchObject({ status: 'succeeded', detail: 'Memory pushed to its remote.' });
    expect(await remoteEverything()).toContain(SECRET);
    // The same commits, byte for byte.
    expect((await git(remote, 'rev-parse', 'main')).trim()).toBe(
      (await git(mem, 'rev-parse', 'HEAD')).trim(),
    );
  });

  it('with no notebook lookup at all it behaves as before', async () => {
    expect((await run(undefined)).status).toBe('succeeded');
    expect(await remoteEverything()).toContain(SECRET);
  });

  it('waits, and pushes nothing, when it cannot tell which notebooks are private', async () => {
    const r = await run(async () => {
      throw new Error('the notebooks could not be read');
    });
    expect(r).toMatchObject({ status: 'skipped' });
    expect(await remoteEverything()).toBe('');
  });

  it('refuses a remote that already holds a private notebook’s history, and forces nothing', async () => {
    await git(mem, 'push', '-q', remote, 'HEAD');
    const before = (await git(remote, 'rev-parse', 'main')).trim();
    await commit('USER.md', '- likes tea\n- and coffee\n', 'more');
    const err = await run(async () => ['PROJECTS/open.md']).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/already holds history/);
    expect((await git(remote, 'rev-parse', 'main')).trim()).toBe(before);
  });
});
