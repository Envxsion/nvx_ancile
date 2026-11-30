/**
 * ------------------------------------------------------------------
 *  Title    |  Stray processes
 *  Ref      |  DESIGN.md §7.4 · 0.2.0 row C2 · Cloudroom study §2.4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Find the processes NVX Ancile started and then lost:
 *           |  still running after what started them ended, or using
 *           |  more than half a CPU for a minute while nothing in
 *           |  NVX Ancile is working. Name them by program, and stop
 *           |  them when you press Stop.
 *  How      |  Every spawn site registers its child here (`track`)
 *           |  with an owner key ("acp:thr_1"); when the owner ends
 *           |  it calls `endOwner`. A child still alive 15 s after
 *           |  that is a stray, with its descendants. Descendants and
 *           |  CPU come from one process-table read: on Windows one
 *           |  `Get-CimInstance Win32_Process` at most once a minute
 *           |  and only while idle burn is suspected; on macOS and
 *           |  Linux `ps`. Stop takes an id from the last scan,
 *           |  re-reads the table, and refuses anything that is not
 *           |  a tracked process or a descendant of one.
 *  Note     |  Nothing here ever touches a process NVX Ancile did not
 *           |  start. On Linux a tool command gets oom_score_adj 500,
 *           |  so the system picks it before Core, Postgres or the
 *           |  engine. TODO(phase-5): a Job Object (Windows) or its
 *           |  equivalent (macOS) for the same kill order. A program's
 *           |  arguments are never read or shown.
 * ------------------------------------------------------------------
 */

import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { IDLE_BURN_CPU_FRACTION, IDLE_BURN_WINDOW_MS, type Stray, type StrayReason } from '@nvx/contracts';
import { logFor } from '../obs/logger';

const log = logFor('guard');

/** How long an owner's children get to exit by themselves before they are called strays. */
export const OWNER_END_GRACE_MS = 15_000;

/* ---- what a spawn site gives us ---------------------------------------------------- */

/** The part of a ChildProcess the registry needs (so a fake can stand in). */
export interface TrackableChild {
  pid?: number | undefined;
  exitCode?: number | null;
  signalCode?: string | null;
  on(event: 'exit', cb: () => void): unknown;
}

export interface OwnedMeta {
  /** The program's name: "claude", "codex", "bash". Never arguments. */
  name: string;
  /** Who started it: "acp:thr_1", "terminal:t1". Ends with endOwner(owner). */
  owner: string;
  /** In words, for the list: "Claude Code session", "A terminal". */
  ownerLabel: string;
  /** Linux: a tool command is killed by the system before Core, Postgres or the engine. */
  oomAdj?: number;
  /**
   * RP2c: the folder it was started in, when that is a run's own worktree: a worktree is cleared (Discard, the daily
   * tidy) only after what was started in it is stopped (`stopIn`).
   */
  folder?: string;
}

export interface OwnedProcess extends OwnedMeta {
  pid: number;
  startedAt: number;
  endedAt: number | null;
  child: TrackableChild;
}

export interface ProcRow {
  pid: number;
  ppid: number;
  name: string;
  /** Total CPU seconds the process has used, or null when the platform will not say. */
  cpuSeconds: number | null;
  /** Windows: when it started (ms since 1970), or null when not given. Its parent id is never updated, so this checks it. */
  started?: number | null;
}

export class OwnedProcesses {
  private readonly all = new Map<number, OwnedProcess>();
  private readonly endedOwners = new Map<string, number>();

  constructor(
    private readonly deps: {
      now?: () => number;
      platform?: NodeJS.Platform;
      /** Replaced in tests: writes /proc/<pid>/oom_score_adj. */
      writeOom?: (pid: number, value: number) => Promise<void>;
    } = {},
  ) {}

  private now() {
    return (this.deps.now ?? Date.now)();
  }

  track(child: TrackableChild, meta: OwnedMeta): void {
    const pid = child.pid;
    if (!pid) return;
    const rec: OwnedProcess = { ...meta, pid, startedAt: this.now(), endedAt: null, child };
    this.all.set(pid, rec);
    child.on('exit', () => this.all.delete(pid));
    const platform = this.deps.platform ?? process.platform;
    if (meta.oomAdj !== undefined && platform === 'linux')
      void (this.deps.writeOom ?? writeOomAdj)(pid, meta.oomAdj).catch(() => undefined);
  }

  /** The owner is done: whatever it started should be gone soon. */
  endOwner(owner: string): void {
    const at = this.now();
    this.endedOwners.set(owner, at);
    for (const p of this.all.values()) if (p.owner === owner && p.endedAt === null) p.endedAt = at;
  }

  alive(): OwnedProcess[] {
    return [...this.all.values()].filter((p) => (p.child.exitCode ?? null) === null && !p.child.signalCode);
  }

