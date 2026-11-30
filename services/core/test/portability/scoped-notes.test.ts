/**
 * QF15f (security review 8): a thread or task note from a private notebook is not exported unless the
 * person chose to include private notebooks. A lookup that fails keeps the note out.
 */
import { describe, expect, it } from 'vitest';
import { gitMemory } from '../../src/portability/adapters';

const files: Record<string, string> = {
  'PROJECTS/open.md': 'open project',
  'PROJECTS/secret.md': 'secret project',
  'THREADS/thr_open.md': 'open thread note',
  'THREADS/thr_secret.md': 'private thread note',
  'THREADS/thr_loose.md': 'unfiled thread note',
  'THREADS/thr_broken.md': 'lookup fails',
  'TASKS/run_secret.md': 'private task note',
  'TASKS/run_open.md': 'open task note',
  'MODELS/some-model.md': 'model note',
};

const port = (lookup = true) =>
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
    ...(lookup && {
      scopeNotebook: async (kind: 'thread' | 'task', id: string) => {
        if (id === 'thr_broken') throw new Error('lookup failed');
        const map: Record<string, string | null> = {
          thr_open: 'nb_open',
          thr_secret: 'nb_secret',
          thr_loose: null,
          run_secret: 'nb_secret',
          run_open: 'nb_open',
        };
        return kind ? (map[id] ?? null) : null;
      },
    }),
  });

describe('exported notes from private notebooks', () => {
  it('leaves out a private notebook thread or task note unless private is included', async () => {
    const out = (await port().files({ notebookId: null, includePrivate: false })).map((f) => f.path).sort();
    expect(out).toEqual([
      'MODELS/some-model.md',
      'PROJECTS/open.md',
      'TASKS/run_open.md',
      'THREADS/thr_loose.md',
      'THREADS/thr_open.md',
    ]);
  });
  it('keeps them when private notebooks are included, with their notebook', async () => {
    const out = await port().files({ notebookId: null, includePrivate: true });
    const t = out.find((f) => f.path === 'THREADS/thr_secret.md');
    expect(t?.notebook_id).toBe('nb_secret');
    expect(out.map((f) => f.path)).toContain('TASKS/run_secret.md');
  });
  it('a lookup that fails keeps the note out of a public export', async () => {
    const out = (await port().files({ notebookId: null, includePrivate: false })).map((f) => f.path);
    expect(out).not.toContain('THREADS/thr_broken.md');
  });
  it('one notebook export carries only that notebook’s notes', async () => {
    const out = (await port().files({ notebookId: 'nb_open', includePrivate: false }))
      .map((f) => f.path)
      .sort();
    expect(out).toEqual(['PROJECTS/open.md', 'TASKS/run_open.md', 'THREADS/thr_open.md']);
  });
});
