import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureGit, resetGitForTests } from '../../src/git/binary';
import { type Located, locateGit } from '../../src/git/locate';
import { GitMemoryProvider } from '../../src/memory/repo';
import { rejection } from '../git/zipfile';
import { MEMORY_TEMPLATE } from '../support/harness';

// IN1: memory keeps its history with git. A desktop app does not inherit the shell's PATH, and a clean
// computer has no git at all. These tests run memory with no git on PATH.

const AUTO = { name: 'NVX Ancile', email: 'memory@ancile.local' };
const ME = { name: 'You', email: 'you@ancile.local' };
const NONE: Located = { found: null, tried: [] };

let dir: string;
let realGit: string;
const saved = { PATH: process.env.PATH, Path: process.env.Path };

beforeAll(async () => {
  // Where git really is on this computer, found before PATH is emptied.
  const found = (await locateGit()).found;
  if (!found)
    throw new Error('These tests need a git on this computer to stand in for the one a person installs.');
  realGit = found.path;
});

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-nogit-'));
  // No git on PATH: the shell's PATH is not what a desktop app starts with.
  process.env.PATH = '';
});

afterEach(async () => {
  if (saved.PATH === undefined) delete process.env.PATH;
  else process.env.PATH = saved.PATH;
  if (saved.Path !== undefined && process.platform === 'win32') process.env.Path = saved.Path;
  resetGitForTests();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

afterAll(() => resetGitForTests());

const repo = () =>
  new GitMemoryProvider({ root: join(dir, 'memory'), author: AUTO, template: MEMORY_TEMPLATE });

describe('memory with no git on PATH (IN1)', () => {
  it('works with the git it was pointed at: commit, history, undo, merge, export', async () => {
    configureGit({ dir: join(dir, 'tools'), configured: realGit, autoFetch: false });
    const r = repo();
    await r.ensure();
    const before = await r.read('USER.md');
    const w = await r.writeDetailed({
      path: 'USER.md',
      content: `${before.content}\n- Likes plain words.\n`,
      baseVersion: before.version,
      message: 'memory(user): plain words',
      author: ME,
    });
    expect(w.changed).toBe(true);
    expect((await r.history('USER.md'))[0]).toMatchObject({
      author: 'You',
      message: 'memory(user): plain words',
    });
    // A change made meanwhile is merged with git merge-file.
    const merged = await r.writeDetailed({
      path: 'USER.md',
      content: before.content.replace(/^# .*/m, (h) => `${h} (edited)`),
      baseVersion: before.version,
      message: 'memory(user): heading',
      author: ME,
    });
    expect(merged.merged).toBe(true);
    // Undo is git revert.
    await r.revert(w.version, ME);
    expect(await readFile(join(r.root, 'USER.md'), 'utf8')).not.toContain('Likes plain words');
    // Exports are git archive and git bundle.
    expect((await r.archiveZip()).length).toBeGreaterThan(100);
    expect((await r.bundle()).subarray(0, 20).toString()).toContain('git bundle');
    expect((await r.check()).ok).toBe(true);
  });

  it('says what happened and what to do when there is no git at all, and recovers when there is one', async () => {
    const told: string[] = [];
    let git: Located = NONE;
    configureGit({
      dir: join(dir, 'tools'),
      autoFetch: false,
      locate: async () => git,
      notify: (n) => told.push(n.id),
    });
    const r = repo();
    const err = await rejection(r.ensure());
    expect(err).toMatchObject({ code: 'git.missing' });
    expect(err.title).toBe('Git is not installed, so memory cannot keep its history');
    expect(err.hint).toContain('then try again');
    expect(err.hint).toContain('Nothing was changed');
    // Every memory operation says the same, never "spawn git ENOENT".
    await expect(r.list()).rejects.toMatchObject({ code: 'git.missing' });
    await expect(
      r.writeDetailed({ path: 'USER.md', content: 'x', baseVersion: null, message: 'm', author: ME }),
    ).rejects.toMatchObject({ code: 'git.missing' });
    // The person is told once.
    expect(told).toEqual(['ntf_git_missing']);
    // Git is installed while NVX Ancile runs: memory starts working without a restart.
    git = { found: { path: realGit, version: '2.50.0', source: 'configured' }, tried: [] };
    await r.ensure();
    expect((await r.log()).length).toBe(1);
  });
});
