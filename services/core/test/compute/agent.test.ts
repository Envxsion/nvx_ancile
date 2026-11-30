/**
 * ------------------------------------------------------------------
 *  Title    |  Agents and GPU nodes: every check and edge case
 *  Ref      |  CT1 · docs/permissions.md (Compute for agents)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One test per rule in the brief (reuse first, a reason,
 *           |  cost and the daily cap, the node limit and a missing
 *           |  provider, idle stop, terminate) and per edge case (the
 *           |  Controller down, no capacity, a node starting, two runs
 *           |  at once, a private notebook, a run that ends, a node
 *           |  another thread uses). Each can fail.
 *  How      |  A fake Controller and a fake provider (no node, no
 *           |  network, no money; noNetwork() fails any real call).
 * ------------------------------------------------------------------
 */

import type { EffectiveScope } from '@nvx/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMPUTE_ACTIONS, ComputeAgent, type ComputeCaps } from '../../src/compute/agent';
import { gpuFits, nextFits } from '../../src/compute/gpu';
import { reasonProblem } from '../../src/permissions/reason';
import { MemoryRunLedger } from '../../src/runs/ledger';
import { MemorySettings } from '../../src/settings';
import { FakeController, node, noNetwork } from './fake-controller';

let restore: () => void;
beforeAll(() => {
  restore = noNetwork();
});
afterAll(() => restore());

const GOOD = 'Run the 32B evaluation the person asked for, which needs a 48 GB card';
const A6000 = 'NVIDIA RTX A6000';
const CAPS: ComputeCaps = { compute_usd_per_day: 5, compute_nodes_max: 2 };

let n = 0;
function setup(caps: ComputeCaps = CAPS, now: () => number = Date.now) {
  const ctl = new FakeController();
  const settings = new MemorySettings();
  const live = { ...caps };
  const effects = new MemoryRunLedger();
  const agent = new ComputeAgent({ client: ctl, settings, caps: () => live, now, effects });
  const [list, create, act] = agent.tools() as [
    ReturnType<ComputeAgent['tools']>[number],
    ReturnType<ComputeAgent['tools']>[number],
    ReturnType<ComputeAgent['tools']>[number],
  ];
  const ctx = (thread: string | null = 't1') => ({
    idempotencyKey: `idem-${++n}-aaaaaaaa`,
    signal: new AbortController().signal,
    scope: { threadId: thread },
    runId: 'run_1',
  });
  const assess = (
    action: string,
    args: unknown,
    thread: string | null = 't1',
    effective: EffectiveScope | null = null,
  ) =>
    agent.assess({
      action,
      args,
      scope: { threadId: thread, notebookId: null, workspaceId: 'w' },
      effective,
    });
  const make = (over: Record<string, unknown> = {}) => ({
    reason: GOOD,
    gpu_type_id: A6000,
    template_id: 'vllm-qwen',
    ...over,
  });
  return { ctl, settings, effects, caps: live, agent, list, create, act, ctx, assess, make };
}

/** The first node the fake Controller holds (a test that expects one). */
function firstNode(t: { ctl: FakeController }) {
  const n = t.ctl.nodes[0];
  if (!n) throw new Error('the test expected a node');
  return n;
}

describe('the reason', () => {
  it('asks for none, for a stock phrase and for a short one, and accepts a real one', () => {
    expect(reasonProblem('')).toMatch(/no reason/);
    expect(reasonProblem(undefined)).toMatch(/no reason/);
    for (const r of [
      'needed',
      'For the task',
      'for the task at hand.',
      'because',
      'test',
      'as requested',
      'ok go',
    ])
      expect(reasonProblem(r), r).not.toBeNull();
    expect(reasonProblem(GOOD)).toBeNull();
  });
});

describe('GPU classes', () => {
  it('a faster or bigger card fits a request for a smaller one, not the other way', () => {
    const a6000 = { name: A6000, count: 1 };
    expect(gpuFits({ name: 'NVIDIA A100 80GB PCIe', count: 1 }, a6000)).toBe(true);
    expect(gpuFits({ name: 'NVIDIA GeForce RTX 4090', count: 1 }, a6000)).toBe(false);
    expect(gpuFits({ name: 'NVIDIA A100 80GB PCIe', count: 1 }, { name: A6000, count: 2 })).toBe(false);
    expect(nextFits(A6000)[0]?.vram_gb).toBeGreaterThanOrEqual(48);
  });
});

