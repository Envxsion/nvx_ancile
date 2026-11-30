/**
 * ------------------------------------------------------------------
 *  Title    |  The host guard: admission, early close, and the state
 *  Ref      |  DESIGN.md §7.4 · 0.2.0 row C2 · Cloudroom study §5.1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Put the memory, disk and stray guards together: decide
 *           |  whether work may start now, hold what must wait, close
 *           |  idle engine sessions early, and say all of it in one
 *           |  state the status bar and the Compute screen read.
 *  How      |  Below the low line, new background work (automations,
 *           |  source reading, memory learning, background decisions,
 *           |  engine turns nobody is watching) waits, and idle engine
 *           |  sessions close early, oldest first (one per reading,
 *           |  all at critical). A turn you started is never stopped:
 *           |  at low it starts; at critical it asks first (Start
 *           |  anyway?). Work that waited resumes by itself when the
 *           |  level ends: nothing is resent or replayed, the same
 *           |  call simply goes on. Below the disk pause line backups,
 *           |  downloads and new sources wait and an engine turn waits
 *           |  at its next step. Every level change and every wait is
 *           |  a ledger line (core.guard_events) and a bus message.
 *  Note     |  Off in Settings (advanced.hostGuard): nothing waits and
 *           |  nothing closes, strays are still listed. A guard that
 *           |  cannot read never blocks. TODO(phase-5): Kite reads
 *           |  these levels to offer moving a session.
 * ------------------------------------------------------------------
 */

import {
  type DiskLevel,
  diskLines,
  type GuardChanged,
  type GuardState,
  type GuardWaiting,
  type GuardWorkKind,
  WORK_WORDS,
} from '@nvx/contracts';
import { logFor } from '../obs/logger';
import type { CpuMeter } from './cpu';
import type { DiskGuard } from './disk';
import { memoryCriticalAsk } from './errors';
import type { EngineGuardHooks, IdleSession, TurnOrigin } from './hooks';
import type { GuardLedger } from './ledger';
import type { MemoryGuard } from './memory';
import type { StrayWatcher } from './strays';

const log = logFor('guard');

export type AdmitDecision =
  | { ok: true }
  | { ok: false; resource: 'memory' | 'disk'; reason: string; ask?: boolean };

export interface GuardPrefs {
  enabled: boolean;
  memoryLowGb?: number;
  memoryCriticalGb?: number;
  diskWarnGb?: number;
  diskPauseGb?: number;
}

export const START_ANYWAY_MS = 2 * 60_000;

export interface HostGuardDeps {
  memory: MemoryGuard;
  disk: DiskGuard;
  strays: StrayWatcher;
  cpu?: CpuMeter;
  ledger: GuardLedger;
  /** The person's settings, as last read. */
  prefs: () => GuardPrefs;
  publish?: (p: GuardChanged) => void;
  now?: () => number;
}

interface Waiting extends GuardWaiting {
  /** A blocking hold ends itself; a skipped job is cleared when the level ends. */
  blocking: boolean;
}

