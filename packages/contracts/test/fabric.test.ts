/**
 * FB1 + PS1: the fabric's schemas and the words Core and the Cockpit share.
 */
import { describe, expect, it } from 'vitest';
import {
  FabricSource,
  limitWords,
  ModelBilling,
  PaymentOrder,
  paidByWords,
  SavePaymentOrderRequest,
  SeamPart,
  SourceLimit,
  SourcePin,
  seamWords,
  sourceOfBilling,
} from '../src';

describe('payment orders and limits', () => {
  it('accepts the three kinds of limit and refuses a share over 100%', () => {
    expect(SourceLimit.parse({ kind: 'percent', window: 'week', percent: 80 })).toBeTruthy();
    expect(SourceLimit.parse({ kind: 'usd', per: 'cycle', usd: 200 })).toBeTruthy();
    expect(SourceLimit.safeParse({ kind: 'percent', window: 'week', percent: 101 }).success).toBe(false);
    expect(SourceLimit.safeParse({ kind: 'usd', per: 'week', usd: 5 }).success).toBe(false);
  });

  it('needs at least one source and a known all-out choice', () => {
    const entry = { source: 'claude.plan', limit: { kind: 'none' }, on: true };
    expect(PaymentOrder.safeParse({ family: 'anthropic', entries: [], when_all_out: 'wait' }).success).toBe(
      false,
    );
    expect(
      PaymentOrder.safeParse({ family: 'anthropic', entries: [entry], when_all_out: 'later' }).success,
    ).toBe(false);
    expect(
      SavePaymentOrderRequest.safeParse({ entries: [entry], when_all_out: 'ask', family: 'x' }).success,
    ).toBe(false);
  });

  it('pins one source, or follows the order', () => {
    expect(SourcePin.parse('order')).toBe('order');
    expect(SourcePin.parse('claude.credit')).toBe('claude.credit');
    expect(SourcePin.safeParse('Claude credit').success).toBe(false);
  });
});

describe('words', () => {
  it('says a limit plainly', () => {
    expect(limitWords({ kind: 'percent', window: 'week', percent: 80 })).toBe('80% of the weekly limit');
    expect(limitWords({ kind: 'usd', per: 'cycle', usd: 200 })).toBe('Up to $200 a cycle');
    expect(limitWords({ kind: 'usd', per: 'month', usd: 19.5 })).toBe('Up to $19.50 a month');
    expect(limitWords({ kind: 'none' })).toBe('No limit');
  });

  it('writes each seam note as one plain sentence, with no dash', () => {
    const time = () => '2:00 pm';
    const notes = [
      seamWords({
        cause: 'limit',
        fromName: 'Claude Max plan',
        toName: 'Included credit',
        limit: { kind: 'percent', window: 'week', percent: 80 },
      }),
      seamWords({
        cause: 'exhausted',
        fromName: 'Claude Max plan',
        toName: 'Anthropic key',
        backAt: 'x',
        time,
      }),
      seamWords({ cause: 'failure', fromName: 'OpenRouter credit', toName: 'Anthropic key' }),
      seamWords({ cause: 'pinned_limit', fromName: 'Included credit', toName: 'Claude Max plan' }),
      seamWords({ cause: 'cheaper', fromName: 'Claude Max plan', toName: 'GPT-5.5 mini' }),
    ];
    expect(notes[0]).toBe(
      'Claude Max plan reached your limit (80% of the weekly limit), so Included credit answers from here.',
    );
    expect(notes[1]).toBe('Claude Max plan has run out until 2:00 pm, so Anthropic key answers from here.');
    expect(seamWords({ cause: 'failure', fromName: 'Your GPU nodes', toName: 'Your own machines' })).toBe(
      'Your GPU nodes stopped answering, so your own machines carried on from here.',
    );
    for (const n of notes) {
      expect(n).toMatch(/^[A-Z].*\.$/);
      expect(n).not.toMatch(/[–\u2014]/);
    }
  });

  it('says in one line how a source is paid for', () => {
    expect(
      paidByWords({ kind: 'engine', name: 'Codex', billing_class: 'subscription', payer: 'ChatGPT' }),
    ).toBe('Paid from your ChatGPT plan, through the engine');
    expect(paidByWords({ kind: 'engine', name: 'X', billing_class: 'unknown', payer: null })).toBe(
      'How this engine is paid for is not known yet',
    );
    expect(
      paidByWords({ kind: 'credit', name: 'Included credit', billing_class: 'metered', payer: null }),
    ).toMatch(/included monthly credit/);
  });
});

describe('billing and seams carry the source', () => {
  it('reads an old billing by kind and payer, and a new one by its source', () => {
    expect(sourceOfBilling(ModelBilling.parse({ kind: 'plan', payer: 'max' }))).toBe('claude.plan');
    expect(sourceOfBilling(ModelBilling.parse({ kind: 'key', payer: 'OpenAI' }))).toBe('key.openai');
    expect(
      sourceOfBilling(ModelBilling.parse({ kind: 'plan', payer: 'github', source: 'engine.copilot' })),
    ).toBe('engine.copilot');
  });

  it('keeps old seams valid, and takes the sources and cause on new ones', () => {
    expect(SeamPart.parse({ type: 'seam', from_model: 'a', to_model: 'b', reason: 'x' })).toBeTruthy();
    expect(
      SeamPart.parse({
        type: 'seam',
        from_model: 'a',
        to_model: 'b',
        reason: 'limit',
        from_source: 'claude.plan',
        to_source: 'claude.credit',
        cause: 'limit',
      }),
    ).toMatchObject({ cause: 'limit' });
  });

  it('refuses a source id people could not have meant', () => {
    const base = {
      kind: 'key',
      name: 'x',
      families: [],
      billing_class: 'metered',
      overage: 'unknown',
      runs_on: 'cloud',
      concurrency: null,
      use: 'any',
      health: 'ready',
      reason: null,
      quotas: [],
      models: [],
      ready_models: 0,
      payer: null,
      terms: null,
    };
    expect(FabricSource.safeParse({ ...base, id: 'key.openai' }).success).toBe(true);
    expect(FabricSource.safeParse({ ...base, id: 'Key OpenAI' }).success).toBe(false);
  });
});
