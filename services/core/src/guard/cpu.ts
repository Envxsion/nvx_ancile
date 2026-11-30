/**
 * ------------------------------------------------------------------
 *  Title    |  CPU load, cheaply
 *  Ref      |  0.2.0 row C2 · guard/strays.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The share of all CPUs in use, from the change in
 *           |  os.cpus() times between two readings. It shows on the
 *           |  Compute screen and tells the stray watcher whether
 *           |  idle burn is worth a look (so Windows reads its
 *           |  process table only then).
 * ------------------------------------------------------------------
 */

import { cpus } from 'node:os';

export interface CpuTimes {
  idle: number;
  total: number;
  cores: number;
}

export const osCpuTimes = (): CpuTimes => {
  let idle = 0;
  let total = 0;
  const list = cpus();
  for (const c of list) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  return { idle, total, cores: list.length };
};

export class CpuMeter {
  private prev: CpuTimes | null = null;
  private percent: number | null = null;
  private cores = 1;

  constructor(private readonly read: () => CpuTimes = osCpuTimes) {}

  /** Take a reading; the percent is known from the second one on. */
  sample(): number | null {
    let now: CpuTimes;
    try {
      now = this.read();
    } catch {
      this.percent = null;
      return null;
    }
    this.cores = Math.max(1, now.cores);
    if (this.prev && now.total > this.prev.total) {
      const dTotal = now.total - this.prev.total;
      const dIdle = now.idle - this.prev.idle;
      this.percent = Math.max(0, Math.min(100, Math.round((1 - dIdle / dTotal) * 100)));
    }
    this.prev = now;
    return this.percent;
  }

  get value(): number | null {
    return this.percent;
  }

  /** More than half a CPU's worth of work is going on, in whatever process. */
  get busyBeyondHalfACpu(): boolean {
    return this.percent !== null && (this.percent / 100) * this.cores > 0.5;
  }
}
