/**
 * EH1c: the makers' own tools asked for a plan's allowance on the cards' refresh. `mmx quota` with recorded
 * replies through a fake spawner (MiniMax's tool is never run), Codex's app-server through the fake one, the
 * cadence, the note a bad reply leaves, and Copilot's quota parser. Nothing reads a sign-in.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CODEX } from '../../src/acp/catalog';
import { denyHost } from '../../src/acp/signin';
import type { ProcResult, Spawner } from '../../src/claudecode/cli';
import { PlanReports } from '../../src/fabric/plan-readings';
import { CodexClient } from '../../src/native/codex';
import { copilotQuotaReadings } from '../../src/native/copilot';
import {
  allowanceOf,
  codexReporter,
  locateOnPath,
  mmxReporter,
  PlanReporters,
  REPORT_EVERY_MS,
} from '../../src/native/reporters';

const FAKE = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url));
const NOW = Date.parse('2026-11-09T02:00:00Z');

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-reporters-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

/** A spawner that answers like `mmx quota` would, and counts its runs. */
function fakeMmx(reply: Partial<ProcResult>) {
  const calls: { cmd: string; args: string[]; env: Record<string, string | undefined> | undefined }[] = [];
  const spawn: Spawner = async (cmd, args, opts) => {
    calls.push({ cmd, args, env: opts.env });
    return { code: 0, stdout: '', stderr: '', timedOut: false, ...reply };
  };
  return { spawn, calls };
}

describe('mmx quota', () => {
  it('a good reply becomes MiniMax’s own figures', async () => {
    const { spawn, calls } = fakeMmx({
      stdout:
        '5-hour window: 34% used, resets 2026-11-09T05:00:00Z\nWeekly: 1,200 / 15,000 (resets 2026-11-12T00:00:00Z)\n',
    });
    const r = mmxReporter({ locate: () => '/usr/bin/mmx', spawn, now: () => NOW });
    const readings = await r.read(new AbortController().signal);
    expect(readings?.map((q) => [q.window, Math.round((q.used ?? 0) * 100), q.from])).toEqual([
      ['session', 34, 'vendor_report'],
      ['week', 8, 'vendor_report'],
    ]);
    // Argv only, and NVX Ancile's own variables are left out of the tool's environment.
    expect(calls[0]?.args).toEqual(['quota']);
    for (const k of Object.keys(process.env).filter((k) => /^(ANCILE_|NVX_)/.test(k)))
      expect(calls[0]?.env?.[k]).toBeUndefined();
  });

  it('a reply it cannot read keeps NVX Ancile’s count and says so', async () => {
    const reports = new PlanReports();
    reports.set('minimax', [{ id: 'old' } as never], NOW - 120_000);
    const { spawn } = fakeMmx({ stdout: 'Welcome to MiniMax! Something new happened.\n' });
    const changed: string[] = [];
    const rs = new PlanReporters({
      reports,
      reporters: [mmxReporter({ locate: () => '/usr/bin/mmx', spawn, now: () => NOW })],
      confirmed: () => true,
      makerOf: () => 'MiniMax',
      changed: (p) => changed.push(p),
      now: () => NOW,
    });
    await rs.refresh();
    expect(reports.get('minimax', NOW)).toBeNull();
    expect(rs.note('minimax')).toBe('MiniMax’s own report could not be read, so this is NVX Ancile’s count.');
    expect(changed).toEqual(['minimax']);
  });

  it('a failed run is a reply it cannot read; no mmx on this computer says nothing', async () => {
    const reports = new PlanReports();
    const failed = fakeMmx({ code: 1, stderr: 'not signed in' });
    const rs = new PlanReporters({
      reports,
      reporters: [mmxReporter({ locate: () => '/usr/bin/mmx', spawn: failed.spawn })],
      confirmed: () => true,
      now: () => NOW,
    });
    await rs.refresh();
    expect(rs.note('minimax')).toContain('could not be read');
    const none = new PlanReporters({
      reports,
      reporters: [mmxReporter({ locate: () => null })],
      confirmed: () => true,
      now: () => NOW,
    });
    await none.refresh();
    expect(none.note('minimax')).toBeNull();
  });

  it('holds the cadence: never more often than once a minute, never for a plan you have not confirmed', async () => {
    let now = NOW;
    const { spawn, calls } = fakeMmx({ stdout: '5-hour window: 10% used\n' });
    let confirmed = false;
    const rs = new PlanReporters({
      reports: new PlanReports(),
      reporters: [mmxReporter({ locate: () => '/usr/bin/mmx', spawn, now: () => now })],
      confirmed: () => confirmed,
      now: () => now,
    });
    await rs.refresh();
    expect(calls).toHaveLength(0);
    confirmed = true;
    await Promise.all([rs.refresh(), rs.refresh(), rs.refresh()]);
    expect(calls).toHaveLength(1);
    now += REPORT_EVERY_MS - 1;
    await rs.refresh();
    expect(calls).toHaveLength(1);
    now += 1;
    await rs.refresh();
    expect(calls).toHaveLength(2);
    expect(REPORT_EVERY_MS).toBe(60_000);
  });

  it('a live session’s own report counts as an ask', async () => {
    let now = NOW;
    const reports = new PlanReports();
    const { spawn, calls } = fakeMmx({ stdout: '5-hour window: 10% used\n' });
    const rs = new PlanReporters({
      reports,
      reporters: [mmxReporter({ locate: () => '/usr/bin/mmx', spawn, now: () => now })],
      confirmed: () => true,
      now: () => now,
    });
    rs.reported('minimax', []);
    now += 1_000;
    await rs.refresh();
    expect(calls).toHaveLength(0);
  });

  it('finds mmx on PATH as the program itself', () => {
    const exists = (p: string) => p === 'C:\\Tools\\mmx.exe' || p === '/opt/bin/mmx';
    expect(locateOnPath('mmx', { Path: 'C:\\Windows;C:\\Tools' }, exists, 'win32')).toBe(
      'C:\\Tools\\mmx.exe',
    );
    expect(locateOnPath('mmx', { PATH: '/usr/bin:/opt/bin' }, exists, 'linux')).toBe('/opt/bin/mmx');
    expect(locateOnPath('mmx', { PATH: '/usr/bin' }, exists, 'linux')).toBeNull();
  });
});

