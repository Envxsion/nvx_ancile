/**
 * PS1 + FB1: one place that picks. Your order within a class, a limit reached moving to the next source
 * with a seam note, the three all-out choices, a pinned source following its fallback, the ladder, and a
 * private notebook keeping to its own machines. Offline only.
 */

import type { ModelConfig } from '@nvx/contracts';
import { AncileError } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { Ladder } from '../../src/fabric/ladder';
import { applyOrder } from '../../src/fabric/order';
import { MemorySettings } from '../../src/settings';
import { claudeOrder, creditStatus, ids, NOW, nodeQwen, planLimits, win, world } from './world';

const weekAt = (percent: number) => planLimits([win('five_hour', 10, 3), win('seven_day', percent, 72)]);

describe('your order', () => {
  it('changes nothing until you save an order', async () => {
    const { registry } = await world();
    expect(ids(registry.chain('chat.default'))).toEqual([
      'claude-code/sonnet',
      'anthropic/claude-sonnet-5-5',
      'openai/gpt-5.5',
    ]);
  });

  it('puts equal models in your order and leaves the rest of the chain where routing put it', async () => {
    const order = claudeOrder();
    order.entries = [
      order.entries[3],
      order.entries[1],
      order.entries[0],
      order.entries[2],
    ] as typeof order.entries;
    const { registry } = await world({ orders: [order] });
    const chain = ids(registry.chain('chat.default'));
    // OpenRouter first, then the credit, then the plan: all Sonnet. GPT stays behind them.
    expect(chain[0]).toBe('openrouter/anthropic/claude-sonnet-5.5');
    expect(chain.indexOf('claude-code/sonnet')).toBeGreaterThan(chain.indexOf('anthropic/claude-sonnet-5-5'));
    expect(chain.at(-1)).toBe('openai/gpt-5.5');
  });

  it('never uses a source you switched off, wherever it sits', async () => {
    const order = claudeOrder();
    (order.entries[0] as { on: boolean }).on = false;
    const { registry } = await world({ orders: [order] });
    expect(ids(registry.chain('chat.default'))).not.toContain('claude-code/sonnet');
  });
});

describe('limits', () => {
  it('moves to the next source at your limit, with a seam note in words', async () => {
    const { registry, fabric } = await world({
      limits: weekAt(85),
      orders: [claudeOrder({ limits: { 'claude.plan': { kind: 'percent', window: 'week', percent: 80 } } })],
    });
    const r = registry.route('chat.default', null, { interactive: true });
    expect(r.chain[0]?.id).toMatch(/sonnet/);
    expect(registry.sourceOf(r.chain[0]?.id ?? '')).toBe('claude.credit');
    expect(ids(r.chain)).not.toContain('claude-code/sonnet');
    expect(r.seams).toEqual([
      expect.objectContaining({
        from_source: 'claude.plan',
        to_source: 'claude.credit',
        cause: 'limit',
        words:
          'Claude Max plan reached your limit (80% of the weekly limit), so Included credit answers from here.',
      }),
    ]);
    const snap = await fabric.snapshot();
    expect(snap.meters.find((m) => m.source === 'claude.plan')).toMatchObject({
      state: 'at_limit',
      words: '85% used, stops at 80%',
    });
    expect(snap.health.attention).toBe(true);
  });

  it("counts a dollar limit from Ancile's receipts, and says the room left may be lower", async () => {
    const w = await world({
      orders: [claudeOrder({ limits: { 'claude.credit': { kind: 'usd', per: 'cycle', usd: 20 } } })],
    });
    w.spend
      .add('claude.credit', 12.4, NOW - 3_600_000)
      .add('claude.credit', 99, Date.parse('2026-10-20T00:00:00Z'));
    await w.fabric.refresh(true);
    const m = (await w.fabric.snapshot()).meters.find((x) => x.source === 'claude.credit');
    expect(m).toMatchObject({
      state: 'under',
      words: '$12.40 of $20.00 this cycle',
      from: 'ancile_count',
      may_be_lower: true,
    });
  });

  it('shows the split between included credit and bought balance as an estimate', async () => {
    const { fabric } = await world({ credit: creditStatus(1.06) });
    const line = (await fabric.snapshot()).health.lines.find((l) => l.kind === 'credits');
    expect(line?.words).toMatch(
      /^Included credit used up, about \$12\.00 from your bought balance \(estimate\)/,
    );
  });

  it('never stops a source whose limit has no reading yet', async () => {
    const { registry, fabric } = await world({
      limits: { ...planLimits([]), available: null },
      orders: [claudeOrder({ limits: { 'claude.plan': { kind: 'percent', window: 'week', percent: 50 } } })],
    });
    expect(registry.chain('chat.default')[0]?.id).toBe('claude-code/sonnet');
    expect((await fabric.snapshot()).meters.find((m) => m.source === 'claude.plan')?.state).toBe(
      'no_reading',
    );
  });

  it('tells you once when a source reaches your limit', async () => {
    const sent: string[] = [];
    const w = await world({
      limits: weekAt(85),
      orders: [claudeOrder({ limits: { 'claude.plan': { kind: 'percent', window: 'week', percent: 80 } } })],
    });
    (w.fabric as unknown as { deps: { notify: (n: { title: string }) => void } }).deps.notify = (n) => {
      sent.push(n.title);
    };
    await w.fabric.refresh(true);
    await w.fabric.refresh(true);
    expect(sent).toEqual(['Claude Max plan reached your limit']);
  });
});

