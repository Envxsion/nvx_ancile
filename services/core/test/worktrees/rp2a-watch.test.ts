/**
 * RP2a item 8: the live conflict watch. Live runs in one repository are compared in pairs with an in-memory
 * merge; overlapping work shows on both cards at once, with Pause this run and Move it onto the other run's
 * branch. Nothing is written: no ref, no file, no index. Real git in temporary folders.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Fixture, fixture, sh } from './helpers';

let fx: Fixture;
const paused: string[] = [];
beforeEach(async () => {
  paused.length = 0;
  fx = await fixture({ deps: { pauseRun: async (id: string) => void paused.push(id) } });
});
afterEach(() => fx.cleanup());

const req = (runId: string, extra: Record<string, unknown> = {}) => ({
  runId,
  engine: 'builtin',
  model: null,
  projectDir: fx.work,
  slug: 'work',
  ...extra,
});
const A_LINE = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n';

describe('the live conflict watch', { timeout: 90_000 }, () => {
  it('two worktree runs that edit the same lines: both cards say so, and offer Pause and Move it onto', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    const a = await fx.service.acquire(req('run_alpha1', { parallel: true }));
    const b = await fx.service.acquire(req('run_bravo2', { parallel: true }));
    await writeFile(join(a.folder, 'a.txt'), A_LINE.replace('one', 'ALPHA'));
    await writeFile(join(b.folder, 'a.txt'), A_LINE.replace('one', 'BRAVO'));
    const refs = sh(fx.work, 'for-each-ref');
    const statusA = sh(a.folder, 'status', '--porcelain');

    expect(await fx.service.watch()).toBe(1);
    const ca = await fx.service.card(a.worktree_id as string);
    const cb = await fx.service.card(b.worktree_id as string);
    expect(ca.overlaps).toEqual([expect.objectContaining({ run_id: 'run_bravo2', files: ['a.txt'] })]);
    expect(cb.overlaps).toEqual([expect.objectContaining({ run_id: 'run_alpha1', files: ['a.txt'] })]);
    expect(ca.offers).toEqual(expect.arrayContaining(['pause', 'stack']));
    expect(cb.offers).toEqual(expect.arrayContaining(['pause', 'stack']));
    // The look wrote nothing: no branch or ref, and the folders are as they were.
    expect(sh(fx.work, 'for-each-ref')).toBe(refs);
    expect(sh(a.folder, 'status', '--porcelain')).toBe(statusA);
  });

  it('the run that holds the folder itself is one of the pair, and is named on the other card', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2', { parallel: true }));
    await writeFile(join(fx.work, 'a.txt'), A_LINE.replace('one', 'ALPHA'));
    await writeFile(join(b.folder, 'a.txt'), A_LINE.replace('one', 'BRAVO'));
    expect(await fx.service.watch()).toBe(1);
    expect((await fx.service.card(b.worktree_id as string)).overlaps).toEqual([
      expect.objectContaining({ run_id: 'run_alpha1', files: ['a.txt'] }),
    ]);
  });

  it('different parts of one file do not overlap; and when the overlap goes the card clears', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    const a = await fx.service.acquire(req('run_alpha1', { parallel: true }));
    const b = await fx.service.acquire(req('run_bravo2', { parallel: true }));
    await writeFile(join(a.folder, 'a.txt'), A_LINE.replace('one', 'ALPHA'));
    await writeFile(join(b.folder, 'a.txt'), A_LINE.replace('seven', 'BRAVO'));
    expect(await fx.service.watch()).toBe(0);
    await writeFile(join(b.folder, 'a.txt'), A_LINE.replace('one', 'BRAVO'));
    expect(await fx.service.watch()).toBe(1);
    await writeFile(join(b.folder, 'a.txt'), A_LINE);
    expect(await fx.service.watch()).toBe(0);
    expect((await fx.service.card(a.worktree_id as string)).overlaps).toEqual([]);
  });

  it('a run that has ended is not watched', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    const a = await fx.service.acquire(req('run_alpha1', { parallel: true }));
    const b = await fx.service.acquire(req('run_bravo2', { parallel: true }));
    await writeFile(join(a.folder, 'a.txt'), A_LINE.replace('one', 'ALPHA'));
    await writeFile(join(b.folder, 'a.txt'), A_LINE.replace('one', 'BRAVO'));
    fx.runs.set('run_alpha1', 'completed');
    expect(await fx.service.watch()).toBe(0);
  });

  it('Pause this run stops that run and keeps its work', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    const a = await fx.service.acquire(req('run_alpha1', { parallel: true }));
    const b = await fx.service.acquire(req('run_bravo2', { parallel: true }));
    await writeFile(join(a.folder, 'a.txt'), A_LINE.replace('one', 'ALPHA'));
    await writeFile(join(b.folder, 'a.txt'), A_LINE.replace('one', 'BRAVO'));
    await fx.service.watch();
    await fx.service.act(b.worktree_id as string, { op: 'pause' });
    expect(paused).toEqual(['run_bravo2']);
    // It ended (the engine stopped it); its half-written work is on its branch, not lost.
    fx.runs.set('run_bravo2', 'ended');
    const card = await fx.service.card(b.worktree_id as string);
    expect(card.status).toBe('interrupted');
    expect(sh(fx.work, 'show', `${card.branch}:a.txt`)).toContain('BRAVO');
  });
});
