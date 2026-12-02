/**
 * ------------------------------------------------------------------
 *  Title    |  The retrieval plan (RX1)
 *  Ref      |  retrieval/plan.ts · contracts/retrieval-plan.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A small local model chooses the stores and whether the
 *           |  question needs more than one hop; with none, a slow one
 *           |  or a reply that is not a plan, every store is asked.
 *           |  No word of the question decides anything.
 *  How      |  Planner models are stubs that answer a fixed text; time
 *           |  is a ManualClock, so "slow" is a clock moved, not a
 *           |  wait.
 * ------------------------------------------------------------------
 */

import { PlannerAnswer, RETRIEVAL_STORES, type RetrievalStore } from '@nvx/contracts';
import { ManualClock } from '@nvx/resilience';
import { describe, expect, it } from 'vitest';
import { fallbackPlan, type PlannerModel, planRetrieval, readPlannerAnswer } from '../../src/retrieval/plan';

const all = RETRIEVAL_STORES;
const says =
  (text: string, model: string | null = 'ollama/small'): PlannerModel =>
  async () => ({ text, model });

describe('a plan from a model on this computer', () => {
  it('keeps the stores it names, in the contract order, and whether it needs more than one hop', async () => {
    const plan = await planRetrieval({
      question: 'What did we decide about the pump?',
      available: all,
      planner: says('{"stores": ["threads", "memory"], "multi_hop": true}'),
    });
    expect(plan).toMatchObject({
      stores: ['memory', 'threads'],
      multi_hop: true,
      by: 'model',
      reason: 'planned',
      model: 'ollama/small',
    });
    expect(PlannerAnswer.safeParse({ stores: plan.stores, multi_hop: plan.multi_hop }).success).toBe(true);
  });

  it('reads the first JSON object of a reply wrapped in prose or a fence', async () => {
    const plan = await planRetrieval({
      question: 'q',
      available: all,
      planner: says('Sure.\n```json\n{"stores":["sources"],"multi_hop":false}\n```\nDone.'),
    });
    expect(plan.stores).toEqual(['sources']);
    expect(plan.by).toBe('model');
  });

  it('ignores stores this turn does not have, and asks a source the person pointed at whatever the plan says', async () => {
    const available: RetrievalStore[] = ['memory', 'sources', 'threads'];
    const plan = await planRetrieval({
      question: 'q',
      available,
      required: ['sources'],
      planner: says('{"stores": ["skills", "memory"], "multi_hop": false}'),
    });
    expect(plan.stores).toEqual(['memory', 'sources']);
  });

  it('is the plan the model made: another question gives the plan its model gives, not one chosen by words', async () => {
    const a = await planRetrieval({
      question: 'cheap pumps',
      available: all,
      planner: says('{"stores":["skills"],"multi_hop":false}'),
    });
    const b = await planRetrieval({
      question: 'sourdough',
      available: all,
      planner: says('{"stores":["skills"],"multi_hop":false}'),
    });
    expect(a.stores).toEqual(b.stores);
  });
});

describe('with no usable plan, every store is asked (a budget rule, not a guess)', () => {
  it('no model on this computer', async () => {
    const plan = await planRetrieval({ question: 'q', available: all, planner: null });
    expect(plan).toMatchObject({
      stores: [...all],
      by: 'fallback',
      reason: 'no_local_model',
      multi_hop: false,
      model: null,
    });
  });

  it('a planner that finds none says so with null', async () => {
    const plan = await planRetrieval({ question: 'q', available: all, planner: async () => null });
    expect(plan.reason).toBe('no_local_model');
    expect(plan.stores).toEqual([...all]);
  });

  it('a model that is too slow: the clock moves past its deadline', async () => {
    const clock = new ManualClock();
    const p = planRetrieval({
      question: 'q',
      available: all,
      planner: () => new Promise(() => {}),
      ms: 1_500,
      clock,
    });
    await clock.advance(1_501);
    const plan = await p;
    expect(plan).toMatchObject({ by: 'fallback', reason: 'planner_slow', stores: [...all] });
  });

  it('a model that throws', async () => {
    const plan = await planRetrieval({
      question: 'q',
      available: all,
      planner: async () => {
        throw new Error('the model is gone');
      },
    });
    expect(plan).toMatchObject({ by: 'fallback', reason: 'planner_failed', stores: [...all] });
  });

  it.each([
    ['not JSON at all', 'I would look in memory.'],
    ['a plan with no stores', '{"stores": [], "multi_hop": false}'],
    ['a store that does not exist', '{"stores": ["email"], "multi_hop": false}'],
    ['no multi_hop', '{"stores": ["memory"]}'],
  ])('a reply that is %s', async (_name, text) => {
    const plan = await planRetrieval({ question: 'q', available: all, planner: says(text) });
    expect(plan).toMatchObject({ by: 'fallback', reason: 'planner_unreadable', stores: [...all] });
    expect(readPlannerAnswer(text)).toBeNull();
  });

  it('a plan that names only stores this turn does not have', async () => {
    const plan = await planRetrieval({
      question: 'q',
      available: ['memory', 'threads'],
      planner: says('{"stores": ["skills"], "multi_hop": false}'),
    });
    expect(plan).toMatchObject({
      by: 'fallback',
      reason: 'planner_unreadable',
      stores: ['memory', 'threads'],
    });
  });

  it('with one store there is nothing to choose and no model is asked', async () => {
    let asked = 0;
    const plan = await planRetrieval({
      question: 'q',
      available: ['memory'],
      planner: async () => {
        asked++;
        return { text: '{"stores":["memory"],"multi_hop":true}', model: 'm' };
      },
    });
    expect(asked).toBe(0);
    expect(plan).toMatchObject({ stores: ['memory'], reason: 'one_store' });
  });

  it('the fallback is the same for any question', async () => {
    const a = await planRetrieval({ question: 'how do I bake bread', available: all, planner: null });
    const b = await planRetrieval({ question: 'error E-17', available: all, planner: null });
    expect({ ...a, ms: 0 }).toEqual({ ...b, ms: 0 });
    expect({ ...fallbackPlan(all, 'no_local_model') }).toEqual({ ...a, ms: 0 });
  });
});
