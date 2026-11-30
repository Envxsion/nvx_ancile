/**
 * ------------------------------------------------------------------
 *  Title    |  Process sampler
 *  Ref      |  EF1 §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  Read CPU time, memory and disk writes of the processes
 *           |  `pnpm perf` started, from the operating system's own
 *           |  counters, the same way on Windows, Linux and macOS.
 *  How      |  snapshotProcesses() reads every process once:
 *           |    Windows  Get-CimInstance Win32_Process (the data
 *           |             Get-Process has, plus parent, and the I/O
 *           |             counters Get-Process lacks)
 *           |    Linux    /proc/<pid>/{stat,statm,io,cmdline}
 *           |    macOS    ps (no per-process I/O: reported as
 *           |             not available)
 *           |  treeOf() takes a process and everything it started, so
 *           |  `pnpm`, `uv` or a shim in front of a service does not
 *           |  hide the service's own children. Sampler takes a snapshot
 *           |  every few seconds for named groups; summarise() turns
 *           |  the series into CPU % (of one core), memory and bytes
 *           |  written.
 *  Note     |  CPU % is cumulative CPU time over wall time, so 100 is
 *           |  one core fully busy. Windows' write counter includes
 *           |  pipes (a service's log lines), so the caller subtracts
 *           |  the log bytes it saw; Linux's write_bytes is disk only.
 *           |  The parsers are plain functions so tests can feed them
 *           |  text from any platform.
 * ------------------------------------------------------------------
 */

import { execFile, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const IS_WIN = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';

/**
 * @typedef {object} Proc
 * @property {number} pid
 * @property {number} ppid
 * @property {string} name
 * @property {string} cmd          empty when the platform sample leaves it out
 * @property {number} cpuSeconds   user + kernel time since the process started
 * @property {number} rssBytes     resident set (Windows: working set)
 * @property {number|null} privateBytes   memory that is this process's alone, when the OS says
 * @property {number|null} writeBytes     bytes written so far, or null when the OS does not say
 * @property {number|null} readBytes
 */

/* ---- Parsers (pure) ----------------------------------------------------------- */

/** Windows: the JSON `Get-CimInstance Win32_Process | ConvertTo-Json` prints. A single process is an object, not an array. */
export function parseCimJson(text) {
  const raw = JSON.parse(text.replace(/^﻿/, '').trim() || '[]');
  const rows = Array.isArray(raw) ? raw : [raw];
  return rows
    .filter((r) => r && Number.isFinite(r.ProcessId))
    .map((r) => ({
      pid: r.ProcessId,
      ppid: r.ParentProcessId ?? 0,
      name: String(r.Name ?? ''),
      cmd: String(r.CommandLine ?? ''),
      // KernelModeTime and UserModeTime are in 100 ns units.
      cpuSeconds: (Number(r.KernelModeTime ?? 0) + Number(r.UserModeTime ?? 0)) / 1e7,
      rssBytes: Number(r.WorkingSetSize ?? 0),
      privateBytes: r.PrivatePageCount === undefined ? null : Number(r.PrivatePageCount),
      writeBytes: r.WriteTransferCount === undefined ? null : Number(r.WriteTransferCount),
      readBytes: r.ReadTransferCount === undefined ? null : Number(r.ReadTransferCount),
    }));
}

/** Linux: /proc/<pid>/stat. The name is in brackets and may hold spaces and brackets, so the line is cut at the last one. */
export function parseProcStat(text, ticksPerSecond = 100) {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const rest = text
    .slice(close + 2)
    .trim()
    .split(/\s+/);
  // After the name: state(0) ppid(1) ... utime(11) stime(12)
  const ppid = Number(rest[1]);
  const utime = Number(rest[11]);
  const stime = Number(rest[12]);
  if (![ppid, utime, stime].every(Number.isFinite)) return null;
  return {
    pid: Number(text.slice(0, open).trim()),
    name: text.slice(open + 1, close),
    ppid,
    cpuSeconds: (utime + stime) / ticksPerSecond,
  };
}

/** Linux: /proc/<pid>/io. `write_bytes` is what reached the storage layer. */
export function parseProcIo(text) {
  const field = (k) => {
    const m = new RegExp(`^${k}:\\s*(\\d+)`, 'm').exec(text);
    return m ? Number(m[1]) : null;
  };
  return { readBytes: field('read_bytes'), writeBytes: field('write_bytes') };
}

/** Linux: /proc/<pid>/statm, in pages: size resident shared ... */
export function parseStatm(text, pageSize = 4096) {
  const f = text.trim().split(/\s+/).map(Number);
  if (f.length < 3 || !f.every(Number.isFinite)) return null;
  const [, resident = 0, shared = 0] = f;
  return { rssBytes: resident * pageSize, privateBytes: Math.max(0, resident - shared) * pageSize };
}

/** CPU time as `ps` prints it: `SS`, `MM:SS`, `HH:MM:SS`, `D-HH:MM:SS`, any of them with `.cc`. */
export function parsePsTime(text) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(text.trim());
  if (!m) return null;
  const [, d, a, b, s] = m;
  // One colon group is minutes; two are hours and minutes.
  const [h, min] = b !== undefined ? [Number(a), Number(b)] : [0, Number(a ?? 0)];
  return Number(d ?? 0) * 86400 + h * 3600 + min * 60 + Number(s);
}

