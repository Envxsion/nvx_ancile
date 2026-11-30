/**
 * QF15h item 9: a note of a thread in the Trash is looked up too, and a note whose thread cannot be found at
 * all is private: left out of an export unless private notebooks are included.
 */
import { describe, expect, it } from 'vitest';
import { gitMemory } from '../../src/portability/adapters';

const files: Record<string, string> = {
  'THREADS/thr_trashed_private.md': 'a deleted private thread',
  'THREADS/thr_trashed_open.md': 'a deleted open thread',
  'THREADS/thr_gone.md': 'no such thread',
  'TASKS/run_gone.md': 'no such run',
  'TASKS/run_in_trashed.md': 'task of a deleted private thread',
};
const states: Record<string, string | null> = {
  thr_trashed_private: 'nb_secret',
  thr_trashed_open: 'nb_open',
};
const runs: Record<string, string> = { run_in_trashed: 'thr_trashed_private' };

const port = () =>
  gitMemory({
    provider: {
      list: async () => Object.keys(files).map((path) => ({ path })),
      read: async (path: string) => ({ content: files[path] as string }),
    } as never,
    transfer: {} as never,
    notebooks: async () => [
      { id: 'nb_open', slug: 'open', private: false },
      { id: 'nb_secret', slug: 'secret', private: true },
    ],
    scope: {
      runThread: async (id) => runs[id] ?? null,
      // Like PgThreadRepo.statesOf: deleted threads come back too; an unknown id comes back as nothing.
      stateOf: async (id) => (id in states ? { notebook_id: states[id] ?? null } : null),
    },
  });

describe('notes of deleted threads in an export', () => {
  it('a trashed private thread and its task stay out of a public export', async () => {
    const out = (await port().files({ notebookId: null, includePrivate: false })).map((f) => f.path);
    expect(out).toEqual(['THREADS/thr_trashed_open.md']);
  });
  it('a thread that cannot be found counts as private, and is kept when private is included', async () => {
    const out = (await port().files({ notebookId: null, includePrivate: true })).map((f) => f.path).sort();
    expect(out).toContain('THREADS/thr_gone.md');
    expect(out).toContain('TASKS/run_gone.md');
    expect(out).toContain('THREADS/thr_trashed_private.md');
  });
});