  get(pid: number): OwnedProcess | undefined {
    return this.all.get(pid);
  }
}

async function writeOomAdj(pid: number, value: number): Promise<void> {
  await writeFile(`/proc/${pid}/oom_score_adj`, String(value));
}

/** The registry spawn sites use. Tests make their own. */
export const ownedProcesses = new OwnedProcesses();

/** Spawn sites call this once with the child; harmless when the process has no pid. */
export function trackProcess(child: TrackableChild, meta: OwnedMeta): void {
  try {
    ownedProcesses.track(child, meta);
  } catch (err) {
    log.debug({ err }, 'could not track a process');
  }
}

/* ---- reading the process table ----------------------------------------------------- */

const run = (cmd: string, args: string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 20_000 }, (err, out) =>
      err ? reject(err) : resolve(String(out)),
    );
  });

/** "[[dd-]hh:]mm:ss[.cc]" (ps cputime) to seconds. */
export function parseCpuTime(s: string): number | null {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(s.trim());
  if (!m) return null;
  return Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3]) * 60 + Number(m[4]);
}

/** `ps -A -o pid=,ppid=,cputime=,comm=` on macOS and Linux. Lines: pid ppid cputime command. */
export function parsePs(out: string): ProcRow[] {
  const rows: ProcRow[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    rows.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      cpuSeconds: parseCpuTime(m[3] as string),
      name: basename(m[4] as string),
    });
  }
  return rows;
}

/** Milliseconds from 1601 (FILETIME's start) to 1970. */
const FILETIME_EPOCH_MS = 11_644_473_600_000;

/**
 * Windows: one Get-CimInstance call. KernelModeTime and UserModeTime are in 100 ns units, and Started is the
 * creation time as a FILETIME (100 ns since 1601). Only the name is selected (never CommandLine, which can hold
 * paths and tokens).
 */
export function parseCim(out: string): ProcRow[] {
  const rows: ProcRow[] = [];
  let list: unknown;
  try {
    list = JSON.parse(out);
  } catch {
    return rows;
  }
  for (const r of Array.isArray(list) ? list : [list]) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const pid = Number(o.ProcessId);
    const ppid = Number(o.ParentProcessId);
    if (!Number.isInteger(pid) || !Number.isInteger(ppid)) continue;
    const k = Number(o.KernelModeTime);
    const u = Number(o.UserModeTime);
    const ft = o.Started === null || o.Started === undefined ? Number.NaN : Number(o.Started);
    rows.push({
      pid,
      ppid,
      name: String(o.Name ?? 'unknown').replace(/\.exe$/i, ''),
      cpuSeconds: Number.isFinite(k) && Number.isFinite(u) ? (k + u) / 1e7 : null,
      started: Number.isFinite(ft) && ft > 0 ? ft / 1e4 - FILETIME_EPOCH_MS : null,
    });
  }
  return rows;
}

export async function readProcessTable(platform: NodeJS.Platform = process.platform): Promise<ProcRow[]> {
  if (platform === 'win32') {
    const out = await run('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "Get-CimInstance Win32_Process | Select-Object Name,ProcessId,ParentProcessId,KernelModeTime,UserModeTime,@{n='Started';e={if($_.CreationDate){$_.CreationDate.ToFileTimeUtc()}}} | ConvertTo-Json -Compress",
    ]);
    return parseCim(out);
  }
  return parsePs(await run('ps', ['-A', '-o', 'pid=,ppid=,cputime=,comm=']));
}

/**
 * The descendants of a set of pids in a process table (not the roots themselves). Windows never updates a parent id
 * when the parent exits, and pids are reused, so there a child counts only when it started no earlier than its parent.
 */
export function descendantsOf(table: ProcRow[], roots: number[], win: boolean): ProcRow[] {
  const kids = new Map<number, ProcRow[]>();
  const started = new Map<number, number | null>();
  for (const r of table) {
    const l = kids.get(r.ppid) ?? [];
    l.push(r);
    kids.set(r.ppid, l);
    started.set(r.pid, r.started ?? null);
  }
  const out: ProcRow[] = [];
  const seen = new Set<number>(roots);
  const queue = [...roots];
  while (queue.length) {
    const p = queue.shift() as number;
    const parentStart = started.get(p) ?? null;
    for (const k of kids.get(p) ?? []) {
      if (seen.has(k.pid)) continue;
      if (win && (parentStart === null || k.started == null || k.started < parentStart)) continue;
      seen.add(k.pid);
      out.push(k);
      queue.push(k.pid);
    }
  }
  return out;
}

