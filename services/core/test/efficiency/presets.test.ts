/**
 * RF1b: Plan, Build, Review and Budget. The pills, the builder needing tools, the reviewer taking the stuck
 * check's step with a seam note, Budget's Undo, and the route being the paired browser's.
 */

import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { type PresetModel, Presets } from '../../src/efficiency/presets';
import { efficiencyRoutes } from '../../src/efficiency/routes';
import type { StuckState } from '../../src/efficiency/stuck';
import { StuckCheck } from '../../src/efficiency/stuck-check';
import { MemorySettings } from '../../src/settings';

const models: PresetModel[] = [
  { id: 'a/opus', name: 'Opus', billing: 'plan', ready: true, tools: true },
  { id: 'b/flash', name: 'Flash', billing: 'key', ready: true, tools: true },
  { id: 'c/mini', name: 'Mini', billing: 'local', ready: true, tools: false },
];

function rig() {
  const jobs = new Map<string, string>();
  const settings = new MemorySettings();
  const p = new Presets({
    settings,
    models: () => models,
    jobs: {
      value: (j) => jobs.get(j) ?? 'auto',
      set: async (j, v) => void (v === 'auto' ? jobs.delete(j) : jobs.set(j, v)),
    },
  });
  return { p, jobs };
}

describe('Plan, Build, Review', () => {
  it('shows each pill with how its model is billed, and needs all three before it turns on', async () => {
    const { p } = rig();
    await p.act({ action: 'set_pill', phase: 'plan', model: 'a/opus' });
    await expect(p.act({ action: 'turn_on', preset: 'plan_build_review' })).rejects.toMatchObject({
      code: 'efficiency.preset_incomplete',
    });
    await p.act({ action: 'set_pill', phase: 'build', model: 'b/flash' });
    const v = await p.act({ action: 'set_pill', phase: 'review', model: 'a/opus' });
    expect(v.pills.map((x) => x.billing)).toEqual(['plan', 'key', 'plan']);
    expect((await p.act({ action: 'turn_on', preset: 'plan_build_review' })).doc.plan_build_review.on).toBe(
      true,
    );
  });

  it('refuses a builder that cannot call tools, before anything starts', async () => {
    const { p } = rig();
    await expect(p.act({ action: 'set_pill', phase: 'build', model: 'c/mini' })).rejects.toMatchObject({
      code: 'efficiency.preset_cannot_build',
    });
    await p.act({ action: 'set_pill', phase: 'review', model: 'c/mini' });
  });

  it('the reviewer takes the stuck check step, with a seam note, instead of a redirect', async () => {
    const { p } = rig();
    for (const [phase, model] of [
      ['plan', 'a/opus'],
      ['build', 'b/flash'],
      ['review', 'a/opus'],
    ] as const)
      await p.act({ action: 'set_pill', phase, model });
    const run = async (on: boolean) => {
      if (on) await p.act({ action: 'turn_on', preset: 'plan_build_review' });
      const check = new StuckCheck({ reviewer: () => p.reviewer() });
      // The same failure over and over: a strong repeat on the free check.
      let state: StuckState | undefined;
      let out: Awaited<ReturnType<StuckCheck['step']>> | null = null;
      for (let i = 0; i < 12; i++) {
        out = await check.step({
          runId: 'r',
          threadId: 't',
          notebookId: null,
          modelId: 'fake/m',
          state,
          result: { tool: 'terminal_run', ok: false, text: `Error: cannot find module x at line ${i}` },
        });
        state = out.state;
        if (out.forModel) break;
      }
      return out;
    };
    const without = await run(false);
    expect(without?.forModel ?? '').not.toContain('reviewer');
    const withRev = await run(true);
    expect(withRev?.forModel).toContain('ask the reviewer');
    expect(withRev?.forPerson).toContain('Opus, your reviewer, takes over');
  });
});

describe('Budget', () => {
  it('points the background jobs at cheap tiers, and Undo puts back what was there', async () => {
    const { p, jobs } = rig();
    jobs.set('factcheck', 'model:a/opus');
    await p.act({ action: 'turn_on', preset: 'budget' });
    expect(jobs.get('factcheck')).toBe('tier:fast');
    expect(jobs.get('titles')).toBe('tier:tiny');
    const v = await p.act({ action: 'turn_off', preset: 'budget' });
    expect(v.budget.on).toBe(false);
    expect(jobs.get('factcheck')).toBe('model:a/opus');
    expect(jobs.has('titles')).toBe(false);
  });

  it('keeps a choice the person made after turning it on', async () => {
    const { p, jobs } = rig();
    await p.act({ action: 'turn_on', preset: 'budget' });
    jobs.set('titles', 'model:a/opus');
    await p.act({ action: 'turn_off', preset: 'budget' });
    expect(jobs.get('titles')).toBe('model:a/opus');
  });
});

describe('the route', () => {
  it('reads for anyone and writes only for the paired browser', async () => {
    const { p } = rig();
    let browser = false;
    const app = new Hono();
    app.route(
      '/',
      efficiencyRoutes({
        presets: p,
        answers: async () => [],
        notebookExists: async () => false,
        browserOnly: () => {
          if (!browser) throw new Error('browser only');
        },
      }) as never,
    );
    app.onError((e, c) => c.json({ error: e.message }, 403));
    expect((await app.request('/efficiency/presets')).status).toBe(200);
    const post = () =>
      app.request('/efficiency/presets', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'turn_on', preset: 'budget' }),
      });
    expect((await post()).status).toBe(403);
    browser = true;
    expect((await post()).status).toBe(200);
  });
});