describe('RL1c: the run ledger records what was done', () => {
  it('a start records the listed rate and an estimate for the hours expected; a stop records neither', async () => {
    const t = setup();
    await t.create.execute(t.make(), t.ctx());
    firstNode(t).observed_state = 'stopped';
    await t.act.execute({ node: firstNode(t).id, action: 'start', reason: GOOD, expected_hours: 2 }, t.ctx());
    const started = t.effects.compute.at(-1)?.effect;
    expect(started).toMatchObject({ action: 'start', by: 'agent', node_id: firstNode(t).id });
    expect(started?.estimated_usd).toBeCloseTo(firstNode(t).hourly_rate * 2, 6);
    firstNode(t).observed_state = 'running';
    await t.act.execute({ node: firstNode(t).id, action: 'stop', reason: GOOD }, t.ctx());
    expect(t.effects.compute.at(-1)?.effect).toMatchObject({
      action: 'stop',
      estimated_usd: null,
      rate_usd_hour: null,
    });
  });

  it('a ledger that fails never stops the action', async () => {
    const t = setup();
    t.effects.recordCompute = async () => {
      throw new Error('db away');
    };
    const out = (await t.create.execute(t.make(), t.ctx())) as { created: boolean };
    expect(out.created).toBe(true);
  });
});

describe('check 1: reuse first', () => {
  it('refuses a new node when a running one of the same template fits, naming it', async () => {
    const t = setup();
    await t.create.execute(t.make(), t.ctx());
    const hit = await t.assess(COMPUTE_ACTIONS.create, t.make({ gpu_type_id: 'NVIDIA RTX A5000' }));
    // a bigger card than asked for fits, because the same template runs on it
    expect(hit).toMatchObject({ verdict: 'block', rule: 'compute.reuse' });
    expect(hit?.reason).toContain(t.ctl.nodes[0]?.name);
  });

  it('says to start a stopped node, not to create another', async () => {
    const t = setup();
    await t.create.execute(t.make(), t.ctx());
    firstNode(t).observed_state = 'stopped';
    const hit = await t.assess(COMPUTE_ACTIONS.create, t.make());
    expect(hit).toMatchObject({ verdict: 'block', rule: 'compute.reuse' });
    expect(hit?.reason).toMatch(/stopped/);
    expect(hit?.reason).toMatch(/Start it/);
  });

  it('allows a different template (a different fit), and keeps the reason it was given', async () => {
    const t = setup();
    await t.create.execute(t.make(), t.ctx());
    const other = t.make({ template_id: 'comfyui', reason: 'Render the batch of images the person queued' });
    expect(await t.assess(COMPUTE_ACTIONS.create, other)).toBeNull();
    await t.create.execute(other, t.ctx());
    // RL1c: what was done and why is in the run ledger, as an effect on the run that asked; the setting keeps no log.
    const last = t.effects.compute.at(-1);
    expect(last?.effect.reason).toBe('Render the batch of images the person queued');
    expect(last).toMatchObject({ runId: 'run_1', threadId: 't1', effect: { action: 'create', by: 'agent' } });
    expect(last?.effect.rate_usd_hour).toBeGreaterThan(0);
    expect(last?.effect.estimated_usd).toBeCloseTo((last?.effect.rate_usd_hour ?? 0) * 1, 6);
    expect(await t.settings.get('compute.agent_ledger')).not.toHaveProperty('log');
  });

  it('a node made by hand with the same GPU is a possible fit: refused unless it says what the node lacks, then it asks', async () => {
    const t = setup();
    t.ctl.nodes.push(node({ id: 'mine', name: 'Studio A6000', observed_state: 'stopped' }));
    const refused = await t.assess(COMPUTE_ACTIONS.create, t.make());
    expect(refused).toMatchObject({ verdict: 'block', rule: 'compute.reuse' });
    expect(refused?.reason).toContain('Studio A6000');
    expect(refused?.reason).toContain('why_not_existing');
    const stated = await t.assess(
      COMPUTE_ACTIONS.create,
      t.make({ why_not_existing: 'It has no vLLM image and I need the 0.11 server running' }),
    );
    expect(stated).toMatchObject({ verdict: 'ask', rule: 'compute.different_fit' });
    // "needed" is not a statement of what it lacks
    expect(await t.assess(COMPUTE_ACTIONS.create, t.make({ why_not_existing: 'needed' }))).toMatchObject({
      verdict: 'block',
    });
  });

  it('a terminated or errored node does not count as a fit', async () => {
    const t = setup();
    t.ctl.nodes.push(
      node({ id: 'dead', observed_state: 'terminated' }),
      node({ id: 'bad', observed_state: 'error' }),
    );
    expect(await t.assess(COMPUTE_ACTIONS.create, t.make())).toBeNull();
  });
});

