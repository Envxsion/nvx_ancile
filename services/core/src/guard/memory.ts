/**
 * ------------------------------------------------------------------
 *  Title    |  The memory guard
 *  Ref      |  DESIGN.md §7.4 · 0.2.0 row C2 · Cloudroom study §5.1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Know how much memory this computer has free, and say
 *           |  "low" or "critical" so work that can wait does, before
 *           |  NVX Ancile is what tips the computer over.
 *  How      |  Every 10 s the guard reads available memory (os.freemem
 *           |  is the available physical memory on Windows) and the
 *           |  total, and asks the contracts (guard.ts) for the level:
 *           |  low below 15% of total or the low line, critical below
 *           |  8% or its line, a level ending only 1 GB above its
 *           |  line. A reading that fails says "unknown", logs once,
 *           |  and blocks nothing.
 *  Note     |  This file only measures. What waits, what closes and
 *           |  what asks is HostGuard (./index.ts).
 * ------------------------------------------------------------------
 */

import { freemem, totalmem } from 'node:os';
import { GUARD_SAMPLE_MS, type MemoryLevel, memoryLevel, memoryLines } from '@nvx/contracts';
import { logFor } from '../obs/logger';

const log = logFor('guard');

export interface MemoryReading {
  freeBytes: number;
  totalBytes: number;
}

/** Reads memory; null when it cannot. Replaced by a fake in tests. */
export type MemoryReader = () => MemoryReading | null;

export const osMemory: MemoryReader = () => {
  const freeBytes = freemem();
  const totalBytes = totalmem();
  return Number.isFinite(freeBytes) && Number.isFinite(totalBytes) && totalBytes > 0
    ? { freeBytes, totalBytes }
    : null;
};

export interface MemoryGuardDeps {
  read?: MemoryReader;
  /** The person's lines in GB (Settings › This computer › Memory and disk), read at each sample. */
  prefs?: () => { lowGb?: number; criticalGb?: number };
  /** Called when the level changes (not on every sample). */
  onChange?: (level: MemoryLevel, was: MemoryLevel) => void;
}

export class MemoryGuard {
  private level: MemoryLevel = 'ok';
  private last: MemoryReading | null = null;
  private lines = memoryLines(1, {});
  private warnedUnreadable = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: MemoryGuardDeps = {}) {}

  /** One reading. Returns the level after it. */
  sample(): MemoryLevel {
    let r: MemoryReading | null = null;
    try {
      r = (this.deps.read ?? osMemory)();
    } catch {
      r = null;
    }
    if (!r) {
      // An unreadable reading blocks nothing: the level stays where it was, the screen says Unknown, once in the log.
      if (!this.warnedUnreadable) {
        this.warnedUnreadable = true;
        log.warn('could not read free memory; the memory guard shows Unknown and holds its last level');
      }
      this.last = null;
      return this.level;
    }
    this.warnedUnreadable = false;
    this.last = r;
    this.lines = memoryLines(r.totalBytes, this.deps.prefs?.() ?? {});
    const was = this.level;
    const next = memoryLevel(r.freeBytes, this.lines, was);
    if (next !== was) {
      this.level = next;
      this.deps.onChange?.(next, was);
    }
    return this.level;
  }

  start(ms: number = GUARD_SAMPLE_MS): void {
    if (this.timer) return;
    this.sample();
    this.timer = setInterval(() => this.sample(), ms);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** The level to act on: a failed reading is "ok" for admission, but the screen asks `unknown`. */
  get current(): MemoryLevel {
    return this.level;
  }

  get unknown(): boolean {
    return this.last === null;
  }

  get snapshot() {
    return {
      level: this.last ? this.level : ('unknown' as MemoryLevel),
      free_bytes: this.last?.freeBytes ?? null,
      total_bytes: this.last?.totalBytes ?? null,
      low_line_bytes: this.lines.low,
      critical_line_bytes: this.lines.critical,
    };
  }
}
