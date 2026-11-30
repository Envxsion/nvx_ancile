/**
 * FB1: every source type registers in one place, with its billing class, overage behaviour, where it
 * runs and its readings. Offline only.
 */
import { FabricSnapshot, paidByWords, sourceOfBilling } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { buildSources } from '../../src/fabric/sources';
import { fakeModel } from '../../src/gateway/fake';
import { NOW, world } from './world';

describe('registration: every source in one fabric', () => {
  it('registers the plan, the included credit, keys, OpenRouter, an engine, nodes and local models', async () => {
    const { fabric } = await world({ engines: true, allowance: true });
    const snap = FabricSnapshot.parse(await fabric.snapshot());
    const by = new Map(snap.sources.map((s) => [s.id, s]));
    expect([...by.keys()].sort()).toEqual(
      [
        'claude.credit',
        'claude.plan',
        'engine.deepseek',
        'key.cloudflare',
        'key.openai',
        'local',
        'node',
        'openrouter',
      ].sort(),
    );
    expect(by.get('claude.plan')).toMatchObject({
      kind: 'plan',
      name: 'Claude Max plan',
      billing_class: 'subscription',
      runs_on: 'cloud',
      families: ['anthropic'],
      health: 'ready',
    });
    expect(by.get('claude.plan')?.quotas.map((q) => [q.id, q.state, q.from])).toEqual([
      ['five_hour', 'healthy', 'vendor_report'],
      ['seven_day', 'healthy', 'vendor_report'],
    ]);
    // The included credit: Anthropic's key from the linked organisation spends it, then bought balance.
    expect(by.get('claude.credit')).toMatchObject({
      kind: 'credit',
      billing_class: 'metered',
      overage: 'meters_to_paid',
    });
    expect(by.get('claude.credit')?.models).toEqual(
      expect.arrayContaining(['anthropic/claude-sonnet-5-5', 'claude-code/sonnet@credit']),
    );
    expect(by.get('claude.credit')?.quotas[0]).toMatchObject({
      from: 'ancile_count',
      may_be_lower: true,
      unit: 'usd',
    });
    expect(by.get('openrouter')).toMatchObject({
      kind: 'openrouter',
      overage: 'hard_stop',
      families: ['anthropic'],
    });
    expect(by.get('key.openai')).toMatchObject({
      kind: 'key',
      name: 'OpenAI key',
      billing_class: 'metered',
      overage: 'unknown',
    });
    expect(by.get('key.openai')?.quotas[0]?.state).toBe('unavailable');
    expect(by.get('engine.deepseek')).toMatchObject({
      kind: 'engine',
      name: 'DeepSeek Harness',
      families: ['deepseek'],
      billing_class: 'metered',
      terms: 'conditions',
      models: ['acp/deepseek'],
    });
    expect(by.get('node')).toMatchObject({ kind: 'node', runs_on: 'rented', models: ['node/qwen3-72b'] });
    expect(by.get('local')).toMatchObject({
      kind: 'local',
      billing_class: 'keyless',
      runs_on: 'this_computer',
      quotas: [],
    });
    expect(by.get('key.cloudflare')?.quotas[0]).toMatchObject({
      window: 'day',
      state: 'approaching',
      from: 'ancile_count',
    });
    // A family with two or more ways to pay gets a suggested order (plan first), not saved.
    expect(snap.orders.find((o) => o.family === 'anthropic')).toMatchObject({
      saved: false,
      when_all_out: 'cheaper',
      entries: [
        { source: 'claude.plan', on: true },
        { source: 'claude.credit', on: true },
        { source: 'openrouter', on: true },
      ],
    });
  });

  it('registers a key as pay per use when no included credit is set up', async () => {
    const { fabric } = await world({ credit: null });
    const snap = await fabric.snapshot();
    expect(snap.sources.find((s) => s.id === 'key.anthropic')).toMatchObject({
      name: 'Anthropic key',
      kind: 'key',
    });
    expect(snap.sources.some((s) => s.id === 'claude.credit')).toBe(false);
  });

  it('registers the offline test models as a keyless source on this computer', () => {
    const m = fakeModel('t', 'echo');
    const out = buildSources({
      models: [{ m, status: 'ready', billing: { kind: 'none', payer: null } }],
      claudeLimits: null,
      credit: null,
      engines: [],
      allowances: [],
      now: NOW,
    });
    expect(out).toEqual([
      expect.objectContaining({ id: 'offline', billing_class: 'keyless', runs_on: 'this_computer' }),
    ]);
  });

  it('turns off an engine whose maker forbids other apps until you accept, and says why', () => {
    const out = buildSources({
      models: [],
      claudeLimits: null,
      credit: null,
      engines: [
        {
          card: {
            id: 'gemini',
            name: 'Gemini CLI',
            terms: { verdict: 'against', words: null, source_url: null, accepted: false },
            state: 'ready',
            reason: null,
            model_id: 'acp/gemini',
          } as never,
          billing: { kind: 'plan', payer: 'google' },
        },
      ],
      allowances: [],
      now: NOW,
    });
    expect(out[0]).toMatchObject({
      id: 'engine.gemini',
      health: 'off',
      billing_class: 'subscription',
      families: ['google'],
    });
    expect(out[0]?.reason).toMatch(/terms/);
  });

  it('records the source on every model billing, and reads old billings by kind and payer', async () => {
    const { registry } = await world();
    expect(registry.billingFor('claude-code/opus')).toEqual({
      kind: 'plan',
      payer: 'max',
      source: 'claude.plan',
    });
    expect(registry.billingFor('openai/gpt-5.5')?.source).toBe('key.openai');
    expect(registry.billingFor('node/qwen3-72b')?.source).toBe('node');
    expect(sourceOfBilling({ kind: 'key', payer: 'openrouter' })).toBe('openrouter');
    expect(sourceOfBilling({ kind: 'credit', payer: 'x' })).toBe('claude.credit');
    expect(sourceOfBilling({ kind: 'rented', payer: null })).toBe('node');
  });

  it('says in one line how an engine or a plan is paid for', async () => {
    const { fabric } = await world({ engines: true });
    const snap = await fabric.snapshot();
    const words = (id: string) => paidByWords(snap.sources.find((s) => s.id === id) as never);
    expect(words('claude.plan')).toBe('Paid from your Claude Max plan: counts against its plan limits');
    expect(words('engine.deepseek')).toBe('Paid per use on your deepseek key, through the engine');
    expect(words('local')).toBe('Free: runs on your own machines');
  });
});