describe('check 2: a reason is required', () => {
  it('asks when it is empty, missing or generic; passes a real one', async () => {
    const t = setup();
    for (const reason of ['', 'needed', 'for the task'])
      expect(await t.assess(COMPUTE_ACTIONS.create, t.make({ reason })), reason).toMatchObject({
        verdict: 'ask',
        rule: 'compute.reason',
      });
    const { reason: _gone, ...noReason } = t.make();
    expect(await t.assess(COMPUTE_ACTIONS.create, noReason)).toMatchObject({ rule: 'compute.reason' });
    expect(await t.assess(COMPUTE_ACTIONS.create, t.make())).toBeNull();
  });

  it('asks for a node action with no real reason, and passes a start with one', async () => {
    const t = setup();
    t.ctl.nodes.push(node({ id: 'a', observed_state: 'running' }));
    expect(
      await t.assess(COMPUTE_ACTIONS.action, { node: 'a', action: 'stop', reason: 'needed' }),
    ).toMatchObject({
      rule: 'compute.reason',
    });
    expect(await t.assess(COMPUTE_ACTIONS.action, { node: 'a', action: 'stop', reason: GOOD })).toBeNull();
  });

  it('shows the reason, the price, the estimate and the day so far in the approval', async () => {
    const t = setup();
    t.ctl.total = 0.4;
    const p = (await t.create.preview?.(t.make({ expected_hours: 2 }))) as Record<string, string>;
    expect(p.reason).toBe(GOOD);
    expect(p.price_per_hour).toContain('$0.79');
    expect(p.estimate_for_this_run).toContain('$1.58');
    expect(p.spend_today).toBeDefined();
    expect(p.daily_cap).toBe('$5.00');
    expect(p.stops_when_idle).toBe('15 minutes');
  });
});