/** macOS (and a Linux without /proc): `ps -axo pid=,ppid=,rss=,time=,comm=` then the command is in its own column. */
export function parsePsLines(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d:.-]+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const cpuSeconds = parsePsTime(m[4] ?? '');
    if (cpuSeconds === null) continue;
    const cmd = (m[5] ?? '').trim();
    out.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      name: (cmd.split(/\s+/)[0] ?? '').split('/').pop() ?? '',
      cmd,
      cpuSeconds,
      rssBytes: Number(m[3]) * 1024,
      privateBytes: null,
      writeBytes: null,
      readBytes: null,
    });
  }
  return out;
}

/* ---- Reading the machine ------------------------------------------------------ */

/** What this platform can tell about writes, for the report. */
export function ioSupport() {
  if (IS_WIN)
    return {
      available: true,
      source: 'Win32_Process.WriteTransferCount',
      caveat:
        'Counts every write the process makes, pipes included, so a service log line is in it. The report subtracts the log bytes it saw.',
    };
  if (IS_LINUX) return { available: true, source: '/proc/<pid>/io write_bytes', caveat: null };
  return { available: false, source: null, caveat: 'macOS has no per-process I/O counters without root.' };
}

const PS_COLUMNS = '-axo';

async function readWindows() {
  const script = [
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    '$ErrorActionPreference = "Stop"',
    'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,KernelModeTime,UserModeTime,WorkingSetSize,PrivatePageCount,WriteTransferCount,ReadTransferCount |',
    'Select-Object ProcessId,ParentProcessId,Name,KernelModeTime,UserModeTime,WorkingSetSize,PrivatePageCount,WriteTransferCount,ReadTransferCount |',
    'ConvertTo-Json -Compress',
  ].join('\n');
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        timeout: 60_000,
      },
    );
    return parseCimJson(stdout);
  } catch (e) {
    throw new Error(`The process list could not be read: ${String(e.stderr || e.message).trim()}`);
  }
}

let procUnits = null;
const getconf = (name, fallback) =>
  Number(spawnSync('getconf', [name], { encoding: 'utf8' }).stdout) || fallback;

function readProc() {
  procUnits ??= { ticks: getconf('CLK_TCK', 100), pageSize: getconf('PAGESIZE', 4096) };
  const { ticks, pageSize } = procUnits;
  const out = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = parseProcStat(readFileSync(`/proc/${entry}/stat`, 'utf8'), ticks);
      if (!stat) continue;
      const mem = parseStatm(readFileSync(`/proc/${entry}/statm`, 'utf8'), pageSize);
      let io = { readBytes: null, writeBytes: null };
      try {
        io = parseProcIo(readFileSync(`/proc/${entry}/io`, 'utf8'));
      } catch {
        // Another user's process: its counters are not ours to read.
      }
      let cmd = '';
      try {
        cmd = readFileSync(`/proc/${entry}/cmdline`, 'utf8').replace(/\0/g, ' ').trim();
      } catch {
        /* gone, or not readable */
      }
      out.push({
        pid: stat.pid,
        ppid: stat.ppid,
        name: stat.name,
        cmd,
        cpuSeconds: stat.cpuSeconds,
        rssBytes: mem?.rssBytes ?? 0,
        privateBytes: mem?.privateBytes ?? null,
        ...io,
      });
    } catch {
      // The process ended while it was being read.
    }
  }
  return out;
}

