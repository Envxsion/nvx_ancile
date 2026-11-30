/**
 * FR1b contracts: the seam note for a free offer left out, the mark an offer carries after it stopped answering,
 * and the Why panel's free line.
 */
import { describe, expect, it } from 'vitest';
import { ExplainFree, FREE_MARK_BADGE, FREE_MARK_WORDS, FreeMark, SeamCause, seamWords } from '../src';

describe('a free offer left out of a chain', () => {
  it('has its own seam cause', () => {
    expect(SeamCause.safeParse('free_offer').success).toBe(true);
  });

  it('says who is out, why, when it is back, and who answers instead, in plain sentences with no dash', () => {
    const time = () => '3:00 pm';
    const note = seamWords({
      cause: 'free_offer',
      fromName: 'Llama 3.3 70B (free)',
      toName: 'Claude Sonnet 5.5',
      why: FREE_MARK_WORDS.out_of_quota,
      backAt: '2026-11-22T04:00:00.000Z',
      time,
    });
    expect(note).toBe(
      'Llama 3.3 70B (free) is a free offer that cannot be used right now. It ran out of its free quota during a request. It is left out until the quota comes back. Back at 3:00 pm. Claude Sonnet 5.5 answers instead.',
    );
    expect(note).not.toMatch(/[–\u2014]/);
    // With no reason and no time it still reads as a sentence.
    expect(seamWords({ cause: 'free_offer', fromName: 'X (free)', toName: null })).toBe(
      'X (free) is a free offer that cannot be used right now. Another model answers instead.',
    );
  });
});

describe('a mark on an offer', () => {
  it('is one of two things, with a time only for a quota', () => {
    expect(
      FreeMark.safeParse({ why: 'gone', at: '2026-11-22T00:00:00Z', until: null, detail: 'Not found.' })
        .success,
    ).toBe(true);
    expect(
      FreeMark.safeParse({ why: 'sulking', at: '2026-11-22T00:00:00Z', until: null, detail: '' }).success,
    ).toBe(false);
    expect(Object.keys(FREE_MARK_BADGE)).toEqual(['gone', 'out_of_quota']);
    for (const w of Object.values(FREE_MARK_WORDS)) expect(w).not.toMatch(/[–\u2014]/);
  });
});

describe('the Why panel’s free line', () => {
  it('names the offer, the badge words and the day the terms were read', () => {
    const ok = ExplainFree.safeParse({
      offer_id: 'openrouter/meta-llama/llama-3.3-70b-instruct:free',
      name: 'Llama 3.3 70B (free)',
      data_terms: 'kept_30_days',
      terms_words: 'Kept up to 30 days',
      terms_read: '2026-10-20',
    });
    expect(ok.success).toBe(true);
    expect(
      ExplainFree.safeParse({
        offer_id: 'x',
        name: 'x',
        data_terms: 'sold',
        terms_words: 'x',
        terms_read: null,
      }).success,
    ).toBe(false);
  });
});