describe('check 3: cost and the daily cap', () => {
  it('asks above half the cap and refuses above the cap, counting today so far', async () => {
    const t = setup({ compute_usd_per_day: 4, compute_nodes_max: 2 });
    // $0.79 for an hour: well under half of $4
    expect(await t.assess(COMPUTE_ACTIONS.create, t.make())).toBeNull();
    // 3 hours is $2.37: over half
    expect(await t.assess(COMPUTE_ACTIONS.create, t.make({ expected_hours: 3 }))).toMatchObject({
      verdict: 'ask',
      rule: 'compute.spend_half',
    });
    // 6 hours is $4.74: over the cap
    const over = await t.assess(COMPUTE_ACTIONS.create, t.make({ expected_hours: 6 }));
    expect(over).toMatchObject({ verdict: 'block', rule: 'compute.daily_cap' });
    expect(over?.reason).toMatch(/Safety limits/);
  });

  it("counts what was spent earlier today (the Controller's total since the first look)", async () => {
    const t = setup({ compute_usd_per_day: 4, compute_nodes_max: 2 });
    t.ctl.total = 10; // earlier days this month
    expect(await t.assess(COMPUTE_ACTIONS.create, t.make())).toBeNull(); // first look: today starts at 0
    t.ctl.total = 13.5; // $3.50 spent since
    expect(await t.assess(COMPUTE_ACTIONS.create, t.make())).toMatchObject({
      verdict: 'block',
      rule: 'compute.daily_cap',
    });
  });

  it('a raised cap lets the same call through', async () => {
    const t = setup({ compute_usd_per_day: 4, compute_nodes_max: 2 });
    const args = t.make({ expected_hours: 6 });
    expect(await t.assess(COMPUTE_ACTIONS.create, args)).toMatchObject({ verdict: 'block' });
    t.caps.compute_usd_per_day = 20;
    expect(await t.assess(COMPUTE_ACTIONS.create, args)).toBeNull();
  });

  it('what an agent started today counts even before the Controller shows it', async () => {
    const t = setup({ compute_usd_per_day: 2, compute_nodes_max: 8 });
    await t.create.execute(
      t.make({ expected_hours: 1.5, gpu_type_id: 'NVIDIA RTX A5000', template_id: 'a' }),
      t.ctx(),
    );
    // $0.27 x 1.5 so far; an A100 for an hour is $1.64: over $2
    const hit = await t.assess(
      COMPUTE_ACTIONS.create,
      t.make({ gpu_type_id: 'NVIDIA A100 80GB PCIe', template_id: 'b' }),
    );
    expect(hit).toMatchObject({ rule: 'compute.daily_cap' });
  });

  it('starting a stopped node is counted the same way', async () => {
    const t = setup({ compute_usd_per_day: 1, compute_nodes_max: 2 });
    t.ctl.nodes.push(node({ id: 'a', observed_state: 'stopped', hourly_rate: 2 }));
    expect(
      await t.assess(COMPUTE_ACTIONS.action, { node: 'a', action: 'start', reason: GOOD }),
    ).toMatchObject({
      rule: 'compute.daily_cap',
    });
  });

  it('counts an unknown GPU high, so it asks', async () => {
    const t = setup({ compute_usd_per_day: 20, compute_nodes_max: 2 });
    const hit = await t.assess(COMPUTE_ACTIONS.create, t.make({ gpu_type_id: 'Acme Quantum X9' }));
    expect(hit).toMatchObject({ verdict: 'ask', rule: 'compute.unknown_gpu' });
  });
});

describe('check 4: limits and the provider key', () => {
  it('refuses another running node at the limit, naming the ones running', async () => {
    const t = setup();
    t.ctl.nodes.push(
      node({ id: 'a', name: 'Alpha' }),
      node({ id: 'b', name: 'Beta', gpu_type: 'NVIDIA H200' }),
    );
    const hit = await t.assess(
      COMPUTE_ACTIONS.create,
      t.make({ gpu_type_id: 'NVIDIA L4', template_id: 'x', reason: GOOD }),
    );
    // both existing nodes fit an L4 (bigger), so reuse speaks first; make them a different class
    expect(hit).toMatchObject({ verdict: 'block' });
    const t2 = setup();
    t2.ctl.nodes.push(
      node({ id: 'a', name: 'Alpha', gpu_type: 'Unlisted card 1' }),
      node({ id: 'b', name: 'Beta', gpu_type: 'Unlisted card 2' }),
    );
    const limited = await t2.assess(COMPUTE_ACTIONS.create, t2.make());
    expect(limited).toMatchObject({ verdict: 'block', rule: 'compute.node_limit' });
    expect(limited?.reason).toContain('Alpha');
    expect(limited?.reason).toContain('Beta');
  });

  it('refuses a start at the limit too', async () => {
    const t = setup();
    t.ctl.nodes.push(
      node({ id: 'a', gpu_type: 'Unlisted card 1' }),
      node({ id: 'b', gpu_type: 'Unlisted card 2' }),
      node({ id: 'c', observed_state: 'stopped' }),
    );
    expect(
      await t.assess(COMPUTE_ACTIONS.action, { node: 'c', action: 'start', reason: GOOD }),
    ).toMatchObject({
      rule: 'compute.node_limit',
    });
  });

  it('refuses when no provider key is connected, with where to add it', async () => {
    const t = setup();
    t.ctl.provider = { kind: 'fake', connected: true, detail: 'sample nodes' };
    const hit = await t.assess(COMPUTE_ACTIONS.create, t.make());
    expect(hit).toMatchObject({ verdict: 'block', rule: 'compute.no_provider' });
    expect(hit?.reason).toMatch(/Settings → Models → Where models run/);
    t.ctl.provider = { kind: 'runpod', connected: false, detail: 'no key' };
    expect(await t.assess(COMPUTE_ACTIONS.create, t.make())).toMatchObject({ rule: 'compute.no_provider' });
  });
});