describe('when every source is at its limit', () => {
  const allOut = (choice: 'wait' | 'ask' | 'cheaper') =>
    world({
      limits: weekAt(40),
      orders: [
        claudeOrder({
          when_all_out: choice,
          limits: {
            'claude.plan': { kind: 'percent', window: 'week', percent: 30 },
            'claude.credit': { kind: 'usd', per: 'cycle', usd: 10 },
            openrouter: { kind: 'usd', per: 'month', usd: 5 },
          },
        }),
      ],
    }).then(async (w) => {
      w.spend.add('claude.credit', 12, NOW - 1000).add('openrouter', 6, NOW - 1000);
      await w.fabric.refresh(true);
      return w;
    });

  it('waits, as you chose: a turn you watch stops with when the first comes back', async () => {
    const { registry } = await allOut('wait');
    let err: unknown;
    try {
      registry.route('chat.default', null, { interactive: true });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AncileError);
    expect((err as AncileError).code).toBe('fabric.waiting_for_reset');
    expect((err as AncileError).title).toBe('Every way to pay for Claude is at your limit');
    // Background work never stops on a soft limit.
    expect(registry.chain('chat.default')[0]?.id).toBe('openai/gpt-5.5');
  });

  it('asks, as you chose', async () => {
    const { registry } = await allOut('ask');
    expect(() => registry.route('chat.default', null, { interactive: true })).toThrow(
      expect.objectContaining({ code: 'fabric.all_at_limit' }),
    );
  });

  it('uses a cheaper model, as you chose, and names it in the seam', async () => {
    const { registry } = await allOut('cheaper');
    const r = registry.route('chat.default', null, { interactive: true });
    expect(r.chain[0]?.id).toBe('openai/gpt-5.5');
    expect(r.allOut).toMatchObject({ family: 'anthropic', choice: 'cheaper' });
    expect(r.seams[0]).toMatchObject({
      cause: 'cheaper',
      words: 'Every way to pay for this model is at your limit, so GPT-5.5, a cheaper model, answers.',
    });
  });
});

describe('pins', () => {
  it('follows the fallback of a pinned source at your limit, and says so', async () => {
    const w = await world({
      orders: [claudeOrder({ limits: { 'claude.credit': { kind: 'usd', per: 'cycle', usd: 10 } } })],
    });
    w.spend.add('claude.credit', 11, NOW - 1000);
    await w.fabric.refresh(true);
    const r = w.registry.route('chat.default', 'claude-code/haiku@credit', { pin: 'claude.credit' });
    expect(r.chain[0]?.id).not.toBe('claude-code/haiku@credit');
    expect(w.registry.sourceOf(r.chain[0]?.id ?? '')).not.toBe('claude.credit');
    expect(r.seams[0]).toMatchObject({ cause: 'pinned_limit', from_source: 'claude.credit' });
    expect(r.seams[0]?.words).toMatch(
      /^The pinned source, Included credit, is at your limit, so its fallback/,
    );
  });

  it("follows a flow node's own fallbacks when its pinned source is at your limit", async () => {
    const w = await world({
      orders: [claudeOrder({ limits: { 'claude.credit': { kind: 'usd', per: 'cycle', usd: 10 } } })],
    });
    w.spend.add('claude.credit', 11, NOW - 1000);
    await w.fabric.refresh(true);
    const node = ['claude-code/haiku@credit', 'ollama/llama3.3:70b'].map((id) => w.registry.get(id));
    const out = w.registry.orderChain(node as never, 'claude.credit');
    expect(out.map((m) => m.id)).not.toContain('claude-code/haiku@credit');
    expect(out.at(-1)?.id).toBe('ollama/llama3.3:70b');
  });

  it('keeps a pinned source first while it has room', async () => {
    const { registry } = await world({ orders: [claudeOrder()] });
    const r = registry.route('chat.default', 'claude-code/haiku@credit', { pin: 'claude.credit' });
    expect(r.chain[0]?.id).toBe('claude-code/haiku@credit');
    expect(r.seams).toEqual([]);
  });
});

