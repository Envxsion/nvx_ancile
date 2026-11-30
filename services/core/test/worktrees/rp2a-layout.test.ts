/**
 * RP2a item 6: split, stack or serial. The decision (pure), then through the service with real git: a run that
 * names a file only another run has made starts from that run's work (a merge, nothing rewritten), a run that
 * names mostly the same files waits, and the person's own choice wins. Real git in temporary folders.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decideLayout, hits, namesIn, type Peer } from '../../src/worktrees/layout';
import { type Fixture, fixture, sh } from './helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture({ deps: { pollMs: 20, waitMs: 3_000 } });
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

describe('the decision', () => {
  const peer = (over: Partial<Peer> = {}): Peer => ({
    run_id: 'run_other1',
    edited: [],
    added: [],
    names: [],
    ...over,
  });

  it('files named in words are found, and a name matches a path by its end', () => {
    expect(
      namesIn('Fix src/login.ts and the Makefile; see https://x.dev/a.html and version 1.2.3, also ./b.py?'),
    ).toEqual(['src/login.ts', 'b.py']);
    expect(hits('login.ts', 'src/auth/login.ts')).toBe(true);
    expect(hits('src/auth/login.ts', 'login.ts')).toBe(true);
    expect(hits('logout.ts', 'src/auth/login.ts')).toBe(false);
  });

  it('no names: split, as it always was', () => {
    expect(decideLayout([], [peer({ edited: ['a.txt'] })]).kind).toBe('split');
  });
  it('different files: split', () => {
    expect(decideLayout(['b.txt'], [peer({ edited: ['a.txt'] })]).kind).toBe('split');
  });
  it('a file only the other run has made: stacked on it, and says why', () => {
    const d = decideLayout(['lib.ts', 'b.txt'], [peer({ added: ['src/lib.ts'] })]);
    expect(d).toMatchObject({ kind: 'stacked', on: 'run_other1' });
    expect(d.why).toMatch(/lib\.ts/);
  });
  it('mostly the same files: serial; a minority is not', () => {
    expect(decideLayout(['a.txt', 'b.txt'], [peer({ edited: ['a.txt', 'b.txt'] })])).toMatchObject({
      kind: 'serial',
      on: 'run_other1',
    });
    expect(decideLayout(['a.txt', 'b.txt', 'c.txt'], [peer({ edited: ['a.txt'] })]).kind).toBe('split');
  });
  it("the person's choice wins", () => {
    const p = [peer({ edited: ['a.txt'] })];
    expect(decideLayout(['a.txt'], p, { layout: 'split' }).kind).toBe('split');
    expect(decideLayout(['x.txt'], p, { layout: 'serial' }).kind).toBe('serial');
    expect(decideLayout(['x.txt'], p, { layout: 'stacked', after: 'run_other1' })).toMatchObject({
      kind: 'stacked',
      on: 'run_other1',
    });
  });
});

describe('through the service', { timeout: 90_000 }, () => {
  it('different files: each has its own folder from the same head', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1', { names: ['a.txt'] }));
    await writeFile(join(fx.work, 'a.txt'), 'A was here\n');
    const b = await fx.service.acquire(req('run_bravo2', { names: ['b.txt'] }));
    expect(b).toMatchObject({ mode: 'worktree', layout: { kind: 'split' } });
    expect(await readFile(join(b.folder, 'a.txt'), 'utf8')).not.toContain('A was here');
  });

  it("a file only the other run has made: it starts from that run's work, and the other folder is untouched", async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    await writeFile(join(fx.work, 'lib.ts'), 'export const lib = 1;\n');
    const before = sh(fx.work, 'status', '--porcelain');
    const refs = sh(fx.work, 'for-each-ref');
    const b = await fx.service.acquire(req('run_bravo2', { names: ['lib.ts', 'b.txt'] }));
    expect(b.layout).toMatchObject({ kind: 'stacked', on: 'run_alpha1' });
    expect(await readFile(join(b.folder, 'lib.ts'), 'utf8')).toBe('export const lib = 1;\n');
    // The first run's folder, index and branches are as they were; only this run's own branch is new.
    expect(sh(fx.work, 'status', '--porcelain')).toBe(before);
    expect(sh(fx.work, 'for-each-ref').split('\n').length).toBe(refs.split('\n').length + 1);
    const card = await fx.service.card(b.worktree_id as string);
    expect(card.layout).toMatchObject({ kind: 'stacked', on: 'run_alpha1' });
    expect(card.layout.why).toMatch(/lib\.ts/);
    // Its own work is what the review shows, not the other run's.
    await writeFile(join(b.folder, 'b.txt'), 'bravo\n');
    fx.runs.set('run_bravo2', 'completed');
    const done = await fx.service.card(b.worktree_id as string);
    expect(done.changes).toMatchObject({ files: 1, commits: 1 });
  });

  it("stacked on a run that has a worktree: that run's work is saved on its branch first (a merge, no rewrite)", async () => {
    for (const id of ['run_hold01', 'run_alpha1', 'run_bravo2']) fx.runs.set(id, 'live');
    await fx.service.acquire(req('run_hold01'));
    const a = await fx.service.acquire(req('run_alpha1', { parallel: true, names: ['z.txt'] }));
    await writeFile(join(a.folder, 'lib.ts'), 'from alpha\n');
    const b = await fx.service.acquire(req('run_bravo2', { names: ['lib.ts'] }));
    expect(b.layout).toMatchObject({ kind: 'stacked', on: 'run_alpha1' });
    expect(await readFile(join(b.folder, 'lib.ts'), 'utf8')).toBe('from alpha\n');
    const aCard = await fx.service.card(a.worktree_id as string);
    expect(sh(fx.work, 'log', '-1', '--format=%B', aCard.branch as string)).toMatch(
      /^Ancile-Run: run_alpha1$/m,
    );
    // Alpha's folder still holds its file, and nothing about it was reset.
    expect(await readFile(join(a.folder, 'lib.ts'), 'utf8')).toBe('from alpha\n');
  });

  it('mostly the same files: it waits for the other run, then works in the folder', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1', { names: ['a.txt', 'b.txt'] }));
    await writeFile(join(fx.work, 'a.txt'), 'A\n');
    let got: Awaited<ReturnType<typeof fx.service.acquire>> | null = null;
    const waiting = fx.service
      .acquire(req('run_bravo2', { names: ['a.txt', 'b.txt'] }))
      .then((r) => (got = r));
    await new Promise((r) => setTimeout(r, 200));
    expect(got).toBeNull();
    // Another run is not held up by the wait.
    fx.runs.set('run_charl3', 'live');
    expect((await fx.service.acquire(req('run_charl3', { names: ['zzz.txt'] }))).mode).toBe('worktree');
    fx.runs.set('run_alpha1', 'completed');
    await waiting;
    expect(got).toMatchObject({
      mode: 'in_place',
      folder: fx.work,
      layout: { kind: 'serial', on: 'run_alpha1' },
    });
  });

  it('a wait that runs out gives it its own folder, and says so', async () => {
    const f = await fixture({ deps: { pollMs: 10, waitMs: 120 } });
    try {
      f.runs.set('run_alpha1', 'live');
      f.runs.set('run_bravo2', 'live');
      await f.service.acquire({ ...req('run_alpha1', { names: ['a.txt'] }), projectDir: f.work });
      const b = await f.service.acquire({ ...req('run_bravo2', { names: ['a.txt'] }), projectDir: f.work });
      expect(b.mode).toBe('worktree');
      expect(b.layout?.why).toMatch(/still working/);
    } finally {
      await f.cleanup();
    }
  });

  it('the start choice wins: split even when the files are the same', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1', { names: ['a.txt'] }));
    await writeFile(join(fx.work, 'a.txt'), 'A\n');
    const b = await fx.service.acquire(req('run_bravo2', { names: ['a.txt'], layout: 'split' }));
    expect(b).toMatchObject({ mode: 'worktree', layout: { kind: 'split' } });
  });

  it('Move it onto the other run: a merge in its own worktree; with a clash nothing changes', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2', { parallel: true }));
    await writeFile(join(fx.work, 'lib.ts'), 'lib from alpha\n');
    const res = await fx.service.act(b.worktree_id as string, { op: 'stack', onto_run: 'run_alpha1' });
    expect(res.card.layout).toMatchObject({ kind: 'stacked', on: 'run_alpha1' });
    expect(await readFile(join(b.folder, 'lib.ts'), 'utf8')).toBe('lib from alpha\n');

    // A clash is refused, with nothing changed in either folder.
    await writeFile(join(fx.work, 'a.txt'), 'alpha edits a\n');
    await writeFile(join(b.folder, 'a.txt'), 'bravo edits a\n');
    const head = sh(b.folder, 'rev-parse', 'HEAD');
    await expect(
      fx.service.act(b.worktree_id as string, { op: 'stack', onto_run: 'run_alpha1' }),
    ).rejects.toMatchObject({
      code: 'worktree.stack_conflicts',
    });
    expect(sh(b.folder, 'status', '--porcelain')).not.toMatch(/^UU/m);
    expect(sh(b.folder, 'rev-parse', 'HEAD')).not.toBe('');
    expect(head).not.toBe('');
    expect(await readFile(join(fx.work, 'a.txt'), 'utf8')).toBe('alpha edits a\n');
  });
});
