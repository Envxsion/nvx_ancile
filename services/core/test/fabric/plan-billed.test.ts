/**
 * PV2a: plan first, then pay per use, and the thread says so once. A chat turn runs through the real
 * conductor (offline models); a stand-in source policy says the plan ran out, so the answer moves to a key.
 * The first such answer in a thread carries the note; the next one keeps the seam without it. Also: the
 * fabric marks a seam from a plan to a pay-per-use source as billed, and receipts never say $0 for a plan.
 */
import { type Message, receiptPayerWords, type SourceSeam, type ThreadPath } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { SourcePolicy } from '../../src/gateway/registry';
import { type Harness, harness } from '../support/harness';
import { NOW, sonnetKey, world } from './world';

let h: Harness;
afterEach(async () => h?.close());

const outSeam: SourceSeam = {
  family: 'anthropic',
  from_source: 'claude.plan',
  to_source: 'key.anthropic',
  cause: 'exhausted',
  words: 'Claude Max plan has run out until 5:00 am, so Anthropic key answers from here.',
  back_at: null,
  billed: true,
};

/** The plan is out: the head model is left out, and the seam says why. */
const planOut: SourcePolicy = {
  sourceFor: () => 'claude.plan',
  rank: () => 0,
  order: (chain) => ({ chain: chain.slice(1), seams: [outSeam], allOut: null }),
  nameOf: (id) => (id === 'claude.plan' ? 'Claude Max plan' : id === 'key.anthropic' ? 'Anthropic key' : id),
  allOutError: () => new Error('not used'),
};

async function lastAssistant(threadId: string): Promise<Message> {
  const path = (await h.call<ThreadPath>('GET', `/threads/${threadId}/path`)).body;
  return path.messages.at(-1) as Message;
}

describe('plan first, then the once-per-thread note before the first billed answer', () => {
  it('says it once in the thread, and the next answer keeps only the seam', async () => {
    h = await harness();
    h.registry.setSourcePolicy(planOut);
    const t = await h.newThread();
    await h.settle((await h.send(t, '/say first')).run_id);
    const first = await lastAssistant(t);
    const seam1 = first.parts.find((p) => p.type === 'seam');
    expect(seam1).toMatchObject({
      from_source: 'claude.plan',
      to_source: 'key.anthropic',
      cause: 'exhausted',
      billed: true,
      detail:
        'Claude Max plan has run out until 5:00 am, so Anthropic key answers from here. This thread now bills your Anthropic key, pay per use, instead of your Claude Max plan.',
    });
    await h.settle((await h.send(t, '/say second')).run_id);
    const second = await lastAssistant(t);
    const seam2 = second.parts.find((p) => p.type === 'seam');
    expect(seam2).toMatchObject({ from_source: 'claude.plan', cause: 'exhausted' });
    expect(seam2 && 'billed' in seam2 ? seam2.billed : undefined).toBeUndefined();
    expect(seam2 && 'detail' in seam2 ? seam2.detail : '').not.toContain('pay per use');
  });

  it('a new thread hears it again', async () => {
    h = await harness();
    h.registry.setSourcePolicy(planOut);
    const a = await h.newThread();
    await h.settle((await h.send(a, '/say one')).run_id);
    const b = await h.newThread();
    await h.settle((await h.send(b, '/say two')).run_id);
    const seam = (await lastAssistant(b)).parts.find((p) => p.type === 'seam');
    expect(seam).toMatchObject({ billed: true });
  });
});

describe('the fabric marks a move from a plan to pay per use', () => {
  it('a seam from the Claude plan to a source that bills per use is marked billed', async () => {
    const { fabric } = await world({
      limits: {
        available: true,
        plan: 'max',
        windows: [
          {
            id: 'five_hour',
            kind: 'session',
            label: null,
            percent: 100,
            resets_at: new Date(NOW + 3_600_000).toISOString(),
            status: 'rejected',
            updated_at: new Date(NOW - 60_000).toISOString(),
          },
        ],
        updated_at: new Date(NOW - 60_000).toISOString(),
        source: 'usage',
        can_refresh: true,
      },
      orders: [
        {
          family: 'anthropic',
          entries: ['claude.plan', 'key.anthropic'].map((source) => ({
            source,
            limit: { kind: 'none' },
            on: true,
          })),
          when_all_out: 'cheaper',
        },
      ],
    });
    const plan = (await fabric.snapshot()).sources.find((s) => s.id === 'claude.plan');
    expect(plan?.billing_class).toBe('subscription');
    const head = { ...sonnetKey, id: 'claude-code/sonnet', provider: 'claude_code' };
    const r = fabric.order([head as never, sonnetKey], { explicit: null });
    const s = r.seams.find((x) => x.from_source === 'claude.plan');
    expect(s?.billed).toBe(true);
    // Whichever pay-per-use source took over (the key, or OpenRouter joining as a sibling), it bills per use.
    const to = (await fabric.snapshot()).sources.find((x) => x.id === s?.to_source);
    expect(to?.billing_class).toBe('metered');
  });
});

describe('receipts', () => {
  it('name the plan or the key, never $0 for plan use', () => {
    expect(receiptPayerWords({ kind: 'plan', plan: 'Claude Max plan' })).toBe('your Claude Max plan');
    expect(receiptPayerWords({ kind: 'key' })).toBe('API key, pay per use');
    expect(receiptPayerWords({ kind: 'plan' })).not.toMatch(/\$0/);
  });
});