describe('private notebooks', () => {
  it('use only sources on their own machines', async () => {
    const { registry } = await world();
    const r = registry.route('chat.default', null, { local: true });
    expect(ids(r.chain)).toEqual(['ollama/llama3.3:70b']);
    // A rented node is not your own machine.
    expect(ids(registry.route('chat.default', 'node/qwen3-72b', { local: true }).chain)).not.toContain(
      'node/qwen3-72b',
    );
  });

  it('judge each model by the one rule, so a node on your network counts and a rented one does not', async () => {
    const { registry } = await world();
    const lan = {
      ...nodeQwen,
      id: 'node/llama-lan',
      provider_model: 'llama-lan',
      runs_on: 'your_network' as const,
    };
    registry.setNodeModels([nodeQwen, lan]);
    const r = registry.route('chat.default', 'node/llama-lan', { local: true });
    expect(ids(r.chain)).toContain('node/llama-lan');
    expect(ids(r.chain)).not.toContain('node/qwen3-72b');
  });

  it('say so when nothing local can answer', async () => {
    const { registry, settings } = await world();
    await settings.set('models.enabled', { 'ollama/llama3.3:70b': false });
    await registry.refresh();
    expect(() => registry.route('chat.default', null, { local: true })).toThrow(
      expect.objectContaining({ code: 'scope.private_notebook' }),
    );
  });
});

describe('the plan ladder', () => {
  it('steps up when the plan runs out, and comes back on reset', async () => {
    let now = NOW;
    const limits = { current: planLimits([win('five_hour', 100, 2, 'rejected'), win('seven_day', 40, 72)]) };
    const w = await world({ now: () => now, orders: [claudeOrder()] });
    (w.fabric as unknown as { deps: { claudeLimits: () => Promise<unknown> } }).deps.claudeLimits =
      async () => limits.current;
    await w.fabric.refresh(true);
    const r = w.registry.route('chat.default', null);
    expect(w.registry.sourceOf(r.chain[0]?.id ?? '')).toBe('claude.credit');
    expect(r.seams[0]).toMatchObject({ cause: 'exhausted', from_source: 'claude.plan' });
    expect(r.seams[0]?.words).toBe(
      'Claude Max plan has run out until 5:00 am, so Included credit answers from here.',
    );
    const snap = await w.fabric.snapshot();
    expect(snap.ladder).toEqual([
      expect.objectContaining({
        source: 'claude.plan',
        to_source: 'claude.credit',
        returns_at: new Date(NOW + 2 * 3_600_000).toISOString(),
      }),
    ]);
    // Two hours on, the window has reset: the old figure is stale (unknown, never exhausted), and the plan is back.
    now = NOW + 2 * 3_600_000 + 1_000;
    await w.fabric.refresh(true);
    expect(w.registry.chain('chat.default')[0]?.id).toBe('claude-code/sonnet');
    expect((await w.fabric.snapshot()).ladder).toEqual([]);
  });

  it('holds a step with no reset given, and lets go after the hold', async () => {
    let now = NOW;
    const ladder = new Ladder(new MemorySettings(), () => now);
    await ladder.stepUp({ family: 'openai', source: 'openrouter', to_source: null, returns_at: null });
    expect(ladder.outFor('openrouter')).not.toBeNull();
    now += 61 * 60_000;
    expect(ladder.outFor('openrouter')).toBeNull();
  });

  it('steps past a source a provider refused for lack of credit', async () => {
    const { registry, fabric } = await world({ credit: null, orders: [claudeOrder()] });
    const key = registry.get('anthropic/claude-sonnet-5-5');
    if (!key) throw new Error('no key model');
    await fabric.noteOut(key);
    expect(ids(registry.chain('chat.default'))).not.toContain('anthropic/claude-sonnet-5-5');
  });
});

describe('the plan-time check across sources', () => {
  const m = (id: string, source: string, caps: string[]) =>
    ({
      id,
      display_name: id,
      family: 'anthropic',
      provider: source,
      capabilities: caps,
    }) as unknown as ModelConfig;
  const plan = m('plan/sonnet', 'claude.plan', ['tools']);
  const relay = m('relay/sonnet', 'openrouter', []);
  const key = m('key/sonnet', 'key.anthropic', ['tools']);
  const deps = (blocked: string[]) => ({
    sourceOf: (x: ModelConfig) => x.provider,
    familyOf: () => 'anthropic',
    classOf: () => 'anthropic:sonnet',
    orders: new Map([
      [
        'anthropic',
        {
          family: 'anthropic',
          entries: ['claude.plan', 'openrouter', 'key.anthropic'].map((source) => ({
            source,
            limit: { kind: 'none' as const },
            on: true,
          })),
          when_all_out: 'cheaper' as const,
        },
      ],
    ]),
    blocked: new Map(blocked.map((b) => [b, { cause: 'limit' as const, backAt: null }])),
    isLocal: () => false,
    nameOf: (id: string) => id,
  });

  it('puts a source that can use tools ahead of one that cannot, when the answer moves', () => {
    const fits = (x: ModelConfig) => x.capabilities.includes('tools');
    const r = applyOrder([plan, relay, key], { explicit: null, fits }, deps(['claude.plan']));
    expect(ids(r.chain)).toEqual(['key/sonnet', 'relay/sonnet']);
    expect(r.seams[0]).toMatchObject({ from_source: 'claude.plan', to_source: 'key.anthropic' });
  });

  it('keeps your order when nothing moved', () => {
    const r = applyOrder([plan, relay, key], { explicit: null, fits: () => true }, deps([]));
    expect(ids(r.chain)).toEqual(['plan/sonnet', 'relay/sonnet', 'key/sonnet']);
  });
});
