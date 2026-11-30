/**
 * M13a item 4 (the limit): a notebook keeps at most a set number of skills; past it the least recently used one you
 * never edited goes first. Asked through the routes, with the clock moved between uses.
 */
import { SKILL_CAP_PER_NOTEBOOK } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { type SkillWorld, skillWorld } from './world';

let w: SkillWorld;

const KINDS = [
  { question: 'Summarise the weekly sales report', calls: ['fs_read', 'note_create'] },
  { question: 'Rename the holiday photos', calls: ['fs_move', 'fs_list'] },
  { question: 'Run the unit tests', calls: ['terminal_run', 'test_run'] },
  { question: 'Draft the release notes', calls: ['git_log', 'note_append'] },
];

/** The nth kind of task, proposed as a skill an hour after the one before. */
async function kind(n: number, notebook = 'nb_a') {
  w.clock.at += 3_600_000;
  return w.propose(notebook, KINDS[n]);
}

const names = async () =>
  ((await w.call('GET', '/skills?notebook=nb_a')).body.skills as { id: string; state: string }[])
    .filter((s) => s.state !== 'rejected')
    .map((s) => s.id);

describe('the cap', () => {
  it('is 30 a notebook', async () => {
    w = await skillWorld();
    expect(SKILL_CAP_PER_NOTEBOOK).toBe(30);
    expect((await w.call('GET', '/skills')).body.cap).toBe(30);
  });

  it('gives up the least recently used skill nobody edited, to make room for a new proposal', async () => {
    w = await skillWorld({ cap: 3 });
    const [a, b, c] = [await kind(0), await kind(1), await kind(2)];
    for (const id of [a, b, c]) await w.call('POST', `/skills/${id}/publish`);
    // a is read last, so b is the one nobody has used for longest
    w.clock.at += 3_600_000;
    await w.use('skill_read', { name: b });
    w.clock.at += 3_600_000;
    await w.use('skill_read', { name: c });
    w.clock.at += 3_600_000;
    await w.use('skill_read', { name: a });
    const d = await kind(3);
    expect(await names()).toEqual(expect.arrayContaining([a, c, d]));
    expect(await names()).toHaveLength(3);
    expect((await w.call('GET', `/skills/${b}`)).status).toBe(404);
  });

  it('counts a skill nobody has read from the day it was made or published', async () => {
    w = await skillWorld({ cap: 2 });
    const a = await kind(0);
    const b = await kind(1);
    // a is older, and neither was ever read
    const c = await kind(2);
    expect(await names()).toEqual(expect.arrayContaining([b, c]));
    expect((await w.call('GET', `/skills/${a}`)).status).toBe(404);
  });

  it('never gives up a skill you edited; with every one edited the new proposal is not made', async () => {
    w = await skillWorld({ cap: 2 });
    const a = await kind(0);
    const b = await kind(1);
    await w.call('PATCH', `/skills/${a}`, { name: 'Weekly sales' });
    // a is the oldest but yours: b goes
    const c = await kind(2);
    expect(await names()).toEqual(expect.arrayContaining([a, c]));
    expect((await w.call('GET', `/skills/${b}`)).status).toBe(404);
    await w.call('PATCH', `/skills/${c}`, { name: 'Unit tests' });
    // both are yours now: nothing goes, and the fourth kind is declined with the reason
    w.clock.at += 3_600_000;
    const x = await w.makeRun({ notebook: 'nb_a', ...(KINDS[3] as (typeof KINDS)[number]) });
    const y = await w.makeRun({ notebook: 'nb_a', ...(KINDS[3] as (typeof KINDS)[number]) });
    await w.rate(x.runId);
    const r = await w.rate(y.runId);
    expect(r.body).toMatchObject({ outcome: 'declined', reason: 'full', skill_id: null });
    expect(await names()).toEqual(expect.arrayContaining([a, c]));
    expect(await names()).toHaveLength(2);
  });

  it('does not count a rejected skill, and counts each notebook on its own', async () => {
    w = await skillWorld({ cap: 2 });
    const a = await kind(0);
    const b = await kind(1);
    await w.call('POST', `/skills/${a}/reject`);
    const c = await kind(2);
    // room was free (a was rejected), so nothing was given up
    expect(await names()).toEqual(expect.arrayContaining([b, c]));
    expect((await w.call('GET', `/skills/${a}`)).status).toBe(200);
    const other = await kind(0, 'nb_b');
    expect(await names()).toHaveLength(2);
    expect((await w.call('GET', `/skills/${other}`)).status).toBe(200);
  });

  it('a skill it gave up takes its waiting patches with it', async () => {
    w = await skillWorld({ cap: 1 });
    const a = await kind(0);
    await w.call('POST', `/skills/${a}/publish`);
    const run = (await w.makeRun({ notebook: 'nb_a', question: 'x', calls: ['fs_read'] })).runId;
    const held = await w.use(
      'skill_patch',
      { skill: a, base_rev: 1, old: 'Use fs_read', new: 'Use fs_list' },
      { runId: run },
    );
    expect(held.result.ok).toBe(true);
    const b = await kind(1);
    expect(await names()).toEqual([b]);
    expect(
      (await w.call('POST', `/skills/${a}/patches/${held.result.patch_id}/apply`, { seen_rev: 1 })).status,
    ).toBe(404);
  });
});