describe('Codex’s app-server as a reporter', () => {
  const start = (scenario: string) => () =>
    CodexClient.start(
      { cmd: process.execPath, args: [FAKE, scenario, dir], cwd: dir },
      denyHost,
      CODEX.capabilities,
      'Codex',
      {
        pin: '0.167.0',
      },
    );

  it('reads account/rateLimits from a short-lived app-server, and closes it', async () => {
    let client: CodexClient | null = null;
    const r = codexReporter({
      start: async () => {
        client = await start('chat')();
        return client;
      },
    });
    const readings = await r.read(new AbortController().signal);
    expect(readings?.map((q) => [q.window, Math.round((q.used ?? 0) * 100)])).toEqual([
      ['session', 31],
      ['week', 12],
    ]);
    expect((client as CodexClient | null)?.alive).toBe(false);
  });

  it('a signed-out Codex says nothing, and a Codex that may not start says nothing', async () => {
    expect(
      await codexReporter({ start: start('signedout') }).read(new AbortController().signal),
    ).toBeUndefined();
    expect(
      await codexReporter({ start: async () => null }).read(new AbortController().signal),
    ).toBeUndefined();
  });
});

describe('the engine card’s allowance', () => {
  it('is the maker’s figures only, and none when the maker reported none', () => {
    expect(allowanceOf(null, NOW)).toBeNull();
    expect(
      allowanceOf(
        [
          {
            id: 'ancile.session',
            window: 'session',
            label: null,
            used: 0.5,
            resets_at: null,
            state: 'healthy',
            from: 'ancile_count',
            read_at: null,
            stale: false,
            may_be_lower: true,
          },
        ],
        NOW,
      ),
    ).toBeNull();
  });
});

describe('Copilot’s quota report (parser; driving it is phase 5)', () => {
  it('reads premium requests from account.getQuota', () => {
    const r = copilotQuotaReadings(
      {
        quotaSnapshots: {
          premium_interactions: {
            entitlementRequests: 300,
            usedRequests: 75,
            remainingPercentage: 75,
            resetDate: '2026-12-01T00:00:00Z',
          },
          chat: { entitlementRequests: -1, usedRequests: 10, remainingPercentage: 100 },
        },
      },
      NOW,
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      window: 'month',
      used: 0.25,
      used_amount: 75,
      limit_amount: 300,
      from: 'vendor_report',
      resets_at: '2026-12-01T00:00:00.000Z',
    });
  });

  it('unlimited or unreadable gives no reading, never a guess', () => {
    expect(
      copilotQuotaReadings({ quotaSnapshots: { premium_interactions: { entitlementRequests: -1 } } }, NOW),
    ).toEqual([]);
    expect(copilotQuotaReadings({ nothing: true }, NOW)).toEqual([]);
    expect(copilotQuotaReadings('oops', NOW)).toEqual([]);
  });
});
