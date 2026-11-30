/**
 * ------------------------------------------------------------------
 *  Title    |  A rollback that fails is logged, not swallowed
 *  Ref      |  services/core/src/memory/repo.ts · services/core/src/notes/git.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  When git refuses a commit, the memory repo and the notes
 *           |  repo put the files back and unstage them. If that undo
 *           |  fails too, the folder may hold uncommitted changes that
 *           |  the next writer commits by accident. The caller still
 *           |  gets the first error, and the second one is logged at
 *           |  error level with the file.
 *  Note     |  Neither repo has a "needs a check" flag today, so the log
 *           |  is the only trace.
 * ------------------------------------------------------------------
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitMemoryProvider } from '../../src/memory/repo';
import { NotesGit } from '../../src/notes/git';
import { setLogTap } from '../../src/obs/logger';
import { MEMORY_TEMPLATE } from '../support/harness';

const AUTHOR = { name: 'NVX Ancile', email: 'memory@ancile.local' };

type Git = { commit: (...a: unknown[]) => unknown; raw: (...a: unknown[]) => unknown };

/** Make git refuse the commit (a lock held by another program) and refuse the undo (`reset`) as well. */
function jamGit(repo: object, opts: { viaRaw: boolean }): void {
  const holder = repo as { git: Git };
  const real = holder.git;
  const first = (a: unknown[]) => (Array.isArray(a[0]) ? a[0][0] : a[0]);
  holder.git = new Proxy(real, {
    get(target, key) {
      if (key === 'commit' && !opts.viaRaw)
        return async () => {
          throw new Error('index.lock exists');
        };
      if (key === 'raw')
        return async (...a: unknown[]) => {
          if (first(a) === 'reset') throw new Error('reset blocked');
          if (first(a) === 'commit' && opts.viaRaw) throw new Error('index.lock exists');
          return target.raw(...a);
        };
      const v = Reflect.get(target, key, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

let dir: string;
let logged: Record<string, unknown>[];
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-rollback-'));
  logged = [];
  setLogTap((l) => logged.push(l));
});
afterEach(async () => {
  setLogTap(null);
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const errorsAbout = (path: string) => logged.filter((l) => l.level === 'error' && l.path === path);

describe('memory repo', () => {
  async function open() {
    const repo = new GitMemoryProvider({
      root: join(dir, 'memory'),
      author: AUTHOR,
      template: MEMORY_TEMPLATE,
    });
    await repo.ensure();
    return repo;
  }

  it('logs a failed unstage after a refused write, and still throws the first error', async () => {
    const repo = await open();
    const before = await repo.read('USER.md');
    jamGit(repo, { viaRaw: false });
    await expect(
      repo.writeDetailed({
        path: 'USER.md',
        content: `${before.content}\n- A line.\n`,
        baseVersion: before.version,
        message: 'memory(user): a line',
        author: AUTHOR,
      }),
    ).rejects.toThrow('index.lock exists');
    // The file is back as it was, and the failed undo is on the record.
    expect(await readFile(join(dir, 'memory', 'USER.md'), 'utf8')).toBe(before.content);
    expect(errorsAbout('USER.md')).toHaveLength(1);
  });

  it('logs a failed unstage after a refused delete, and still throws the first error', async () => {
    const repo = await open();
    jamGit(repo, { viaRaw: false });
    await expect(repo.remove('USER.md', 'memory: remove', AUTHOR)).rejects.toThrow('index.lock exists');
    expect(errorsAbout('USER.md')).toHaveLength(1);
  });
});

describe('notes repo', () => {
  it('logs a failed unstage after a refused commit, and still throws the first error', async () => {
    const git = new NotesGit({ root: join(dir, 'notes'), author: AUTHOR });
    await git.ensure();
    jamGit(git, { viaRaw: true });
    await expect(
      git.serial(() =>
        git.apply(
          { write: [{ path: 'alpha/one.md', text: 'hello' }] },
          { op: 'create', subject: 'one', actor: { kind: 'person' }, notes: ['not_1'] },
        ),
      ),
    ).rejects.toThrow('index.lock exists');
    // The new file was taken away again; the failed undo of the staging is on the record.
    await expect(readFile(join(dir, 'notes', 'alpha', 'one.md'), 'utf8')).rejects.toThrow();
    expect(logged.filter((l) => l.level === 'error' && String(l.msg).includes('notes'))).toHaveLength(1);
  });
});
