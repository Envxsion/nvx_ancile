/**
 * ------------------------------------------------------------------
 *  Title    |  R1: Auto review you configure, and the cap
 *  Ref      |  spec R1 (Tests: the cap, the chain)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The chain runs in your order, skips what is off, falls
 *           |  down when a reviewer is down and then asks (never
 *           |  allows); a private notebook never reaches a cloud
 *           |  reviewer, a chosen one included; thresholds can only be
 *           |  stricter; past the per-run cap the person is asked and
 *           |  no model is called; your rules only add asks or blocks,
 *           |  and a rule is previewed (one that stops everything is
 *           |  caught). The decision tally and the share settled
 *           |  without a model.
 *  How      |  The real AutoReview and gate, scripted reviewers, a
 *           |  memory store. No network.
 * ------------------------------------------------------------------
 */

import {
  type AutoReviewConfig,
  type AutoRule,
  DEFAULT_AUTO_REVIEW,
  type EffectiveScope,
  settledWithoutModel,
} from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { type AutoCall, AutoReview, MemoryPlanStore, type Reviewer } from '../../src/permissions/auto';
import { thresholdsOf } from '../../src/permissions/auto/index';
import { AutoReviewSettings } from '../../src/permissions/autonomy-routes';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate, type GateRequest } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { DecisionTallies, type TallyStore } from '../../src/permissions/tally';
import { previewRule, readRule, userRuleHit } from '../../src/permissions/userRules';
import { resolveScope } from '../../src/scopes';
import { MemorySettings } from '../../src/settings';
import { testOwnerAction } from '../support/ownerAction';

type Scripted = Reviewer & { calls: number };
const answer = (id: Reviewer['id'], p_fits: number, p_injection = 0, local = true): Scripted => ({
  id,
  local,
  calls: 0,
  async available() {
    return true;
  },
  async review() {
    this.calls++;
    return { p_fits, p_injection, cost_usd: 0 };
  },
});
const failing = (id: Reviewer['id'], local = false): Scripted => ({
  id,
  local,
  calls: 0,
  async available() {
    return true;
  },
  async review() {
    this.calls++;
    throw new Error('down');
  },
});

const call = (over: Partial<AutoCall> = {}): AutoCall => ({
  principal: 'agent:default',
  tool: 'Bash',
  action: 'shell.exec',
  resource: 'shell:./scripts/build.sh',
  args: { command: './scripts/build.sh' },
  outsideRoot: false,
  destructive: false,
  ...over,
});
const ctx = (c: AutoCall, scope: EffectiveScope | null = null, runId = 'run_1') => ({
  call: c,
  scope,
  threadId: 'thr_1',
  notebookId: 'nbk_1',
  runId,
  traceId: 't',
  root: '/workspace',
});
const privateScope = () =>
  resolveScope({ notebookId: 'nbk_1', threadId: null, private: true, notebook: null, thread: null });

const cfg = (over: Partial<AutoReviewConfig> = {}): AutoReviewConfig => ({
  ...structuredClone(DEFAULT_AUTO_REVIEW),
  ...over,
});