/** Is `child` the folder `parent` or inside it? Compared the way the disk does (Windows ignores case). */
const insideFolder = (parent: string, child: string, win: boolean): boolean => {
  const norm = (p: string) => {
    const s = p.replace(/\\/g, '/').replace(/\/+$/, '');
    return win ? s.toLowerCase() : s;
  };
  const a = norm(parent);
  const b = norm(child);
  return b === a || b.startsWith(`${a}/`);
};

export interface StopInDeps {
  owned?: OwnedProcesses;
  readTable?: () => Promise<ProcRow[]>;
  kill?: (pid: number) => void;
  platform?: NodeJS.Platform;
  /** How long to wait for what was stopped to be gone (default 3 s). */
  waitMs?: number;
}

/**
 * RP2c: stop what NVX Ancile started in a folder (a run's worktree) and what that started, before the folder is
 * removed. Only a process a spawn site registered with this folder (or inside it), and its descendants by the process
 * table read now, are touched; nothing else on the computer is. Children go before parents. `left` counts what was
 * still alive after the wait (it is not an error: the removal is tried again on the next daily pass).
 */
export async function stopIn(
  folder: string,
  deps: StopInDeps = {},
): Promise<{ stopped: number; left: number }> {
  const owned = deps.owned ?? ownedProcesses;
  const platform = deps.platform ?? process.platform;
  const win = platform === 'win32';
  const roots = owned.alive().filter((p) => p.folder && insideFolder(folder, p.folder, win));
  if (!roots.length) return { stopped: 0, left: 0 };
  let table: ProcRow[] = [];
  try {
    table = await (deps.readTable ?? (() => readProcessTable(platform)))();
  } catch (err) {
    log.debug({ err }, 'could not read the process table to clear a folder');
  }
  const below = descendantsOf(
    table,
    roots.map((p) => p.pid),
    win,
  );
  const kill = deps.kill ?? ((pid: number) => void process.kill(pid));
  const pids = [...below.map((d) => d.pid).reverse(), ...roots.map((p) => p.pid)];
  let stopped = 0;
  for (const pid of pids) {
    try {
      kill(pid);
      stopped += 1;
    } catch {
      /* already gone */
    }
  }
  const until = Date.now() + (deps.waitMs ?? 3_000);
  const stillThere = () => roots.filter((p) => (p.child.exitCode ?? null) === null && !p.child.signalCode);
  while (stillThere().length && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  return { stopped, left: stillThere().length };
}

/* ---- the watcher ------------------------------------------------------------------- */

export interface StrayDeps {
  owned: OwnedProcesses;
  /** The whole process table. Replaced by a fake in tests. */
  readTable?: () => Promise<ProcRow[]>;
  /** Is anything in NVX Ancile working right now (a run, a turn, a job)? */
  busy: () => boolean;
  /** Is the computer busy beyond what one process explains (cheap, from os.cpus deltas)? Gates the table read on Windows. */
  cpuSuspect?: () => boolean;
  /** Stops one process. Replaced by a fake in tests; never called for a process that is not ours. */
  kill?: (pid: number) => void;
  now?: () => number;
  platform?: NodeJS.Platform;
  onChange?: (count: number) => void;
}

interface Found {
  stray: Stray;
}

export class StrayWatcher {
  private found = new Map<string, Found>();
  private lastRead = 0;
  private table: ProcRow[] = [];
  /** pid -> cpu seconds and when it was read, the start of the one-minute window. */
  private baseline = new Map<number, { cpu: number; at: number }>();

  constructor(private readonly deps: StrayDeps) {}

  private now() {
    return (this.deps.now ?? Date.now)();
  }

  private get platform() {
    return this.deps.platform ?? process.platform;
  }

  get strays(): Stray[] {
    return [...this.found.values()].map((f) => f.stray);
  }

  /** Windows reads once a minute; elsewhere every 10 s is cheap. */
  private tooSoon(): boolean {
    const gap = this.platform === 'win32' ? 60_000 : 10_000;
    return this.now() - this.lastRead < gap;
  }

  private async read(): Promise<boolean> {
    if (this.tooSoon()) return false;
    try {
      this.table = await (this.deps.readTable ?? (() => readProcessTable(this.platform)))();
      this.lastRead = this.now();
      return true;
    } catch (err) {
      this.lastRead = this.now();
      log.debug({ err }, 'could not read the process table');
      return false;
    }
  }

  /**
   * The roots and descendants of a set of pids, from the table last read. Windows never updates a parent id when
   * the parent exits, and pids are reused, so an older process whose dead parent once had one of our numbers would
   * look like our child: there a child counts only when it started no earlier than its parent.
   */
  private descendants(roots: number[]): ProcRow[] {
    return descendantsOf(this.table, roots, this.platform === 'win32');
  }

  /** Look once. Returns the strays now known. */
  async scan(): Promise<Stray[]> {
    const now = this.now();
    const alive = this.deps.owned.alive();
    const orphans = alive.filter(
      (p) => p.endedAt !== null && now - (p.endedAt as number) >= OWNER_END_GRACE_MS,
    );
    const suspect = !this.deps.busy() && (this.deps.cpuSuspect?.() ?? true) && alive.length > 0;
    const next = new Map<string, Found>();

    // Table needed for descendants of orphans, and for CPU while idle burn is suspected.
    const wantTable = orphans.length > 0 || suspect;
    if (wantTable) await this.read();
    else this.baseline.clear();

    const ours = new Map<number, string>(); // pid -> owner label, for tracked processes and their descendants
    for (const p of alive) ours.set(p.pid, p.ownerLabel);
    for (const d of this.descendants(alive.map((p) => p.pid)))
      ours.set(d.pid, alive.find((p) => p.pid === d.ppid)?.ownerLabel ?? ours.get(d.ppid) ?? 'NVX Ancile');

    const add = (pid: number, name: string, owner: string, reason: StrayReason, cpu: number | null) => {
      const id = `stray_${pid}`;
      const prior = this.found.get(id);
      next.set(id, {
        stray: {
          id,
          pid,
          name,
          owner,
          reason,
          since: prior?.stray.since ?? new Date(now).toISOString(),
          cpu_percent: cpu,
        },
      });
    };

    for (const p of orphans) {
      add(p.pid, p.name, p.ownerLabel, 'owner_ended', null);
      for (const d of this.descendants([p.pid])) add(d.pid, d.name, p.ownerLabel, 'owner_ended', null);
    }

    if (suspect) {
      const seen = new Set<number>();
      for (const row of this.table) {
        if (!ours.has(row.pid) || row.cpuSeconds === null) continue;
        seen.add(row.pid);
        const base = this.baseline.get(row.pid);
        if (!base) {
          this.baseline.set(row.pid, { cpu: row.cpuSeconds, at: this.lastRead });
          continue;
        }
        const span = this.lastRead - base.at;
        if (span < IDLE_BURN_WINDOW_MS) continue;
        const used = (row.cpuSeconds - base.cpu) / (span / 1000);
        this.baseline.set(row.pid, { cpu: row.cpuSeconds, at: this.lastRead });
        if (used >= IDLE_BURN_CPU_FRACTION && !next.has(`stray_${row.pid}`))
          add(row.pid, row.name, ours.get(row.pid) ?? 'NVX Ancile', 'idle_burn', Math.round(used * 100));
      }
      for (const pid of [...this.baseline.keys()]) if (!seen.has(pid)) this.baseline.delete(pid);
    } else {
      this.baseline.clear();
    }

    // A burner stays listed while it still burns: keep the earlier verdict until a window says otherwise.
    for (const [id, f] of this.found)
      if (f.stray.reason === 'idle_burn' && !next.has(id) && suspect && ours.has(f.stray.pid))
        next.set(id, f);

    const changed = next.size !== this.found.size || [...next.keys()].some((k) => !this.found.has(k));
    this.found = next;
    if (changed) this.deps.onChange?.(next.size);
    return this.strays;
  }

  /**
   * Stop strays by id. Only an id from the last scan is accepted; the process table is read again and the process
   * must still be a tracked one or a descendant of one. Anything else is refused and left alone.
   */
  async stop(ids?: string[]): Promise<{ stopped: number; refused: string[]; stoppedStrays: Stray[] }> {
    const want = ids ?? [...this.found.keys()];
    const refused: string[] = [];
    const stoppedStrays: Stray[] = [];
    // Fresh evidence first, so a recycled pid is never mistaken for ours.
    this.lastRead = 0;
    await this.read();
    const alive = this.deps.owned.alive();
    const ours = new Set<number>(alive.map((p) => p.pid));
    for (const d of this.descendants(alive.map((p) => p.pid))) ours.add(d.pid);
    const kill = this.deps.kill ?? ((pid: number) => void process.kill(pid));
    // Children before parents.
    const picked = want
      .map((id) => ({ id, f: this.found.get(id) }))
      .filter((x): x is { id: string; f: Found } => {
        if (!x.f) {
          refused.push(x.id);
          return false;
        }
        return true;
      });
    for (const { id, f } of picked.reverse()) {
      if (!ours.has(f.stray.pid)) {
        refused.push(id);
        continue;
      }
      try {
        kill(f.stray.pid);
        stoppedStrays.push(f.stray);
        this.found.delete(id);
      } catch (err) {
        log.warn({ err, program: f.stray.name }, 'could not stop a stray process');
        refused.push(id);
      }
    }
    if (stoppedStrays.length) this.deps.onChange?.(this.found.size);
    return { stopped: stoppedStrays.length, refused, stoppedStrays };
  }
}