describe('check 5: idle stop is required', () => {
  it('sets a 15 minute idle rule on the new node by default', async () => {
    const t = setup();
    const out = (await t.create.execute(t.make(), t.ctx())) as { created: boolean; node_id: string };
    expect(out.created).toBe(true);
    expect(t.ctl.rules).toHaveLength(1);
    expect(t.ctl.rules[0]).toMatchObject({
      kind: 'idle_timeout',
      enabled: true,
      config: { node_ids: [out.node_id], idle_minutes: 15 },
    });
  });

  it('cannot be turned off or set outside 5 to 120', async () => {
    const t = setup();
    for (const v of [0, -1, 1, 500, null, false, 'off'])
      expect(
        await t.assess(COMPUTE_ACTIONS.create, t.make({ idle_stop_minutes: v })),
        String(v),
      ).toMatchObject({
        verdict: 'block',
        rule: 'compute.args',
      });
    await expect(t.create.execute(t.make({ idle_stop_minutes: 0 }), t.ctx())).rejects.toMatchObject({
      code: 'compute.args',
    });
    expect(t.ctl.nodes).toHaveLength(0);
    expect(await t.assess(COMPUTE_ACTIONS.create, t.make({ idle_stop_minutes: 5 }))).toBeNull();
  });

  it('a node that cannot get its idle rule is stopped again, not left running', async () => {
    const t = setup();
    t.ctl.ruleFails = true;
    await expect(t.create.execute(t.make(), t.ctx())).rejects.toMatchObject({
      code: 'compute.idle_rule_failed',
    });
    expect(t.ctl.nodes[0]?.observed_state).toBe('stopped');
  });

  it('starting a node that no rule covers adds one', async () => {
    const t = setup();
    t.ctl.nodes.push(node({ id: 'a', observed_state: 'stopped' }));
    await t.act.execute({ node: 'a', action: 'start', reason: GOOD }, t.ctx());
    expect(t.ctl.rules[0]).toMatchObject({
      kind: 'idle_timeout',
      config: { node_ids: ['a'], idle_minutes: 15 },
    });
  });

  it('an existing rule that covers the node is left alone', async () => {
    const t = setup();
    t.ctl.nodes.push(node({ id: 'a', observed_state: 'stopped' }));
    t.ctl.rules.push({
      id: 'r0',
      kind: 'idle_timeout',
      enabled: true,
      config: { node_ids: '*', idle_minutes: 30 },
    });
    await t.act.execute({ node: 'a', action: 'start', reason: GOOD }, t.ctx());
    expect(t.ctl.rules).toHaveLength(1);
  });
});

describe('check 6: terminate always asks', () => {
  it('asks for a terminate whatever the node and reason', async () => {
    const t = setup();
    t.ctl.nodes.push(node({ id: 'a', observed_state: 'stopped' }));
    const hit = await t.assess(COMPUTE_ACTIONS.action, { node: 'a', action: 'terminate', reason: GOOD });
    expect(hit).toMatchObject({ verdict: 'ask', rule: 'compute.terminate' });
    expect(hit?.reason).toMatch(/disk/);
  });

  it('stop and restart of a node nobody else uses follow the preset: no rule hit', async () => {
    const t = setup();
    t.ctl.nodes.push(node({ id: 'a' }));
    expect(await t.assess(COMPUTE_ACTIONS.action, { node: 'a', action: 'stop', reason: GOOD })).toBeNull();
    expect(await t.assess(COMPUTE_ACTIONS.action, { node: 'a', action: 'restart', reason: GOOD })).toBeNull();
  });

  it('a terminate that is approved really terminates, and forgets the node', async () => {
    const t = setup();
    t.ctl.nodes.push(node({ id: 'a' }));
    const out = (await t.act.execute({ node: 'a', action: 'terminate', reason: GOOD }, t.ctx())) as {
      done: boolean;
    };
    expect(out.done).toBe(true);
    expect(t.ctl.sent(/actions/)[0]?.body).toMatchObject({ action: 'terminate' });
  });
});