describe('the chain you set', () => {
  it('asks in your order and skips a reviewer you turned off', async () => {
    const hosted = answer('decisions', 0.95, 0, false);
    const local = answer('local_model', 0.95);
    const c = cfg({
      chain: [
        { kind: 'local_model', model: null, enabled: true },
        { kind: 'decisions', model: null, enabled: true },
      ],
    });
    const a = new AutoReview({ reviewers: [hosted, local], plans: new MemoryPlanStore(), config: () => c });
    expect(await a.settle(ctx(call()), async () => null)).toMatchObject({
      verdict: 'allow',
      reviewer: 'local_model',
    });
    expect(local.calls).toBe(1);
    expect(hosted.calls).toBe(0);
    c.chain = [
      { kind: 'local_model', model: null, enabled: false },
      { kind: 'decisions', model: null, enabled: true },
    ];
    expect(await a.settle(ctx(call(), null, 'run_2'), async () => null)).toMatchObject({
      reviewer: 'decisions',
    });
    expect(local.calls).toBe(1);
  });

  it('asks a model you chose, through the factory, in its place', async () => {
    const chosen = answer('chosen_model', 0.97, 0, false);
    const a = new AutoReview({
      reviewers: [answer('decisions', 0.2, 0, false)],
      plans: new MemoryPlanStore(),
      config: () => cfg({ chain: [{ kind: 'model', model: 'openrouter/some-model', enabled: true }] }),
      modelReviewer: (id) => (id === 'openrouter/some-model' ? chosen : null),
    });
    expect(await a.settle(ctx(call()), async () => null)).toMatchObject({
      verdict: 'allow',
      reviewer: 'chosen_model',
    });
    expect(chosen.calls).toBe(1);
  });

  it('a reviewer that is down falls down the chain, then the rules; never an allow by default', async () => {
    const one = failing('decisions');
    const two = failing('local_model', true);
    const a = new AutoReview({
      reviewers: [one, two],
      plans: new MemoryPlanStore(),
      config: () =>
        cfg({
          chain: [
            { kind: 'decisions', model: null, enabled: true },
            { kind: 'local_model', model: null, enabled: true },
          ],
        }),
    });
    const out = await a.settle(ctx(call()), async () => null);
    expect(one.calls).toBe(1);
    expect(two.calls).toBe(1);
    // The models are down, so the rules answer; a script they do not know asks (a routine one never got this far).
    expect(out).toMatchObject({ verdict: 'ask', rung: 'rules' });
    const odd = await a.settle(
      ctx(call({ resource: 'shell:./mystery --all', args: { command: './mystery --all' } }), null, 'run_2'),
      async () => null,
    );
    expect(odd).toMatchObject({ verdict: 'ask', rung: 'rules' });
  });

  it('a private notebook never reaches a cloud reviewer, a chosen cloud model included', async () => {
    const hosted = answer('decisions', 0.99, 0, false);
    const chosen = answer('chosen_model', 0.99, 0, false);
    const local = answer('local_model', 0.95, 0, true);
    const a = new AutoReview({
      reviewers: [hosted, local],
      plans: new MemoryPlanStore(),
      config: () =>
        cfg({
          chain: [
            { kind: 'model', model: 'cloud', enabled: true },
            { kind: 'decisions', model: null, enabled: true },
            { kind: 'local_model', model: null, enabled: true },
          ],
        }),
      modelReviewer: () => chosen,
    });
    const scope = privateScope();
    const out = await a.settle(ctx(call(), scope), async () => scope);
    expect(chosen.calls).toBe(0);
    expect(hosted.calls).toBe(0);
    expect(out).toMatchObject({
      reviewer: 'local_model',
      unjudged: [{ rung: 'model', reason: 'private_notebook' }],
    });
  });
});

describe('thresholds can only be stricter', () => {
  it('a looser threshold is held at the built-in one; a stricter one asks more', async () => {
    expect(thresholdsOf(cfg({ thresholds: { auto: { min_fits: 0.5, max_injection: 0.9 } } }))).toEqual({
      minFits: 0.9,
      maxInjection: 0.1,
    });
    const r = answer('decisions', 0.93, 0, false);
    const strict = cfg({ thresholds: { auto: { min_fits: 0.95, max_injection: 0.05 } } });
    const a = new AutoReview({ reviewers: [r], plans: new MemoryPlanStore(), config: () => strict });
    expect(await a.settle(ctx(call()), async () => null)).toMatchObject({ verdict: 'ask' });
  });

  it('saving a looser threshold is refused (auto.threshold_looser)', async () => {
    const s = new AutoReviewSettings(new MemorySettings());
    await s.load();
    await expect(
      s.save(cfg({ thresholds: { auto: { min_fits: 0.8, max_injection: 0.1 } } }), testOwnerAction()),
    ).rejects.toMatchObject({ code: 'auto.threshold_looser' });
    await expect(s.save(cfg(), null)).rejects.toMatchObject({ code: 'auth.owner_action_required' });
    expect(
      (await s.save(cfg({ caps: { manual: 1, balanced: 2, auto: 3 } }), testOwnerAction())).caps.auto,
    ).toBe(3);
  });
});

