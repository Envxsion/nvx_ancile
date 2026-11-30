/**
 * IL1a: Settings › What NVX Ancile has learned says where each record stands in words, shows only
 * the shared records, and Keystone answers "best model for …" with the evidence.
 */
import type { SignalRecord, SignalsView } from '@nvx/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async () => {
  const real = await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api');
  return { ...real, api: { ...real.api, get: vi.fn(async () => VIEW) } };
});

const rec = (o: Partial<SignalRecord>): SignalRecord => ({
  scope: 'global',
  subject_kind: 'model',
  subject: 'acme/a',
  name: 'Model A',
  task: 'chat.default',
  task_words: 'everyday questions',
  counts: { passed_check: 30, failed_check: 3 },
  rate: 0.9,
  sample: 33,
  prior: 0.8,
  state: 'enough',
  latency_ms: 1200,
  cost_usd: 0.004,
  last_at: null,
  reset: null,
  ...o,
});

const VIEW: SignalsView = {
  records: [
    rec({}),
    rec({ subject: 'acme/b', name: 'Model B', rate: 0.6, sample: 25 }),
    rec({ subject: 'acme/c', name: 'Model C', state: 'learning', sample: 5, rate: 0.8 }),
    rec({ scope: 'nb_private', subject: 'acme/secret', name: 'Private only' }),
  ],
  min_sample: 20,
  half_life_days: 30,
  daily_cap: 8,
  private_shared: false,
  explored_today: 0,
  explore_cap: 20,
};

import { learnedProvider, taskOf } from '../src/keystone/learned';
import type { ProviderCtx } from '../src/keystone/types';
import { LearnedView, stateLine } from '../src/learned/Learned';

describe('What NVX Ancile has learned', () => {
  it('says where each record stands', () => {
    expect(stateLine(rec({}), 20)).toBe('90% held up over 33 outcomes. Used for routing within its tier.');
    expect(stateLine(rec({ state: 'learning', sample: 5, rate: 0.8 }), 20)).toBe(
      'Learning: 5 of 20 outcomes. 80% held up, not used for routing yet.',
    );
    expect(
      stateLine(
        rec({
          state: 'no_evidence',
          sample: 0,
          rate: null,
          reset: { at: '2026-11-08T03:00:00Z', reason: 'drift' },
        }),
        20,
      ),
    ).toMatch(/^Started again on .*: the model changed under the same name\.$/);
  });

  it('lists the shared records with Reset, never a private notebook’s own', () => {
    render(<LearnedView state="ready" view={VIEW} onReset={() => undefined} />);
    expect(screen.getByText('Model A')).toBeTruthy();
    expect(screen.queryByText('Private only')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Reset' })).toHaveLength(3);
  });

  it('says nothing has been learned yet', () => {
    render(<LearnedView state="ready" view={{ ...VIEW, records: [] }} />);
    expect(screen.getByText(/Nothing learned yet/)).toBeTruthy();
  });
});

describe('Keystone: which model is best at this, for me?', () => {
  const ctx = { scope: 'all' } as unknown as ProviderCtx;

  it('reads the task from the words', () => {
    expect(taskOf('best model for fact checks')).toBe('factcheck.verify');
    expect(taskOf('which model is best')).toBe('chat.default');
  });

  it('ranks the records with enough evidence first and names the best', async () => {
    const items = await learnedProvider.search('which model is best', ctx);
    expect(items[0]?.title).toBe('Best for you at everyday questions: Model A');
    expect(items[0]?.meta).toBe('90% held up · 33 outcomes');
    expect(items.map((i) => i.title).join(' ')).not.toContain('Private only');
  });

  it('says when there is not enough evidence', async () => {
    const items = await learnedProvider.search('best model for fact checks', ctx);
    expect(items[0]?.title).toBe('Not enough evidence yet to say which model is best at this');
  });
});
