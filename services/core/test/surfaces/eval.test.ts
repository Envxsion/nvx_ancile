/**
 * ------------------------------------------------------------------
 *  Title    |  DI3a item 7: the forty-prompt eval, on the fake provider
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §4
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The set is sound (forty prompts, twenty-five that want
 *           |  words, fifteen that want a surface, every fixture the
 *           |  checker's own verdict says it is), the runner scores
 *           |  through a real turn, the reference passes the gate with
 *           |  the failure-and-guide path exercised, and a model that
 *           |  always asks, or never asks, fails it. A live run per
 *           |  tier is the lab's, not the suite's.
 * ------------------------------------------------------------------
 */

import { checkSurface } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registryActions, SurfaceService } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { surfaceTool } from '../../src/surfaces/tool';
import { type Harness, harness } from '../support/harness';
import { neverAsks, overAsker, reference, runEval } from './eval/run';
import { EVAL_SET, GATE, NO_SURFACE, WITH_SURFACE } from './eval/set';

vi.setConfig({ testTimeout: 120_000 });

let h: Harness;
afterEach(async () => h?.close());

async function setup() {
  const store = new MemorySurfaceStore();
  const svc = new SurfaceService({
    store,
    workspaceId: 'ws_1',
    keepsLocal: async () => false,
    tier: async () => 'balanced',
    tainted: async () => false,
    openApproval: async () => false,
    resume: async () => true,
  });
  h = await harness({ extraTools: [surfaceTool(svc)] });
  return { store };
}

describe('the set', () => {
  it('is forty prompts, twenty-five of which want words and fifteen a surface', () => {
    expect(EVAL_SET).toHaveLength(40);
    expect(NO_SURFACE).toHaveLength(GATE.none.of);
    expect(WITH_SURFACE).toHaveLength(GATE.valid.of);
    expect(new Set(EVAL_SET.map((c) => c.id)).size).toBe(40);
    expect(new Set(WITH_SURFACE.map((c) => c.expect))).toEqual(
      new Set(['choices', 'form', 'compare', 'action']),
    );
  });

  it('has a good call for every surface prompt, and the checker passes each one', () => {
    for (const c of WITH_SURFACE) {
      const r = checkSurface(c.good, { actions: registryActions });
      expect(r.ok, `${c.id}: ${r.ok ? '' : r.problems.map((p) => p.message).join(' ')}`).toBe(true);
      if (r.ok) expect(r.call.kind).toBe(c.expect);
    }
  });

  it('has a first try that really fails the checker, for the cases that carry one', () => {
    const withFirst = WITH_SURFACE.filter((c) => c.first);
    expect(withFirst.length).toBeGreaterThanOrEqual(3);
    for (const c of withFirst)
      expect(checkSurface(c.first, { actions: registryActions }).ok, c.id).toBe(false);
  });
});

describe('the eval, through a real turn', () => {
  it('the reference passes the gate: no surface where words are better, a valid one at the first or second try', async () => {
    const { store } = await setup();
    const s = await runEval(h, store, reference);
    expect(s.failures).toEqual([]);
    expect(s.none).toEqual({ passed: 25, of: 25 });
    expect(s.valid).toEqual({ passed: 15, of: 15 });
    // The failure-and-guide path is part of the set: four prompts only pass on the second try.
    expect(s.repaired.sort()).toEqual(['a01', 'c01', 'f01', 's01']);
    expect(s.ships).toBe(true);
  });

  it('a model that always asks fails the no-surface half of the gate', async () => {
    const { store } = await setup();
    const s = await runEval(h, store, overAsker);
    expect(s.none.passed).toBeLessThan(GATE.none.atLeast);
    expect(s.ships).toBe(false);
    expect(s.failures.length).toBeGreaterThan(0);
  });

  it('a model that never asks fails the surface half of the gate', async () => {
    const { store } = await setup();
    const s = await runEval(h, store, neverAsks);
    expect(s.valid.passed).toBe(0);
    expect(s.none.passed).toBe(25);
    expect(s.ships).toBe(false);
  });
});