async function readPs() {
  try {
    const { stdout } = await execFileAsync('ps', [PS_COLUMNS, 'pid=,ppid=,rss=,time=,command='], {
      maxBuffer: 64 * 1024 * 1024,
    });
    return parsePsLines(stdout);
  } catch (e) {
    throw new Error(`ps failed: ${String(e.stderr || e.message).trim()}`);
  }
}

/**
 * Every process now. `at` is the middle of the read, which on Windows takes over a second.
 * @returns {{ at: number, procs: Map<number, Proc> }}
 */
export async function snapshotProcesses() {
  const t0 = Date.now();
  const rows = IS_WIN
    ? await readWindows()
    : IS_LINUX && existsSync('/proc/self/stat')
      ? readProc()
      : await readPs();
  const at = Math.round((t0 + Date.now()) / 2);
  return { at, procs: new Map(rows.map((p) => [p.pid, p])) };
}

/* ---- Trees and groups ---------------------------------------------------------- */

/** Processes that only launch other processes: they are in the tree, but they are not the service. */
const LAUNCHERS = new Set(['cmd.exe', 'conhost.exe', 'pnpm.cmd', 'npm.cmd', 'uv.exe', 'sh', 'bash', 'dash']);

/** A process and everything it started, minus launchers. */
export function treeOf(snapshot, rootPid) {
  const children = new Map();
  for (const p of snapshot.procs.values()) {
    if (!children.has(p.ppid)) children.set(p.ppid, []);
    children.get(p.ppid).push(p);
  }
  const out = [];
  const seen = new Set();
  const walk = (pid) => {
    if (seen.has(pid)) return;
    seen.add(pid);
    const p = snapshot.procs.get(pid);
    if (p && !LAUNCHERS.has(p.name.toLowerCase())) out.push(p);
    for (const c of children.get(pid) ?? []) walk(c.pid);
  };
  walk(rootPid);
  return out;
}

const sum = (xs, pick) => xs.reduce((a, x) => a + (pick(x) ?? 0), 0);
const allKnown = (xs, pick) => xs.length > 0 && xs.every((x) => pick(x) !== null && pick(x) !== undefined);

/** One group's totals in one snapshot. */
export function totals(procs) {
  return {
    pids: procs.map((p) => p.pid).sort((a, b) => a - b),
    cpuSeconds: sum(procs, (p) => p.cpuSeconds),
    rssBytes: sum(procs, (p) => p.rssBytes),
    privateBytes: allKnown(procs, (p) => p.privateBytes) ? sum(procs, (p) => p.privateBytes) : null,
    writeBytes: allKnown(procs, (p) => p.writeBytes) ? sum(procs, (p) => p.writeBytes) : null,
    readBytes: allKnown(procs, (p) => p.readBytes) ? sum(procs, (p) => p.readBytes) : null,
    perProcess: procs.map((p) => ({
      pid: p.pid,
      name: p.name,
      cpuSeconds: p.cpuSeconds,
      rssBytes: p.rssBytes,
      writeBytes: p.writeBytes,
    })),
  };
}

/**
 * Samples named groups on an interval. A group is either `() => pid[]`, root pids whose whole trees count
 * (re-read each time, so children that start later are counted), or `{ only: () => pid[] }`, exactly those
 * processes and none of their children (one Chromium process among its siblings).
 */
export class Sampler {
  /** @param {Record<string, (() => number[]) | { only: () => number[] }>} groups */
  constructor(groups, { intervalMs = 5000 } = {}) {
    this.groups = groups;
    this.intervalMs = intervalMs;
    /** @type {{ at: number, groups: Record<string, ReturnType<typeof totals>> }[]} */
    this.series = [];
    this.running = false;
    this.loop = null;
    this.wake = null;
  }

