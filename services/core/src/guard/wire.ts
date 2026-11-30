/**
 * ------------------------------------------------------------------
 *  Title    |  Putting the guard together for Core
 *  Ref      |  0.2.0 row C2 · main.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One call that builds the memory, disk and stray guards
 *           |  with the real readers, the person's settings and the
 *           |  bus, so main.ts adds a handful of lines and not a
 *           |  module's worth.
 *  How      |  Settings are read each cycle (advanced.hostGuard and
 *           |  the four lines) and cached for the synchronous
 *           |  questions admission asks. The database's own folder is
 *           |  read once with `show data_directory`; where the login
 *           |  may not (it needs a superuser), only the data folder
 *           |  is watched.
 *  Note     |  Everything here tolerates failure: a guard that cannot
 *           |  read blocks nothing.
 * ------------------------------------------------------------------
 */

import type { GuardChanged } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { logFor } from '../obs/logger';
import { CpuMeter } from './cpu';
import { DiskGuard } from './disk';
import { type GuardPrefs, HostGuard } from './index';
import { PgGuardLedger } from './ledger';
import { MemoryGuard } from './memory';
import { guardRoutes } from './routes';
import { ownedProcesses, StrayWatcher } from './strays';

const log = logFor('guard');

export interface GuardWiring {
  /** advanced.* values, as the preferences store holds them. */
  readPrefs: () => Promise<Record<string, unknown>>;
  sql: Sql;
  dataDir: string;
  publish: (p: GuardChanged) => void;
  /** How many runs and turns are working right now. */
  activeWork: () => Promise<number>;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export function createGuard(w: GuardWiring) {
  let prefs: GuardPrefs = { enabled: true };
  let busy = false;
  let pgDir: string | null | undefined;
  const ledger = new PgGuardLedger(w.sql);
  const cpu = new CpuMeter();
  // Late-bound: the guards report to the HostGuard that owns them.
  let host: HostGuard;
  const memory = new MemoryGuard({
    prefs: () => ({
      ...(prefs.memoryLowGb !== undefined && { lowGb: prefs.memoryLowGb }),
      ...(prefs.memoryCriticalGb !== undefined && { criticalGb: prefs.memoryCriticalGb }),
    }),
    onChange: (level) => host.memoryChanged(level),
  });
  const disk = new DiskGuard({
    folders: async () => {
      const list = [{ holds: 'Your data', path: w.dataDir }];
      if (pgDir === undefined) {
        try {
          const [r] = await w.sql<{ data_directory: string }[]>`show data_directory`;
          pgDir = r?.data_directory ?? null;
        } catch {
          pgDir = null;
        }
      }
      if (pgDir) list.push({ holds: 'The database', path: pgDir });
      return list;
    },
    prefs: () => ({
      ...(prefs.diskWarnGb !== undefined && { warnGb: prefs.diskWarnGb }),
      ...(prefs.diskPauseGb !== undefined && { pauseGb: prefs.diskPauseGb }),
    }),
    onChange: (level) => host.diskChanged(level),
  });
  const strays = new StrayWatcher({
    owned: ownedProcesses,
    busy: () => busy,
    cpuSuspect: () => cpu.busyBeyondHalfACpu,
    onChange: () => host.straysChanged(),
  });
  host = new HostGuard({ memory, disk, strays, cpu, ledger, prefs: () => prefs, publish: w.publish });

  const refresh = async () => {
    try {
      const v = await w.readPrefs();
      prefs = {
        enabled: v['advanced.hostGuard'] !== false,
        ...(num(v['advanced.memoryLowGb']) !== undefined && {
          memoryLowGb: num(v['advanced.memoryLowGb']) as number,
        }),
        ...(num(v['advanced.memoryCriticalGb']) !== undefined && {
          memoryCriticalGb: num(v['advanced.memoryCriticalGb']) as number,
        }),
        ...(num(v['advanced.diskWarnGb']) !== undefined && {
          diskWarnGb: num(v['advanced.diskWarnGb']) as number,
        }),
        ...(num(v['advanced.diskPauseGb']) !== undefined && {
          diskPauseGb: num(v['advanced.diskPauseGb']) as number,
        }),
      };
    } catch (err) {
      log.debug({ err }, 'could not read the guard settings; the last ones stay');
    }
    busy = (await w.activeWork().catch(() => 0)) > 0;
  };

  let timer: ReturnType<typeof setInterval> | null = null;
  const cycle = async () => {
    await refresh();
    await host.sample();
  };

  return {
    guard: host,
    strays,
    ledger,
    routes: () => guardRoutes({ guard: host, strays, ledger }),
    start(ms = 10_000) {
      if (timer) return;
      void cycle();
      timer = setInterval(() => void cycle(), ms);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      host.stop();
    },
  };
}