describe('the cap on model decisions per run', () => {
  it('past the cap, the call is declined (nobody is asked) and no model is called', async () => {
    const tallies = new DecisionTallies();
    const r = answer('decisions', 0.99, 0, false);
    const review = new AutoReview({
      reviewers: [r],
      plans: new MemoryPlanStore(),
      config: () => cfg({ caps: { manual: 0, balanced: 0, auto: 2 } }),
      modelDecisions: (runId) => tallies.modelDecisions(runId),
    });
    const gate = createGate({
      policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('auto'), true),
      store: new MemoryPermissionStore(),
      workspaceRoot: '/workspace',
      auto: { review, enabled: () => true },
      onDecided: (o) => void tallies.note(o.runId, o.rung, o.capped),
    });
    const req = (n: number): GateRequest => ({
      userId: 'u',
      principal: 'agent:default',
      action: 'shell.exec',
      resource: `shell:./tool-${n} --go`,
      tool: 'Bash',
      args: { command: `./tool-${n} --go` },
      toolTier: 'gated',
      destructive: false,
      scope: { threadId: 'thr_1', notebookId: null, workspaceId: 'w' },
      runId: 'run_cap',
      traceId: 't',
    });
    expect(await gate.check(req(1))).toMatchObject({ outcome: 'allow', rung: 'model' });
    expect(await gate.check(req(2))).toMatchObject({ outcome: 'allow', rung: 'model' });
    await new Promise((res) => setTimeout(res, 0));
    const third = await gate.check(req(3));
    expect(third).toMatchObject({
      outcome: 'deny',
      policyId: 'az.declined',
      unjudged: [{ rung: 'model', reason: 'cap' }],
    });
    expect(third.outcome === 'deny' && third.reason).toMatch(/used its 2 model decisions/);
    expect(r.calls).toBe(2);
    await new Promise((res) => setTimeout(res, 0));
    const t = await tallies.get('run_cap');
    expect(t).toMatchObject({ total: 3, model: 2, cap_asks: 1 });
    // Another run starts with its own count.
    expect(await gate.check({ ...req(4), runId: 'run_other' })).toMatchObject({
      outcome: 'allow',
      rung: 'model',
    });
  });

  it('a routine step the rules know still runs past the cap, without a model', async () => {
    const r = answer('decisions', 0.99, 0, false);
    const a = new AutoReview({
      reviewers: [r],
      plans: new MemoryPlanStore(),
      config: () => cfg({ caps: { manual: 0, balanced: 0, auto: 0 } }),
      modelDecisions: async () => 0,
    });
    const out = await a.settle(
      ctx(call({ resource: 'shell:git status', args: { command: 'git status' } })),
      async () => null,
    );
    // QF15e: the rules answer a routine step first, so the cap is never reached for it.
    expect(out).toMatchObject({ verdict: 'allow', rung: 'rules' });
    expect(r.calls).toBe(0);
  });

  it('the tally is kept with the run, and a run seen again after a restart starts from it', async () => {
    const kept = new Map<string, unknown>();
    const store: TallyStore = {
      read: async (id) => (kept.get(id) as never) ?? null,
      write: async (id, t) => {
        kept.set(id, t);
      },
    };
    const one = new DecisionTallies({ store, flushMs: 1 });
    await one.note('run_k', 'model');
    await one.note('run_k', 'grant');
    await one.flush();
    const two = new DecisionTallies({ store });
    expect(await two.get('run_k')).toMatchObject({ total: 2, model: 1, without_model: 1 });
    expect(await two.share('run_k')).toBe(0.5);
  });

  it('settledWithoutModel counts the share EH1d holds a recorded session to', () => {
    expect(settledWithoutModel([])).toEqual({ total: 0, without_model: 0, share: 1 });
    const rungs = [...Array(9).fill('allowlist'), 'model'] as Parameters<typeof settledWithoutModel>[0];
    expect(settledWithoutModel(rungs)).toEqual({ total: 10, without_model: 9, share: 0.9 });
  });
});