export class HostGuard implements EngineGuardHooks {
  private readonly waiting = new Map<string, Waiting>();
  private readonly waiters = new Set<() => void>();
  private readonly sources: (() => IdleSession[])[] = [];
  private readonly resumeCallbacks: (() => void)[] = [];
  private anywayUntil = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: HostGuardDeps) {}

  private now() {
    return (this.deps.now ?? Date.now)();
  }

  get enabled(): boolean {
    return this.deps.prefs().enabled;
  }

  /** LB5: the disk's level now, for Undo's checkpoints (nearly full stops new ones; nothing is deleted). */
  diskLevel(): DiskLevel {
    return this.enabled ? this.deps.disk.current : 'ok';
  }

  /* ---- who asks --------------------------------------------------------------------- */

  /** Should this work start now? Pure: it records nothing. */
  decide(kind: GuardWorkKind, origin: TurnOrigin = 'background'): AdmitDecision {
    if (!this.enabled) return { ok: true };
    const disk = this.deps.disk.current;
    if (disk === 'paused' && (kind === 'backup' || kind === 'download' || kind === 'source')) {
      const drive = this.deps.disk.snapshot.disks.find((d) => d.level === 'paused')?.drive ?? 'this drive';
      return {
        ok: false,
        resource: 'disk',
        reason: `Disk space is very low on ${drive}, so this ${WORK_WORDS[kind]} waits.`,
      };
    }
    const mem = this.deps.memory.current;
    const yours = kind === 'engine_session' && origin === 'you';
    if (mem === 'critical') {
      if (yours)
        return this.now() < this.anywayUntil
          ? { ok: true }
          : { ok: false, resource: 'memory', ask: true, reason: 'Memory is very low. Start anyway?' };
      return {
        ok: false,
        resource: 'memory',
        reason: `Memory is very low, so this ${WORK_WORDS[kind]} waits.`,
      };
    }
    if (mem === 'low' && !yours)
      return { ok: false, resource: 'memory', reason: `Memory is low, so this ${WORK_WORDS[kind]} waits.` };
    return { ok: true };
  }

  /**
   * Non-blocking admission for work that has its own schedule (an automation stays due, a source is refused with
   * a retry hint). Records the wait once per item and returns the decision; `noteResumed` is not needed: the
   * level ending clears every skipped item and calls the resume callbacks.
   */
  admit(kind: GuardWorkKind, label: string, origin: TurnOrigin = 'background'): AdmitDecision {
    const d = this.decide(kind, origin);
    if (!d.ok && !d.ask) this.noteWaiting(kind, label, d.resource, false);
    return d;
  }

  /** Waits (a promise) until the work may start. A turn you started at critical memory throws the question instead. */
  async hold(kind: GuardWorkKind, label: string, origin: TurnOrigin = 'background'): Promise<void> {
    let d = this.decide(kind, origin);
    if (d.ok) return;
    if (d.ask) throw memoryCriticalAsk();
    this.noteWaiting(kind, label, d.resource, true);
    try {
      while (!d.ok) {
        if (d.ask) throw memoryCriticalAsk();
        await new Promise<void>((res) => this.waiters.add(res));
        d = this.decide(kind, origin);
      }
    } finally {
      const key = `${kind}:${label}`;
      const w = this.waiting.get(key);
      if (w) {
        this.waiting.delete(key);
        this.deps.ledger.add({ resource: w.resource, kind: 'resume', level: null, label, count: 1 });
        this.say('waiting');
      }
    }
  }

  /** EngineGuardHooks: before an engine turn starts. */
  async admitTurn(q: { engineId: string; threadId: string; origin?: TurnOrigin }): Promise<void> {
    await this.hold('engine_session', `${q.engineId} on ${q.threadId}`, q.origin ?? 'you');
  }

  /** EngineGuardHooks: at a step boundary, wait while the disk is nearly full. */
  async stepGate(): Promise<void> {
    if (!this.enabled || this.deps.disk.current !== 'paused') return;
    const drive = this.deps.disk.snapshot.disks.find((d) => d.level === 'paused')?.drive ?? 'disk';
    const label = `Engine turn paused, ${drive} is nearly full`;
    this.noteWaiting('engine_session', label, 'disk', true);
    try {
      while (this.enabled && this.deps.disk.current === 'paused')
        await new Promise<void>((res) => this.waiters.add(res));
    } finally {
      if (this.waiting.delete(`engine_session:${label}`)) {
        this.deps.ledger.add({ resource: 'disk', kind: 'resume', level: null, label, count: 1 });
        this.say('waiting');
      }
    }
  }

  private noteWaiting(kind: GuardWorkKind, label: string, resource: 'memory' | 'disk', blocking: boolean) {
    const key = `${kind}:${label}`;
    if (this.waiting.has(key)) return;
    this.waiting.set(key, { kind, label, resource, since: new Date(this.now()).toISOString(), blocking });
    this.deps.ledger.add({ resource, kind: 'wait', level: null, label, count: 1 });
    this.say('waiting');
  }

  /** The drive whose free space is below the pause line, for the message. */
  pausedDrive(): string {
    return this.deps.disk.snapshot.disks.find((d) => d.level === 'paused')?.drive ?? 'this drive';
  }

  /** You pressed "Allow starting anyway": a turn you start skips the question for two minutes. */
  startAnyway(): string {
    this.anywayUntil = this.now() + START_ANYWAY_MS;
    this.deps.ledger.add({
      resource: 'memory',
      kind: 'started_anyway',
      level: null,
      label: null,
      count: null,
    });
    this.wake();
    return new Date(this.anywayUntil).toISOString();
  }

  /** Called when work that was skipped may try again (the automations runner ticks). */
  onResume(cb: () => void): void {
    this.resumeCallbacks.push(cb);
  }

  /** An engine layer says which of its sessions are idle; the guard may close them early. */
  registerSessions(source: () => IdleSession[]): void {
    this.sources.push(source);
  }

  /* ---- levels move ------------------------------------------------------------------ */

  /** The memory level changed (called by MemoryGuard's onChange). */
  memoryChanged(level: string): void {
    this.deps.ledger.add({ resource: 'memory', kind: 'level', level, label: null, count: this.waiting.size });
    this.say('memory', level);
    if (level === 'ok') this.resumeAll('memory');
    else this.wake();
  }

  diskChanged(level: string): void {
    this.deps.ledger.add({ resource: 'disk', kind: 'level', level, label: null, count: null });
    this.say('disk', level);
    if (level !== 'paused') this.resumeAll('disk');
    this.wake();
  }

  private resumeAll(resource: 'memory' | 'disk'): void {
    let skipped = 0;
    for (const [key, w] of this.waiting)
      if (!w.blocking && w.resource === resource) {
        this.waiting.delete(key);
        skipped++;
      }
    if (skipped) {
      this.deps.ledger.add({ resource, kind: 'resume', level: null, label: null, count: skipped });
      this.say('waiting');
    }
    this.wake();
    // What was skipped tries again by itself; nothing is resent.
    if (skipped) for (const cb of this.resumeCallbacks) this.safely(cb);
  }

  private wake(): void {
    const all = [...this.waiters];
    this.waiters.clear();
    for (const w of all) w();
  }

  private safely(cb: () => void) {
    try {
      cb();
    } catch (err) {
      log.warn({ err }, 'a resume callback failed');
    }
  }

  private say(resource: GuardChanged['resource'], level = 'changed') {
    const count = resource === 'strays' ? this.deps.strays.strays.length : this.waiting.size;
    try {
      this.deps.publish?.({ resource, level, count });
    } catch {
      // publishing never blocks the guard
    }
  }

  /** The stray count moved (StrayWatcher's onChange). */
  straysChanged(): void {
    this.say('strays');
  }

  /* ---- closing early ----------------------------------------------------------------- */

  /**
   * Low memory closes the one idle session that has been idle longest; very low closes them all, oldest first.
   * A session with a turn running or an approval waiting is never offered by its layer, so it is never closed.
   */
  closeIdle(): number {
    if (!this.enabled) return 0;
    const level = this.deps.memory.current;
    if (level !== 'low' && level !== 'critical') return 0;
    const idle = this.sources.flatMap((s) => {
      try {
        return s();
      } catch {
        return [];
      }
    });
    idle.sort((a, b) => a.idleSince - b.idleSince);
    const pick = level === 'critical' ? idle : idle.slice(0, 1);
    for (const s of pick) {
      try {
        s.close();
        this.deps.ledger.add({ resource: 'memory', kind: 'closed_early', level, label: s.label, count: 1 });
      } catch (err) {
        log.warn({ err }, 'could not close an idle session early');
      }
    }
    return pick.length;
  }

  /** One reading of everything. Start it with `start()`; tests call it directly. */
  async sample(): Promise<void> {
    this.deps.cpu?.sample();
    this.deps.memory.sample();
    await this.deps.disk.sample().catch(() => undefined);
    this.closeIdle();
    await this.deps.strays.scan().catch((err) => log.debug({ err }, 'stray scan failed'));
  }

  start(ms = 10_000): void {
    if (this.timer) return;
    void this.sample();
    this.timer = setInterval(() => void this.sample(), ms);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.wake();
  }

  /* ---- what a screen reads ----------------------------------------------------------- */

  state(): GuardState {
    const p = this.deps.prefs();
    const disk = this.deps.disk.snapshot;
    const m = this.deps.memory.snapshot;
    return {
      enabled: p.enabled,
      at: new Date(this.now()).toISOString(),
      memory: m,
      cpu_percent: this.deps.cpu?.value ?? null,
      disks: disk.disks,
      disk_level: disk.level,
      disk_lines: diskLinesOf(p),
      waiting: [...this.waiting.values()].map(({ blocking: _b, ...w }) => w),
      strays: this.deps.strays.strays,
      start_anyway_until: this.now() < this.anywayUntil ? new Date(this.anywayUntil).toISOString() : null,
    };
  }
}

function diskLinesOf(p: GuardPrefs) {
  const l = diskLines({
    ...(p.diskWarnGb !== undefined && { warnGb: p.diskWarnGb }),
    ...(p.diskPauseGb !== undefined && { pauseGb: p.diskPauseGb }),
  });
  return { warn_bytes: l.warn, pause_bytes: l.pause };
}
