/**
 * FB1: five truthful quota states. Unknown is never exhausted; Ancile's own count never says
 * exhausted; a reading whose window has reset is unknown until the next report.
 */
import { describe, expect, it } from 'vitest';
import { blocks, creditReading, planReadings, quotaStateOf, tightest } from '../../src/fabric/quota';
import { creditStatus, NOW, planLimits, win, world } from './world';

describe('the five quota states', () => {
  it.each([
    [{ used: 0.2, from: 'vendor_report', stale: false }, 'healthy'],
    [{ used: 0.85, from: 'vendor_report', stale: false }, 'approaching'],
    [{ used: 1, from: 'vendor_report', stale: false }, 'exhausted'],
    [{ used: 0.4, from: 'vendor_report', stale: false, vendorOut: true }, 'exhausted'],
    [{ used: null, from: 'none', stale: false }, 'unavailable'],
    [{ used: null, from: 'vendor_report', stale: false }, 'unknown'],
    [{ used: 1, from: 'vendor_report', stale: true }, 'unknown'],
    // Ancile's count can run behind bought credit: it warns, it never stops.
    [{ used: 1.4, from: 'ancile_count', stale: false }, 'approaching'],
    [{ used: 0.1, from: 'ancile_count', stale: false }, 'healthy'],
  ] as const)('%o reads %s', (r, state) => {
    expect(quotaStateOf(r)).toBe(state);
  });

  it('only exhausted stops routing: unknown and unavailable never do', () => {
    expect(blocks('exhausted')).toBe(true);
    for (const s of ['healthy', 'approaching', 'unavailable', 'unknown'] as const)
      expect(blocks(s)).toBe(false);
  });

  it("reads Claude's plan windows from Claude Code's own report, and a reset window as unknown", () => {
    const rs = planReadings(
      planLimits([win('five_hour', 100, -1, 'rejected'), win('seven_day', 92, 48, 'allowed_warning')]),
      NOW,
    );
    expect(rs.map((r) => [r.id, r.state, r.stale])).toEqual([
      ['five_hour', 'unknown', true],
      ['seven_day', 'approaching', false],
    ]);
    expect(rs.every((r) => r.from === 'vendor_report' && !r.may_be_lower)).toBe(true);
  });

  it('shows a plan with no report yet as one unknown reading, and an API sign-in as none', () => {
    expect(planReadings({ ...planLimits([]), available: null }, NOW).map((r) => r.state)).toEqual([
      'unknown',
    ]);
    expect(planReadings({ ...planLimits([]), available: false }, NOW)).toEqual([]);
  });

  it("marks the included credit exhausted only on Anthropic's refusal, never on Ancile's count", () => {
    expect(creditReading(creditStatus(1.2))?.state).toBe('approaching');
    expect(creditReading(creditStatus(0.5, true))).toMatchObject({
      state: 'exhausted',
      from: 'vendor_refusal',
    });
  });

  it('puts the tightest reading first, unknown last', () => {
    const rs = planReadings(planLimits([win('five_hour', null, 3), win('seven_day', 64, 48)]), NOW);
    expect(tightest(rs)?.id).toBe('seven_day');
  });

  it('never leaves a source with an unknown reading out of routing', async () => {
    const { registry } = await world({ limits: { ...planLimits([]), available: null } });
    expect(registry.chain('chat.default')[0]?.id).toBe('claude-code/sonnet');
  });
});
