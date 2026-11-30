import { describe, expect, it } from 'vitest';
import { mergeThreadScope, retireTask, type ScopeHost, TurnQueue } from '../../src/memory/scopeOps';

describe('scope upkeep and the idle queue (M5, M7)', () => {
  const host = (files: Record<string, string[]>) => {
    const removed: string[] = [];
    const written: { path: string; text: string }[] = [];
    const h = {
      index: {
        file: (p: string) =>
          files[p] ? { entries: files[p].map((text) => ({ text, superseded: false })) } : undefined,
      },
      remove: async (p: string) => void removed.push(p),
      consider: async (c: { targetPath: string; text: string }) =>
        void written.push({ path: c.targetPath, text: c.text }),
    } as unknown as ScopeHost;
    return { removed, written, h };
  };

  it('retires a finished task file, and only that', async () => {
    const x = host({ 'TASKS/t1.md': ['x'] });
    expect(await retireTask(x.h, 't1')).toBe(true);
    expect(await retireTask(x.h, 'nope')).toBe(false);
    expect(await retireTask(x.h, '../USER')).toBe(false);
    expect(x.removed).toEqual(['TASKS/t1.md']);
  });

  it('carries notes across a thread merge, skipping what the target says', async () => {
    const x = host({
      'THREADS/a.md': ['Answer in French', 'Keep it short'],
      'THREADS/b.md': ['keep it short'],
    });
    expect(await mergeThreadScope(x.h, 'a', 'b')).toBe(1);
    expect(x.written).toEqual([{ path: 'THREADS/b.md', text: 'Answer in French' }]);
    expect(x.removed).toEqual([]);
    await mergeThreadScope(x.h, 'a', 'b', true);
    expect(x.removed).toEqual(['THREADS/a.md']);
    expect(await mergeThreadScope(x.h, 'a', 'a')).toBe(0);
  });

  it('holds turns per thread and reads them in order, surviving one that fails', async () => {
    const seen: string[] = [];
    const errs: string[] = [];
    const q = new TurnQueue<{ threadId: string; n: number }>(
      async (t) => {
        if (t.n === 2) throw new Error('boom');
        seen.push(`${t.threadId}${t.n}`);
      },
      (_e, id) => errs.push(id),
    );
    for (const t of [
      { threadId: 'a', n: 1 },
      { threadId: 'a', n: 2 },
      { threadId: 'a', n: 3 },
      { threadId: 'b', n: 1 },
    ])
      q.hold(t);
    await q.flush('a');
    expect(seen).toEqual(['a1', 'a3']);
    expect(errs).toEqual(['a']);
    expect(q.size).toBe(1);
    await q.flush();
    expect(seen).toEqual(['a1', 'a3', 'b1']);
    expect(q.size).toBe(0);
  });
});
