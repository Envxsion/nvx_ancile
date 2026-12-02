/**
 * RP2c item 5: a run that waited builds on the other run. When the wait for a serial run ends and the other run is
 * still going, the new worktree is stacked on that run's work; when the other run finished, it starts on the new
 * head. Real git in temporary folders; the wait is shortened, never faked away.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type Fixture, fixture, sh } from './helpers';

let fx: Fixture;
// How long a run waits for the other. The tests where the other run never finishes want it short; the ones where it finishes
// after a real commit want it long, so a slow runner (the commit alone can take half a second) cannot run the wait out
// before the commit lands. A wait ends the moment the other run finishes, so a long one costs nothing.
let waitMs = 500;
beforeEach(async () => {
  fx = await fixture({ deps: { waitMs, pollMs: 25 } });
});
afterEach(() => fx.cleanup());

const A_EDIT = 'one\nTWO FROM ALPHA\nthree\nfour\nfive\nsix\nseven\n';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function alphaWorking() {
  fx.runs.set('run_alpha1', 'live');
  await fx.service.acquire({ runId: 'run_alpha1', engine: 'builtin', projectDir: fx.work, names: ['a.txt'] });
  // Alpha is writing a.txt in the project folder, not yet committed.
  await writeFile(join(fx.work, 'a.txt'), A_EDIT);
}
const bravo = (extra: Record<string, unknown> = {}) =>
  fx.service.acquire({
    runId: 'run_bravo2',
    engine: 'builtin',
    projectDir: fx.work,
    slug: 'follow on',
    names: ['a.txt'],
    ...extra,
  });

describe('the wait ends and the other run is still going', { timeout: 60_000 }, () => {
  it('the new worktree starts from that run’s work, on a branch of its own, and says so', async () => {
    await alphaWorking();
    fx.runs.set('run_bravo2', 'live');
    const t0 = Date.now();
    const got = await bravo();
    // It did wait (the other run never finished), and then it was not left waiting for ever.
    expect(Date.now() - t0).toBeGreaterThanOrEqual(450);
    expect(got.mode).toBe('worktree');
    expect(got.layout).toMatchObject({ kind: 'stacked', on: 'run_alpha1' });
    expect(got.layout?.why).toMatch(/waited .* still working/);
    // Alpha's uncommitted work is in the new folder: it builds on it, not on the old head.
    expect(await readFile(join(got.folder, 'a.txt'), 'utf8')).toBe(A_EDIT);
    // The project folder, and alpha's work in it, are untouched.
    expect(await readFile(join(fx.work, 'a.txt'), 'utf8')).toBe(A_EDIT);
    expect(sh(fx.work, 'rev-parse', 'HEAD').trim()).not.toBe('');
    const card = await fx.service.card(got.worktree_id as string);
    expect(card.layout).toMatchObject({ kind: 'stacked', on: 'run_alpha1' });
  });

  it('stacked on a run that has its own worktree: it starts from that branch', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_other00', 'live');
    await fx.service.acquire({ runId: 'run_other00', engine: 'builtin', projectDir: fx.work });
    const alpha = await fx.service.acquire({
      runId: 'run_alpha1',
      engine: 'builtin',
      projectDir: fx.work,
      names: ['a.txt'],
    });
    expect(alpha.mode).toBe('worktree');
    await writeFile(join(alpha.folder, 'a.txt'), A_EDIT);
    fx.runs.set('run_bravo2', 'live');
    const got = await bravo();
    expect(got.layout).toMatchObject({ kind: 'stacked', on: 'run_alpha1' });
    expect(await readFile(join(got.folder, 'a.txt'), 'utf8')).toBe(A_EDIT);
  });
});

describe('the wait ends because the other run finished', { timeout: 60_000 }, () => {
  beforeAll(() => {
    waitMs = 30_000;
  });
  afterAll(() => {
    waitMs = 500;
  });
  it('a parallel run starts on the new head: whatever was committed meanwhile is in it', async () => {
    await alphaWorking();
    fx.runs.set('run_bravo2', 'live');
    const pending = bravo({ parallel: true });
    await sleep(150);
    // Alpha finishes and its work is committed on main while bravo waits.
    sh(fx.work, 'add', '-A');
    sh(fx.work, 'commit', '-q', '-m', 'alpha: two');
    fx.runs.set('run_alpha1', 'completed');
    const newHead = sh(fx.work, 'rev-parse', 'HEAD').trim();
    const got = await pending;
    expect(got.mode).toBe('worktree');
    expect(sh(got.folder, 'rev-parse', 'HEAD').trim()).toBe(newHead);
    expect(got.layout?.kind).not.toBe('stacked');
    expect(await readFile(join(got.folder, 'a.txt'), 'utf8')).toBe(A_EDIT);
  });

  it('a run that is not parallel carries on in the project folder, where the other run left it', async () => {
    await alphaWorking();
    fx.runs.set('run_bravo2', 'live');
    const pending = bravo();
    await sleep(150);
    fx.runs.set('run_alpha1', 'completed');
    const got = await pending;
    expect(got.mode).toBe('in_place');
    expect(got.folder).toBe(fx.work);
    expect(await readFile(join(got.folder, 'a.txt'), 'utf8')).toBe(A_EDIT);
  });
});
