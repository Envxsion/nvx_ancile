/**
 * PV2a: the plans' shared words and shapes, so Core and the Cockpit say the same thing.
 */
import { describe, expect, it } from 'vitest';
import {
  ancileCountWords,
  billedNoteWords,
  isPeak,
  PLAN_TOPICS,
  PlanAllowanceChanged,
  peakWords,
  planRefusalWords,
  publishedWords,
  receiptPayerWords,
  TOPICS,
  VERDICT_STRICTNESS,
  VERDICTS_ISS,
  VERDICTS_TYP,
  VERDICTS_URL,
  VerdictsPayload,
  waitingWords,
} from '../src';

describe('plan words', () => {
  it('the automation refusal is PV2 §3 word for word', () => {
    expect(planRefusalWords({ short: 'Kimi' })).toBe(
      "This automation can't use the Kimi plan: Kimi allows only interactive use. Choose a key or another plan.",
    );
  });

  it('says what a reading is and where it came from', () => {
    expect(waitingWords({ short: 'Claude' })).toBe("Waiting for Claude's next report");
    expect(ancileCountWords(112, 'session')).toBe('Used through NVX Ancile: 112 turns in 5 hours');
    expect(ancileCountWords(1, 'week')).toBe('Used through NVX Ancile: 1 turn in 7 days');
    expect(publishedWords({ tier: 'Pro', window: 'session', amount: 12000, unit: 'credits' })).toBe(
      'Pro: 12,000 credits per 5 hours',
    );
  });

  it('peak hours in 12-hour time, and whether it is peak now in the maker’s zone', () => {
    const zai = { days: 'weekdays', from: '14:00', to: '18:00', utc_offset_min: 480 } as const;
    expect(peakWords(zai)).toBe('Peak hours: weekdays, 2:00 pm to 6:00 pm (UTC+8)');
    // Monday 9 Nov 2026, 07:00 UTC is 3:00 pm in UTC+8: peak.
    expect(isPeak(zai, Date.parse('2026-11-09T07:00:00Z'))).toBe(true);
    // Sunday in UTC+8: never peak on a weekday plan.
    expect(isPeak(zai, Date.parse('2026-11-08T07:00:00Z'))).toBe(false);
    expect(isPeak(zai, Date.parse('2026-11-09T11:00:00Z'))).toBe(false);
  });

  it('receipts name who paid, never $0 for a plan', () => {
    expect(receiptPayerWords({ kind: 'plan', plan: 'Claude Max plan' })).toBe('your Claude Max plan');
    expect(receiptPayerWords({ kind: 'key' })).toBe('API key, pay per use');
    expect(billedNoteWords('Claude Max plan', 'Anthropic key')).toBe(
      'This thread now bills your Anthropic key, pay per use, instead of your Claude Max plan.',
    );
  });

  it('a stricter verdict ranks higher', () => {
    expect(VERDICT_STRICTNESS.against).toBeGreaterThan(VERDICT_STRICTNESS.unclear_off);
    expect(VERDICT_STRICTNESS.unclear).toBeGreaterThan(VERDICT_STRICTNESS.conditions);
  });
});

describe('plan shapes', () => {
  it('the bus carries numbers only, and both topics are registered', () => {
    expect(Object.keys(PLAN_TOPICS).every((k) => k in TOPICS)).toBe(true);
    expect(
      PlanAllowanceChanged.safeParse({
        plan: 'kimi',
        windows: [{ id: 'x', used: 0.2, resets_at: null, from: 'ancile_count' }],
      }).success,
    ).toBe(true);
    // Anything but numbers and ids is refused.
    expect(
      PlanAllowanceChanged.safeParse({
        plan: 'kimi',
        windows: [{ id: 'x', used: 'a lot', resets_at: null, from: 'ancile_count' }],
      }).success,
    ).toBe(false);
  });

  it('a served list names its issuer, its seq and each plan’s verdict, use, words, link and day', () => {
    const entry = {
      plan: 'kimi',
      through: ['kimi'],
      verdict: 'conditions',
      use: 'interactive',
      words: 'Kimi Code subscriptions are for personal interactive use only.',
      link: 'https://www.kimi.com/code/docs/en/kimi-code/community-guidelines.html',
      checked: '2026-10-25',
    };
    const ok = { v: 1, iss: VERDICTS_ISS, seq: 2, issued_at: '2026-11-20T00:00:00Z', entries: [entry] };
    expect(VerdictsPayload.safeParse(ok).success).toBe(true);
    expect(VerdictsPayload.safeParse({ ...ok, seq: 0 }).success).toBe(false);
    expect(VerdictsPayload.safeParse({ ...ok, entries: [{ ...entry, use: 'sometimes' }] }).success).toBe(
      false,
    );
    expect(VERDICTS_TYP).toBe('ancile-verdicts+jws');
    expect(VERDICTS_URL).toBe('https://ancile.nvx.sh/plans/verdicts.jws');
  });
});
