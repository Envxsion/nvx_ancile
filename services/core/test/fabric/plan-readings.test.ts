/**
 * PV2a: a plan's allowance from its maker's own report, parsed from recorded replies only. Nothing starts a
 * tool or calls an endpoint. The Codex replies are shaped exactly as OpenAI's published app-server JSON schema
 * (GetAccountRateLimitsResponse, AccountRateLimitsUpdatedNotification). MiniMax documents `mmx quota` but
 * not its output, so its two replies are written from the docs' description; a maintainer records a real one
 * (see the handoff). Claude's reading is Claude Code's own rate_limit_event (quota.ts, FB1a).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_PLANS } from '../../src/fabric/plan-list';
import {
  ancileCountReadings,
  codexReadings,
  codexSnapshots,
  isoOf,
  mergeCodexUpdate,
  mmxReadings,
  PlanReports,
} from '../../src/fabric/plan-readings';
import { planReadings } from '../../src/fabric/quota';
import { NOW, planLimits, win } from './world';

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/plans/${name}`, import.meta.url)), 'utf8');
const plan = (id: string) => {
  const p = BUILT_IN_PLANS.find((x) => x.id === id);
  if (!p) throw new Error(id);
  return p;
};

describe('Claude: the Agent SDK rate_limit_event, through Claude Code', () => {
  it('reads the five-hour and seven-day windows as the maker reports them', () => {
    const rs = planReadings(planLimits([win('five_hour', 55, 2), win('seven_day', 85, 70)]), NOW);
    expect(rs.map((r) => [r.window, r.used, r.state, r.from])).toEqual([
      ['session', 0.55, 'healthy', 'vendor_report'],
      ['week', 0.85, 'approaching', 'vendor_report'],
    ]);
  });
});

describe('Codex app-server: account/rateLimits/read and its update', () => {
  it('reads both windows of the reply, with their length, share and reset', () => {
    const snaps = codexSnapshots(JSON.parse(fixture('codex-rate-limits-read.json')));
    const rs = codexReadings(snaps, NOW);
    expect(rs.map((r) => [r.id, r.window, r.used, r.state, r.from, r.resets_at])).toEqual([
      ['codex.primary', 'session', 0.34, 'healthy', 'vendor_report', '2026-11-07T06:00:00.000Z'],
      ['codex.secondary', 'week', 0.62, 'healthy', 'vendor_report', '2026-11-12T00:00:00.000Z'],
    ]);
    expect(rs.every((r) => !r.may_be_lower && !r.stale)).toBe(true);
  });

  it('merges a sparse update: a window it sends changes, one it leaves out keeps its last value', () => {
    const first = codexSnapshots(JSON.parse(fixture('codex-rate-limits-read.json')));
    const next = mergeCodexUpdate(first, JSON.parse(fixture('codex-rate-limits-updated.json')));
    const rs = codexReadings(next, NOW);
    expect(rs.find((r) => r.id === 'codex.primary')).toMatchObject({ used: 1, state: 'exhausted' });
    // The weekly window was not in the update: it is still the last figure Codex gave.
    expect(rs.find((r) => r.id === 'codex.secondary')).toMatchObject({ used: 0.62, state: 'healthy' });
  });

  it('greys a window whose reset passed with no fresh report, never showing it as out', () => {
    const snaps = codexSnapshots(JSON.parse(fixture('codex-rate-limits-read.json')));
    const later = Date.parse('2026-11-07T07:00:00Z');
    const merged = mergeCodexUpdate(snaps, JSON.parse(fixture('codex-rate-limits-updated.json')));
    const primary = codexReadings(merged, later).find((r) => r.id === 'codex.primary');
    expect(primary).toMatchObject({ stale: true, state: 'unknown' });
  });

  it('reads nothing from a reply it does not recognise', () => {
    expect(codexReadings(codexSnapshots({ hello: 'world' }), NOW)).toEqual([]);
    expect(codexReadings(codexSnapshots(null), NOW)).toEqual([]);
  });

  it('takes resets in seconds, milliseconds or ISO', () => {
    expect(isoOf(1794031200)).toBe('2026-11-07T06:00:00.000Z');
    expect(isoOf(1794031200000)).toBe('2026-11-07T06:00:00.000Z');
    expect(isoOf('2026-11-07T06:00:00Z')).toBe('2026-11-07T06:00:00.000Z');
    expect(isoOf('soon')).toBeNull();
  });
});

describe('MiniMax: mmx quota', () => {
  it('reads its lines: a percent used, and an amount of a total', () => {
    const rs = mmxReadings(fixture('mmx-quota.txt'), NOW);
    expect(rs.map((r) => [r.window, r.used, r.state, r.resets_at])).toEqual([
      ['session', 0.41, 'healthy', '2026-11-07T06:00:00.000Z'],
      ['week', 0.08, 'healthy', '2026-11-12T00:00:00.000Z'],
    ]);
  });

  it('reads JSON when it prints JSON', () => {
    const rs = mmxReadings(fixture('mmx-quota.json'), NOW);
    expect(rs.map((r) => [r.window, r.used, r.state])).toEqual([
      ['session', 0.2, 'healthy'],
      ['week', 0.81, 'approaching'],
    ]);
  });

  it('gives no reading for output it cannot read, never a guess', () => {
    expect(mmxReadings('Signed in as you. Have a good day.', NOW)).toEqual([]);
    expect(mmxReadings('', NOW)).toEqual([]);
  });
});

describe("NVX Ancile's own count, where the maker reports nothing", () => {
  it('counts turns beside a single published limit, as a floor, and never says exhausted', () => {
    const rs = ancileCountReadings({ turns_5h: 6_500, turns_7d: 9_000 }, plan('qwen'), NOW);
    const s = rs.find((r) => r.window === 'session');
    expect(s).toMatchObject({ from: 'ancile_count', unit: 'turns', used_amount: 6_500, limit_amount: 6_000 });
    expect(s?.state).toBe('approaching');
    expect(s?.may_be_lower).toBe(true);
  });

  it('gives no share where the plan publishes no single limit, only the count', () => {
    const rs = ancileCountReadings({ turns_5h: 12, turns_7d: 40 }, plan('kimi'), NOW);
    expect(rs.map((r) => [r.window, r.used, r.used_amount, r.state])).toEqual([
      ['session', null, 12, 'unknown'],
      ['week', null, 40, 'unknown'],
    ]);
    // Z.ai publishes three tiers: which one you pay for is not known, so no share either.
    expect(ancileCountReadings({ turns_5h: 5, turns_7d: 5 }, plan('zai'), NOW)[0]?.used).toBeNull();
  });

  it('has nothing to say before the run ledger has counted', () => {
    expect(ancileCountReadings(null, plan('kimi'), NOW)).toEqual([]);
  });
});

describe('the latest report per plan', () => {
  it('keeps the last report, and greys it once its reset passes', () => {
    const reports = new PlanReports();
    const rs = codexReadings(codexSnapshots(JSON.parse(fixture('codex-rate-limits-read.json'))), NOW);
    reports.set('chatgpt', rs, NOW);
    expect(reports.get('chatgpt', NOW)?.every((r) => !r.stale)).toBe(true);
    const later = reports.get('chatgpt', Date.parse('2026-11-07T07:00:00Z'));
    expect(later?.find((r) => r.window === 'session')).toMatchObject({ stale: true, state: 'unknown' });
    expect(reports.get('kimi', NOW)).toBeNull();
  });
});
