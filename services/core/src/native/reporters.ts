/**
 * ------------------------------------------------------------------
 *  Title    |  Plan reporters: the makers' own tools, asked on refresh
 *  Ref      |  docs/engines.md (Engines, part 3) · PV2.md §4 · EH1c
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Drive PV2a's PlanReporter hook: ask a maker's own tool
 *           |  for a plan's allowance when the plan cards refresh, and
 *           |  keep what it says in PV2a's PlanReports, so the card
 *           |  shows the maker's figure instead of NVX Ancile's count.
 *  How      |  PlanReporters asks each reporter at most once per
 *           |  cadence (REPORT_EVERY_MS, PV2a's: the fabric reads its
 *           |  sources every minute), never two at once for a plan,
 *           |  and only for a plan you confirmed. A report from a live
 *           |  session (Codex's own updates) counts as an ask. A reply
 *           |  it cannot read clears the plan's report, so the card
 *           |  keeps NVX Ancile's count, and leaves a note the card
 *           |  shows on hover.
 *           |  Reporters: `mmx quota` (MiniMax's CLI, argv only, with
 *           |  NVX Ancile's variables left out) and Codex's app-server
 *           |  (`account/rateLimits/read`, through native/codex.ts).
 *  Note     |  Nothing here reads a sign-in or calls an endpoint: each
 *           |  maker's tool does its own talking. Every run goes
 *           |  through packages/resilience (spawnProcess's deadline).
 * ------------------------------------------------------------------
 */

import type { EngineAllowance, QuotaReading } from '@nvx/contracts';
import { withTimeout } from '@nvx/resilience';
import { withoutAncile } from '../acp/client';
import { type ProcResult, type Spawner, spawnProcess } from '../claudecode/cli';
import { codexReadings, mmxReadings, type PlanReporter, type PlanReports } from '../fabric/plan-readings';
import { logFor } from '../obs/logger';
import type { CodexClient } from './codex';

const log = logFor('plan-reporters');

/** PV2a's cadence: the fabric reads its sources again every minute; a maker's tool is never asked more often. */
export const REPORT_EVERY_MS = 60_000;
const READ_MS = 20_000;

export interface PlanReportersDeps {
  reports: PlanReports;
  reporters: readonly PlanReporter[];
  /** Only a plan whose terms you confirmed is asked about. */
  confirmed: (planId: string) => boolean;
  /** Told when a plan's figures changed (the fabric reads again and says so on the bus). */
  changed?: (planId: string) => void;
  /** The maker's name for a plan, for the note. */
  makerOf?: (planId: string) => string;
  now?: () => number;
  everyMs?: number;
}

export class PlanReporters {
  private readonly last = new Map<string, number>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly notes = new Map<string, string>();
  private readonly now: () => number;