describe('edge cases', () => {
  it('the Controller cannot be reached: one clear block, then no further calls for a while', async () => {
    const t = setup();
    t.ctl.down = true;
    const first = await t.assess(COMPUTE_ACTIONS.create, t.make());
    expect(first).toMatchObject({ verdict: 'block', rule: 'compute.unavailable' });
    expect(first?.reason).toMatch(/not answering/);
    const callsAfterFirst = t.ctl.calls.length;
    for (let i = 0; i < 20; i++) await t.assess(COMPUTE_ACTIONS.create, t.make());
    expect(t.ctl.calls.length).toBe(callsAfterFirst);
  });

  it('after the pause the Controller is asked again', async () => {
    let clock = 1_000_000;
    const t = setup(CAPS, () => clock);
    t.ctl.down = true;
    await t.assess(COMPUTE_ACTIONS.create, t.make());
    t.ctl.down = false;
    clock += 31_000;
    expect(await t.assess(COMPUTE_ACTIONS.create, t.make())).toBeNull();
  });

  it('compute not set up at all is a block with the setup words', async () => {
    const t = setup();
    t.ctl.configured = false;
    t.ctl.get = (async () => {
      const { notConfigured } = await import('../../src/compute/controller');
      throw notConfigured();
    }) as never;
    expect(await t.assess(COMPUTE_ACTIONS.create, t.make())).toMatchObject({
      rule: 'compute.not_configured',
    });
  });

  it('the provider is out of that GPU: nothing is created, and the next fit is offered and said', async () => {
    const t = setup();
    t.ctl.outOf.add(A6000);
    const out = (await t.create.execute(t.make(), t.ctx())) as {
      created: boolean;
      next_fit: { gpu_type_id: string; vram_gb: number }[];
      advice: string;
    };
    expect(out.created).toBe(false);
    expect(out.next_fit.length).toBeGreaterThan(0);
    expect(out.next_fit.every((g) => g.vram_gb >= 48)).toBe(true);
    expect(out.advice).toMatch(/next fit/i);
    expect(t.ctl.nodes).toHaveLength(0);
    expect(t.ctl.rules).toHaveLength(0);
  });

  it('a node that is starting: creating another is refused with "wait", and starting it is a no-op', async () => {
    const t = setup();
    await t.create.execute(t.make(), t.ctx());
    expect(t.ctl.nodes[0]?.observed_state).toBe('starting');
    const hit = await t.assess(COMPUTE_ACTIONS.create, t.make());
    expect(hit?.reason).toMatch(/still starting/);
    expect(hit?.reason).toMatch(/do not create another/);
    const before = t.ctl.sent(/actions/).length;
    const out = (await t.act.execute({ node: firstNode(t).id, action: 'start', reason: GOOD }, t.ctx())) as {
      done: boolean;
    };
    expect(out.done).toBe(false);
    expect(t.ctl.sent(/actions/).length).toBe(before);
  });

  it('two runs asking at once: one creates and the other is told to use that node', async () => {
    const t = setup();
    const [a, b] = await Promise.allSettled([
      t.create.execute(t.make(), t.ctx('thread_a')),
      t.create.execute(t.make(), t.ctx('thread_b')),
    ]);
    const fulfilled = [a, b].filter((r) => r.status === 'fulfilled');
    const rejected = [a, b].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({ code: 'compute.reuse' });
    expect(t.ctl.nodes).toHaveLength(1);
  });

  it('a private notebook gets nothing: every compute tool is refused, the read too', async () => {
    const t = setup();
    const priv = { private: true, scope: { data_leaves_machine: false } } as unknown as EffectiveScope;
    for (const [action, args] of [
      [COMPUTE_ACTIONS.nodes, {}],
      [COMPUTE_ACTIONS.create, t.make()],
      [COMPUTE_ACTIONS.action, { node: 'a', action: 'stop', reason: GOOD }],
    ] as const) {
      const hit = await t.assess(action, args, 't1', priv);
      expect(hit, action).toMatchObject({ verdict: 'block', rule: 'compute.private' });
    }
    expect(t.ctl.calls).toHaveLength(0);
  });

  it("a run that ends: the idle rule is the Controller's and stays, so the node still stops", async () => {
    const t = setup();
    const out = (await t.create.execute(t.make(), t.ctx('thread_a'))) as { node_id: string };
    // nothing in the agent ties the rule to the run: it sits in the Controller keyed to the node
    expect(
      t.ctl.rules.filter(
        (r) =>
          r.kind === 'idle_timeout' && r.config.node_ids !== '*' && r.config.node_ids.includes(out.node_id),
      ),
    ).toHaveLength(1);
    const ledger = await t.settings.get<{ nodes: Record<string, { run: string | null }> }>(
      'compute.agent_ledger',
    );
    expect(ledger?.nodes[out.node_id]?.run).toBe('run_1');
  });

  it('an agent stopping a node another thread is using: asks, and names that thread', async () => {
    const t = setup();
    const made = (await t.create.execute(t.make(), t.ctx('thread_a'))) as { node_id: string };
    firstNode(t).observed_state = 'running';
    const hit = await t.assess(
      COMPUTE_ACTIONS.action,
      { node: made.node_id, action: 'stop', reason: GOOD },
      'thread_b',
    );
    expect(hit).toMatchObject({ verdict: 'ask', rule: 'compute.in_use' });
    expect(hit?.reason).toContain('thread_a');
    // the thread that is using it may stop it without that question
    expect(
      await t.assess(
        COMPUTE_ACTIONS.action,
        { node: made.node_id, action: 'stop', reason: GOOD },
        'thread_a',
      ),
    ).toBeNull();
  });

  it('a node that does not exist, or is gone, is refused with where to look', async () => {
    const t = setup();
    t.ctl.nodes.push(node({ id: 'old', observed_state: 'terminated' }));
    expect(
      await t.assess(COMPUTE_ACTIONS.action, { node: 'nope', action: 'stop', reason: GOOD }),
    ).toMatchObject({
      rule: 'compute.node_missing',
    });
    expect(
      await t.assess(COMPUTE_ACTIONS.action, { node: 'old', action: 'start', reason: GOOD }),
    ).toMatchObject({
      rule: 'compute.node_gone',
    });
  });

  it("a call whose arguments are not the tool's shape is a block, not a crash", async () => {
    const t = setup();
    expect(await t.assess(COMPUTE_ACTIONS.create, 'drop table')).toMatchObject({ rule: 'compute.args' });
    expect(await t.assess(COMPUTE_ACTIONS.action, { node: 'a', action: 'format' })).toMatchObject({
      rule: 'compute.args',
    });
    expect(await t.assess(COMPUTE_ACTIONS.create, t.make({ extra: 1 }))).toMatchObject({
      rule: 'compute.args',
    });
  });

  it('other tools are not its business', async () => {
    const t = setup();
    expect(await t.assess('fs.write', { path: 'a' })).toBeNull();
    expect(t.ctl.calls).toHaveLength(0);
  });
});

describe('the read tool', () => {
  it('lists state, GPU, price, idle rule, what uses each node, and today against the cap', async () => {
    const t = setup();
    const made = (await t.create.execute(t.make(), t.ctx('thread_a'))) as { node_id: string };
    t.ctl.nodes.push(node({ id: 'mine', name: 'Studio', observed_state: 'stopped' }));
    const out = (await t.list.execute({}, t.ctx('thread_b'))) as {
      daily_cap: string;
      node_limit: number;
      nodes: { id: string; idle_stop_minutes: number | null; used_by: string[]; made_by_an_agent: boolean }[];
    };
    expect(out.daily_cap).toBe('$5.00');
    expect(out.node_limit).toBe(2);
    const mine = out.nodes.find((x) => x.id === made.node_id);
    expect(mine).toMatchObject({ idle_stop_minutes: 15, made_by_an_agent: true });
    expect(mine?.used_by).toEqual(['thread thread_a']);
    expect(out.nodes.find((x) => x.id === 'mine')).toMatchObject({
      idle_stop_minutes: null,
      made_by_an_agent: false,
    });
    expect(t.list.readOnly).toBe(true);
    expect(t.list.tier).toBe('auto');
  });
});
