/**
 * ------------------------------------------------------------------
 *  Title    |  Fakes for the safety checks
 *  Ref      |  SC34.md · docs/testing.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A decision model with recorded answers, and one that is
 *           |  down, so harm_intent and the need-to-know check are
 *           |  tested without a real model, a key or the network.
 *  How      |  fakeDecider(answers) answers every yes-or-no question
 *           |  it is asked from the map (a number, or a function of
 *           |  the task and question id), and records each request.
 * ------------------------------------------------------------------
 */

import type { DecisionAnswer, DecisionReceipt, DecisionRequest, DecisionTaskId } from '@nvx/contracts';
import type { Decider } from '../../src/decisions/ask';

export interface Asked {
  task: DecisionTaskId;
  request: DecisionRequest;
  ctx: Record<string, unknown>;
}

type Answer = number | ((task: DecisionTaskId, id: string) => number | undefined);

const receipt = (task: DecisionTaskId): DecisionReceipt => ({
  route: 'local_jev',
  provider: 'local',
  model: 'fake',
  task,
  input_tokens: 1,
  output_tokens: 0,
  cost_usd: 0,
  cost_basis: 'free',
  allowance: null,
  allowance_used: 0,
  estimated: true,
  at: new Date(0).toISOString(),
});

export function fakeDecider(answers: Record<string, Answer> | Answer = 0): Decider & { asked: Asked[] } {
  const asked: Asked[] = [];
  return {
    asked,
    async decide(task, request, ctx = {}) {
      asked.push({ task, request, ctx: ctx as Record<string, unknown> });
      const out: Record<string, DecisionAnswer> = {};
      for (const id of Object.keys(request.questions)) {
        const a = typeof answers === 'object' ? (answers[id] ?? 0) : answers;
        const p = typeof a === 'function' ? a(task, id) : a;
        if (p !== undefined) out[id] = { type: 'noul', noul: p };
      }
      return { ok: true, answers: out, receipt: receipt(task), tried: [] };
    },
  };
}

/** No decision model can answer (none set up, all out, a private notebook with none here). */
export function downDecider(): Decider & { asked: Asked[] } {
  const asked: Asked[] = [];
  return {
    asked,
    async decide(task, request, ctx = {}) {
      asked.push({ task, request, ctx: ctx as Record<string, unknown> });
      return { ok: false, note: 'No decision model answered, so the usual way was used.', tried: [] };
    },
  };
}