  constructor(private readonly deps: PlanReportersDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** A live session just reported for this plan (Codex's own updates): it counts as an ask. */
  reported(planId: string, readings: QuotaReading[]): void {
    const at = this.now();
    this.last.set(planId, at);
    this.notes.delete(planId);
    this.deps.reports.set(planId, readings, at);
    this.deps.changed?.(planId);
  }

  /** Why the card shows NVX Ancile's count instead of the maker's figure, when a report could not be read. */
  note(planId: string): string | null {
    return this.notes.get(planId) ?? null;
  }

  /** Ask every reporter whose last ask is older than the cadence. Resolves when those asks are done. */
  async refresh(signal?: AbortSignal): Promise<void> {
    const every = this.deps.everyMs ?? REPORT_EVERY_MS;
    const now = this.now();
    const due = this.deps.reporters.filter((r) => {
      if (!this.deps.confirmed(r.plan)) return false;
      if (this.running.has(r.plan)) return false;
      const at = this.last.get(r.plan);
      return at === undefined || now - at >= every;
    });
    await Promise.all(due.map((r) => this.ask(r, signal)));
  }

  private ask(r: PlanReporter, signal?: AbortSignal): Promise<void> {
    this.last.set(r.plan, this.now());
    const p = (async () => {
      const ctl = new AbortController();
      const stop = () => ctl.abort();
      signal?.addEventListener('abort', stop, { once: true });
      try {
        const readings = await r.read(ctl.signal);
        if (readings === undefined) return;
        if (readings === null || !readings.length) {
          // Unreadable: the card keeps NVX Ancile's count, and says why on hover.
          const maker = this.deps.makerOf?.(r.plan) ?? 'The maker';
          this.notes.set(r.plan, `${maker}’s own report could not be read, so this is NVX Ancile’s count.`);
          this.deps.reports.clear(r.plan);
          this.deps.changed?.(r.plan);
          return;
        }
        this.notes.delete(r.plan);
        this.deps.reports.set(r.plan, readings, this.now());
        this.deps.changed?.(r.plan);
      } catch (err) {
        log.info(
          { plan: r.plan, err: err instanceof Error ? err.name : 'error' },
          'a plan reporter did not answer',
        );
      } finally {
        signal?.removeEventListener('abort', stop);
        this.running.delete(r.plan);
      }
    })();
    this.running.set(r.plan, p);
    return p;
  }
}

/* ---- MiniMax: mmx quota ------------------------------------------------------------------------ */

export interface MmxDeps {
  /** Where `mmx` is on this computer (PATH), or null when it is not. */
  locate: () => string | null;
  spawn?: Spawner;
  now?: () => number;
  timeoutMs?: number;
}

/** `mmx` on PATH: the program itself (on Windows the `.exe`; a `.cmd` shim cannot start without a shell). */
export function locateOnPath(
  bin: string,
  env: Record<string, string | undefined>,
  exists: (p: string) => boolean,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const win = platform === 'win32';
  for (const d of (env.PATH ?? env.Path ?? '').split(win ? ';' : ':').filter(Boolean)) {
    const base = `${d.replace(/[\\/]+$/, '')}${win ? '\\' : '/'}${bin}`;
    const p = win ? `${base}.exe` : base;
    if (exists(p)) return p;
  }
  return null;
}

/**
 * MiniMax's own `mmx quota`. Resolves to its readings, null when it answered something unreadable (or failed),
 * and undefined when `mmx` is not on this computer (nothing to say, so no note).
 */
export function mmxReporter(deps: MmxDeps): PlanReporter {
  return {
    plan: 'minimax',
    read: async (signal) => {
      const cmd = deps.locate();
      if (!cmd) return undefined;
      const run = deps.spawn ?? spawnProcess;
      const r: ProcResult = await withTimeout(
        () =>
          run(cmd, ['quota'], {
            timeoutMs: deps.timeoutMs ?? READ_MS,
            env: { ...withoutAncile(), NO_COLOR: '1' },
          }),
        { ms: (deps.timeoutMs ?? READ_MS) + 1_000, signal },
      );
      if (r.code !== 0 || r.timedOut) return null;
      const readings = mmxReadings(r.stdout, (deps.now ?? Date.now)());
      return readings.length ? readings : null;
    },
  };
}

/* ---- Codex: account/rateLimits/read ------------------------------------------------------------- */

export interface CodexReporterDeps {
  /** Start Codex's app-server with the refusing host, or null when Codex may not start (not ready, off). */
  start: () => Promise<CodexClient | null>;
  now?: () => number;
}

/** Codex's own report of the ChatGPT plan's allowance, read from a short-lived app-server. */
export function codexReporter(deps: CodexReporterDeps): PlanReporter {
  return {
    plan: 'chatgpt',
    read: async (signal) => {
      const client = await deps.start().catch(() => null);
      if (!client) return undefined;
      try {
        if (client.signedIn === false) return undefined;
        const snaps = await withTimeout(() => client.readRateLimits(), { ms: READ_MS, signal });
        const readings = codexReadings(snaps, (deps.now ?? Date.now)());
        return readings.length ? readings : null;
      } finally {
        client.close();
      }
    },
  };
}

/* ---- The engine card's allowance line ------------------------------------------------------------ */

const WINDOW_LABEL: Record<string, string> = {
  session: '5 hours',
  day: 'the day',
  week: 'the week',
  week_model: 'the week',
  month: 'the month',
  cycle: 'the cycle',
  other: 'the limit',
};

/** The maker's own figures as an engine card's allowance (EH1b's field); null when the maker reported none. */
export function allowanceOf(readings: readonly QuotaReading[] | null, at: number): EngineAllowance | null {
  const vendor = (readings ?? []).filter((q) => q.from === 'vendor_report' && !q.stale && q.used !== null);
  if (!vendor.length) return null;
  return {
    windows: vendor.slice(0, 6).map((q) => ({
      label: (q.label && q.label.length <= 40 ? q.label : null) ?? WINDOW_LABEL[q.window] ?? 'the limit',
      used_percent: Math.min(100, Math.max(0, Math.round((q.used ?? 0) * 1000) / 10)),
      resets_at: q.resets_at,
    })),
    at: vendor[0]?.read_at ?? new Date(at).toISOString(),
  };
}
