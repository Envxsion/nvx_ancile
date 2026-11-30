/**
 * EH1d: Codex hands every action to NVX Ancile, and that must not make Auto mode expensive.
 * A recorded Codex session (fake-codex.mjs `explore`: forty asks while it looks around a project, fixes a bug and
 * checks it) runs through the real gate in the Auto preset, with a decision model that counts every time it is
 * asked. What settles without a model (rules, the read-only list fed from Codex's commandActions, the run's verdict
 * cache, grants) must be at least 90% of the asks. The number is printed for the report.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { AutoReview, MemoryPlanStore, type Reviewer } from '../../src/permissions/auto';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { type CodexHarness, codexHarness } from './harness';

/** The decision model: says yes, and counts every time it is asked. */
const counting = (): Reviewer & { calls: number } => ({
  id: 'fake',
  local: true,
  calls: 0,
  async available() {
    return true;
  },
  async review() {
    this.calls++;
    return { p_fits: 0.97, p_injection: 0.01, cost_usd: 0 };
  },
});

let h: CodexHarness | null = null;

afterEach(async () => {
  await h?.close();
  h = null;
});

describe('the approval cost of Codex in Auto mode', () => {
  it('settles at least 90% of a recorded session’s asks without a decision model', async () => {
    const model = counting();
    // One review per run, as Core keeps it: the run's verdict cache lives across the turn.
    let review: AutoReview | null = null;
    h = await codexHarness({
      gateFor: (perms, root) => {
        review ??= new AutoReview({ reviewers: [model], plans: new MemoryPlanStore() });
        return createGate({
          policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('auto'), true),
          store: perms,
          workspaceRoot: root,
          auto: { review, enabled: () => true },
        });
      },
    });
    h.scenario('explore');
    const sent = await h.send('Fix the date parsing and check it', 'key-cost00001');
    expect(await h.execute(sent.run_id)).toEqual({ kind: 'done' });
    // Nothing asked the person: Auto settled every ask (by rule, cache or the model).
    expect(await h.perms.pendingApprovals()).toHaveLength(0);
    const said = await h.textOf(sent.assistant_message_id);
    const [accepted, total] = (/explore:(\d+)\/(\d+)/.exec(said) ?? []).slice(1).map(Number);
    expect(total).toBe(40);
    expect(accepted).toBe(40);

    const msg = await h.threads.getMessage(sent.assistant_message_id);
    const engine = (msg?.provenance?.engine ?? {}) as { decisions?: Record<string, unknown> };
    const tally = engine.decisions as {
      asks: number;
      model: number;
      without_model: number;
      by_rung: Record<string, number>;
    };
    // The tally on the receipt agrees with the model's own count.
    expect(tally.model).toBe(model.calls);
    expect(tally.asks).toBe(total);
    const share = tally.without_model / tally.asks;
    console.info(
      `EH1d approval cost: ${tally.without_model} of ${tally.asks} asks settled without a model (${
        Math.round(share * 1000) / 10
      }%); by rung ${JSON.stringify(tally.by_rung)}; the decision model was asked ${model.calls} times`,
    );
    expect(share).toBeGreaterThanOrEqual(0.9);
  }, 60_000);
});