  /** One sample now. */
  async sample() {
    const snap = await snapshotProcesses();
    const groups = {};
    for (const [name, roots] of Object.entries(this.groups)) {
      const procs = new Map();
      if (typeof roots === 'function') {
        for (const root of roots()) for (const p of treeOf(snap, root)) procs.set(p.pid, p);
      } else {
        for (const pid of roots.only()) {
          const p = snap.procs.get(pid);
          if (p) procs.set(pid, p);
        }
      }
      groups[name] = totals([...procs.values()]);
    }
    this.series.push({ at: snap.at, groups });
    return this.series[this.series.length - 1];
  }

  /** Take a sample now, then one every intervalMs. A read never blocks this process (it takes a second on Windows). */
  async start() {
    await this.sample();
    this.running = true;
    this.loop = (async () => {
      while (this.running) {
        const began = Date.now();
        await new Promise((resolve) => {
          this.wake = resolve;
          setTimeout(resolve, Math.max(0, this.intervalMs - (Date.now() - began)));
        });
        if (this.running) await this.sample();
      }
    })();
    return this;
  }

  /** Let the last sample finish, take one more, and stop. */
  async stop() {
    this.running = false;
    this.wake?.();
    await this.loop;
    await this.sample();
    return this.series;
  }
}

/* ---- Summary --------------------------------------------------------------------- */

const round = (n, places = 2) =>
  n === null || n === undefined ? null : Math.round(n * 10 ** places) / 10 ** places;

/**
 * CPU %, memory and writes of one group over a series. CPU is added up span by span, so a process that
 * started inside the window counts all it used, and one that ended inside it counts what it used up to its
 * last sample.
 */
export function summarise(series, name) {
  const pts = series.filter((s) => s.groups[name]);
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (!first || !last || first === last)
    return {
      samples: pts.length,
      cpuPercent: null,
      peakCpuPercent: null,
      rssBytes: null,
      peakRssBytes: null,
    };
  const spanCpu = (a, b) => {
    const before = new Map(a.groups[name].perProcess.map((p) => [p.pid, p.cpuSeconds]));
    let cpu = 0;
    for (const p of b.groups[name].perProcess) cpu += Math.max(0, p.cpuSeconds - (before.get(p.pid) ?? 0));
    return cpu;
  };
  let cpu = 0;
  let peak = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const c = spanCpu(a, b);
    cpu += c;
    const dt = (b.at - a.at) / 1000;
    if (dt > 0) peak = Math.max(peak, (c / dt) * 100);
  }
  const wall = (last.at - first.at) / 1000;
  const g0 = first.groups[name];
  const g1 = last.groups[name];
  const rss = pts.map((s) => s.groups[name].rssBytes);
  const priv = pts.map((s) => s.groups[name].privateBytes).filter((x) => x !== null);
  let written = null;
  if (g0.writeBytes !== null && g1.writeBytes !== null) {
    written = 0;
    for (let i = 1; i < pts.length; i++) {
      const before = new Map(pts[i - 1].groups[name].perProcess.map((p) => [p.pid, p.writeBytes ?? 0]));
      for (const p of pts[i].groups[name].perProcess)
        written += Math.max(0, (p.writeBytes ?? 0) - (before.get(p.pid) ?? 0));
    }
  }
  return {
    samples: pts.length,
    windowSeconds: round(wall, 1),
    cpuPercent: round((cpu / wall) * 100),
    peakCpuPercent: round(peak),
    rssBytes: Math.round(rss.reduce((a, b) => a + b, 0) / rss.length),
    peakRssBytes: Math.max(...rss),
    privateBytes: priv.length ? Math.round(priv.reduce((a, b) => a + b, 0) / priv.length) : null,
    writeBytes: written,
    processes: g1.pids.length,
  };
}

/** Logical cores, so a CPU % of one core can be read as a share of the machine. */
export const coreCount = () => cpus().length;