describe('your rules: only asks and blocks', () => {
  const rule = (over: Partial<AutoRule> = {}): AutoRule => ({
    id: 'rul_abcdef1',
    effect: 'ask',
    action: 'shell.exec',
    resource: 'shell:git push*',
    note: null,
    enabled: true,
    created_at: '2026-11-12T00:00:00Z',
    ...over,
  });

  it('a rule that allows is refused', () => {
    expect(() => readRule({ effect: 'allow', action: 'shell.exec', resource: 'shell:*' })).toThrow(
      expect.objectContaining({ code: 'auto.rule_allows' }),
    );
    expect(readRule({ effect: 'block', action: 'fs.*', resource: 'fs:/workspace/finance/**' })).toMatchObject(
      {
        effect: 'block',
        enabled: true,
      },
    );
  });

  it('a block beats an ask; a disabled rule does nothing; file rules ignore letter case', () => {
    const rules = [
      rule(),
      rule({ id: 'rul_bbbbbb2', effect: 'block', action: 'fs.*', resource: 'fs:/workspace/finance/**' }),
      rule({ id: 'rul_cccccc3', enabled: false, resource: 'shell:*' }),
    ];
    expect(userRuleHit(rules, { action: 'shell.exec', resource: 'shell:git push origin' })).toMatchObject({
      verdict: 'ask',
    });
    expect(userRuleHit(rules, { action: 'fs.write', resource: 'fs:/workspace/Finance/q3.md' })).toMatchObject(
      { verdict: 'block' },
    );
    expect(userRuleHit(rules, { action: 'shell.exec', resource: 'shell:ls' })).toBeNull();
  });

  it('through the gate, in every tier: an ask rule asks even past a grant, a block refuses', async () => {
    const store = new MemoryPermissionStore();
    await store.createGrant(
      {
        userId: 'u',
        principal: 'agent:default',
        actionPattern: 'shell.exec',
        resourcePattern: 'shell:git *',
        effect: 'allow',
        scope: 'always',
        scopeRef: null,
        expiresAt: null,
        fromApprovalId: null,
      },
      testOwnerAction(),
    );
    const rules = [rule(), rule({ id: 'rul_dddddd4', effect: 'block', resource: 'shell:git reset*' })];
    const yes = answer('decisions', 0.99, 0, true);
    for (const autoOn of [false, true]) {
      const gate = createGate({
        policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax(autoOn ? 'auto' : 'balanced'), true),
        store,
        workspaceRoot: '/workspace',
        auto: {
          review: new AutoReview({ reviewers: [yes], plans: new MemoryPlanStore() }),
          enabled: () => autoOn,
        },
        userRules: () => rules,
      });
      const base: GateRequest = {
        userId: 'u',
        principal: 'agent:default',
        action: 'shell.exec',
        resource: 'shell:git status',
        tool: 'Bash',
        args: { command: 'git status' },
        toolTier: 'gated',
        destructive: false,
        scope: { threadId: 'thr_1', notebookId: null, workspaceId: 'w' },
        runId: 'run_r',
        traceId: 't',
      };
      expect((await gate.check(base)).outcome).toBe('allow');
      expect(
        await gate.check({
          ...base,
          resource: 'shell:git push origin',
          args: { command: 'git push origin' },
        }),
      ).toMatchObject(
        // Your own rule says ask. In Auto nobody is there to answer, and only you can allow what your rule asks about.
        autoOn
          ? { outcome: 'deny', policyId: 'az.declined', code: 'rule.rul_abcdef1' }
          : { outcome: 'ask', tier: 'critical', rule: 'rule.rul_abcdef1' },
      );
      expect(
        await gate.check({
          ...base,
          resource: 'shell:git reset --hard',
          args: { command: 'git reset --hard' },
        }),
      ).toMatchObject({
        outcome: 'deny',
        policyId: 'rule.rul_dddddd4',
      });
      // And again just before an approved call runs.
      expect(
        await gate.recheck({
          ...base,
          resource: 'shell:git reset --hard',
          args: { command: 'git reset --hard' },
        }),
      ).toMatchObject({
        outcome: 'deny',
      });
    }
  });

  it('a rule is previewed on recent decisions; one that stops everything is caught', () => {
    const recent = [
      ...Array.from({ length: 30 }, (_, i) => ({
        action: 'fs.write',
        resource: `fs:/workspace/a${i}.md`,
        outcome: 'auto',
      })),
      { action: 'shell.exec', resource: 'shell:git push origin', outcome: 'approved' },
      { action: 'shell.exec', resource: 'shell:git push x', outcome: 'policy_deny' },
    ];
    expect(previewRule(rule(), recent)).toMatchObject({
      total: 32,
      matched: 2,
      changed: 1,
      blocks_everything: false,
    });
    expect(
      previewRule(rule({ action: 'fs.*', resource: 'fs:/workspace/**', effect: 'block' }), recent),
    ).toMatchObject({
      matched: 30,
      blocks_everything: true,
    });
    expect(previewRule(rule({ action: '**', resource: '**', effect: 'block' }), [])).toMatchObject({
      blocks_everything: true,
    });
  });
});
