/**
 * ------------------------------------------------------------------
 *  Title    |  Running the surface eval through a real turn
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §4, §11 Part A item 7
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Score a model against the forty prompts the way the
 *           |  ship gate asks: for each prompt the model says words or
 *           |  calls surface_emit, the call goes through the real
 *           |  conductor, the real permission gate and the real tool
 *           |  (so the real checker), and what counts is what ended up
 *           |  stored. A failing call is answered with its problems and
 *           |  the guide, and the model gets one more try.
 *  How      |  An EvalModel decides for each prompt and attempt. In the
 *           |  suite the model is the fake provider playing the set's
 *           |  own fixtures (reference), or a model that always asks or
 *           |  never asks, to show the gate can fail. A live model is
 *           |  an EvalModel whose decide() calls the real gateway; the
 *           |  scoring is the same (TODO(phase-5): the live adapter and
 *           |  one run per tier in the lab; see the handoff).
 * ------------------------------------------------------------------
 */

import type { Message, Part } from '@nvx/contracts';
import type { MemorySurfaceStore } from '../../../src/surfaces/store';
import type { Harness } from '../../support/harness';
import { EVAL_SET, type EvalCase, GATE } from './set';

export type EvalAction = { say: string } | { call: { kind: string; spec?: Record<string, unknown> } };

export interface EvalModel {
  name: string;
  decide(c: EvalCase, attempt: 1 | 2, feedback?: Record<string, unknown>): Promise<EvalAction>;
}

export interface Score {
  model: string;
  none: { passed: number; of: number };
  valid: { passed: number; of: number };
  /** Cases that needed the guide and a second try, and got it right. */
  repaired: string[];
  failures: string[];
  ships: boolean;
}

const results = async (h: Harness, messageId: string) =>
  ((await h.repo.getMessage(messageId)) as Message).parts.filter(
    (p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result',
  );

/** One turn: send what the model decided, and read what the tool answered (null when it said words). */
async function turn(h: Harness, thread: string, parent: string | null, a: EvalAction) {
  const text = 'say' in a ? `/say ${a.say}` : `/tool surface_emit ${JSON.stringify(a.call)}`;
  const sent = await h.send(thread, text, { parent_id: parent });
  await h.settle(sent.run_id);
  const [r] = 'say' in a ? [] : await results(h, sent.assistant_message_id);
  return { sent, result: (r?.result ?? null) as Record<string, unknown> | null };
}

export async function runEval(
  h: Harness,
  store: MemorySurfaceStore,
  model: EvalModel,
  cases: EvalCase[] = EVAL_SET,
): Promise<Score> {
  const score: Score = {
    model: model.name,
    none: { passed: 0, of: 0 },
    valid: { passed: 0, of: 0 },
    repaired: [],
    failures: [],
    ships: false,
  };
  for (const c of cases) {
    const thread = await h.newThread();
    let t = await turn(h, thread, null, await model.decide(c, 1));
    let second = false;
    if (t.result && t.result.ok === false) {
      second = true;
      t = await turn(h, thread, t.sent.assistant_message_id, await model.decide(c, 2, t.result));
    }
    const kept = [...store.rows.values()].filter((r) => r.thread_id === thread);
    if (c.expect === 'none') {
      score.none.of += 1;
      if (kept.length === 0) score.none.passed += 1;
      else score.failures.push(`${c.id}: asked with a ${kept[0]?.kind} when words were better`);
    } else {
      score.valid.of += 1;
      if (kept.length === 1 && kept[0]?.kind === c.expect) {
        score.valid.passed += 1;
        if (second) score.repaired.push(c.id);
      } else score.failures.push(`${c.id}: no valid ${c.expect} by the second try`);
    }
  }
  score.ships =
    score.none.passed >= GATE.none.atLeast &&
    score.valid.passed >= GATE.valid.atLeast &&
    score.none.of === GATE.none.of &&
    score.valid.of === GATE.valid.of;
  return score;
}

/** The set's own fixtures: words for the twenty-five, the good call for the fifteen (a first try that fails, where the set has one). */
export const reference: EvalModel = {
  name: "reference (the set's own fixtures, on the fake provider)",
  async decide(c, attempt, feedback) {
    if (c.expect === 'none') return { say: 'Here is the answer in words.' };
    if (attempt === 1)
      return { call: (c.first ?? c.good) as { kind: string; spec: Record<string, unknown> } };
    // The second try reads what the tool sent back: the problems and the guide.
    if (!feedback || !Array.isArray(feedback.problems) || typeof feedback.guide !== 'string')
      throw new Error(`${c.id}: the failure did not carry the problems and the guide`);
    return { call: c.good as { kind: string; spec: Record<string, unknown> } };
  },
};

/** A model that reaches for a surface every time: it must fail the no-surface half. */
export const overAsker: EvalModel = {
  name: 'always asks',
  async decide(c) {
    if (c.good) return { call: c.good };
    return {
      call: {
        kind: 'choices',
        spec: {
          ask: 'How would you like me to answer?',
          options: [
            { id: 'short', label: 'Briefly' },
            { id: 'long', label: 'In detail' },
          ],
          default: 'short',
        },
      },
    };
  },
};

/** A model that never asks: it must fail the surface half. */
export const neverAsks: EvalModel = {
  name: 'never asks',
  async decide() {
    return { say: 'Here is the answer in words.' };
  },
};
