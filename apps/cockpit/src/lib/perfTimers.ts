/**
 * ------------------------------------------------------------------
 *  Title    |  Timer counter (perf mode)
 *  Ref      |  EF1 · docs/testing.md (Efficiency budgets)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Name every timer that keeps the window awake at rest:
 *           |  each setInterval, each setTimeout that re-arms itself
 *           |  or fires again and again, and each requestAnimationFrame
 *           |  loop, with the place in our code that started it. The
 *           |  budget is that nothing fires more often than once a
 *           |  minute while the window is open and idle.
 *  How      |  installTimerCounter() wraps the timer functions on the
 *           |  page and records the caller's stack site when a timer is
 *           |  set and a hit every time its callback runs. reset() starts
 *           |  a window; report() lists the sites seen in it.
 *           |  perfBoot.ts installs it first, and only when the dev
 *           |  server was started with VITE_ANCILE_PERF=1 (pnpm perf).
 *           |  Nothing else imports this file, so a release build holds
 *           |  none of it (apps/cockpit/scripts/no-perf.mjs checks).
 *  Note     |  Line numbers in a dev build are those of the module the
 *           |  dev server transformed, not of the source file; the file
 *           |  and the function name are what to look for.
 *           |  Sentinel for the release check: ancile-perf-timer-counter
 * ------------------------------------------------------------------
 */

/** The string no release file may contain (apps/cockpit/scripts/no-perf.mjs reads it from here). */
export const PERF_SENTINEL = 'ancile-perf-timer-counter';

/** One frame of a stack, as far as it can be read. */
export interface StackFrame {
  fn: string | null;
  file: string;
  line: number;
  col: number;
}

/** A timer site as the report lists it. */
export interface TimerEntry {
  kind: 'interval' | 'timeout' | 'raf';
  /** The first frame in our code: `src/health/useHealth.ts:41:5 in poll`. */
  site: string;
  /** The frame that called the timer function when that is not our code (a library). */
  via: string | null;
  /** The first frames of the stack, for the cases `site` is not enough. */
  stack: string[];
  /** The delay the code asked for (the latest one, for a timeout). Null for a frame loop. */
  delayMs: number | null;
  /** Times the timer was set in the window. */
  scheduled: number;
  /** Times its callback ran in the window. */
  fired: number;
  /** Fires per minute over the window. */
  perMinute: number;
  /** Mean time between two fires; the delay it asked for when it fired once. Null when unknown. */
  periodMs: number | null;
  /** A setInterval, a timeout that arms itself again, or anything that fired at least twice. */
  repeating: boolean;
  /** Repeating, and with a period under a minute. This is the budget breach. */
  tooFast: boolean;
  /** Still armed when the report was taken (intervals only). */
  active: boolean;
}

export interface TimerReport {
  /** How long the window has been open, in ms. */
  windowMs: number;
  /** Every repeating timer, fastest first. */
  timers: TimerEntry[];
  /** How many of them break the once-a-minute budget. */
  tooFast: number;
}

export interface PerfHandle {
  version: 1;
  /** PERF_SENTINEL: in any bundle that holds the counter, so the release check can find it. */
  sentinel: string;
  /** Open a new window: counts start from zero; intervals already armed stay listed. */
  reset(): void;
  report(): TimerReport;
}

export interface InstallOptions {
  /** Where the timer functions live. Default: the page's window. */
  target?: TimerHost;
  /** A clock in ms. Default: performance.now(). */
  now?: () => number;
  /** The least period that is allowed, in ms. Default: one minute. */
  minPeriodMs?: number;
}

/** The part of `window` this file touches (so a test can hand it a stand-in). */
export interface TimerHost {
  setTimeout: typeof setTimeout;
  setInterval: typeof setInterval;
  clearTimeout: typeof clearTimeout;
  clearInterval: typeof clearInterval;
  requestAnimationFrame?: typeof requestAnimationFrame;
  cancelAnimationFrame?: typeof cancelAnimationFrame;
  [key: string]: unknown;
}

const ONE_MINUTE_MS = 60_000;

/**
 * Stack text to frames. Reads the two shapes engines print: V8's `at fn (url:1:2)` and `at url:1:2`,
 * and WebKit's and Gecko's `fn@url:1:2`.
 */
export function parseStack(stack: string): StackFrame[] {
  const frames: StackFrame[] = [];
  for (const raw of stack.split('\n')) {
    const line = raw.trim();
    if (!line || line === 'Error') continue;
    let fn: string | null = null;
    let loc: string | undefined;
    const v8 = /^at\s+(?:(.+?)\s+\()?(.+?)\)?$/.exec(line);
    if (v8) {
      fn = v8[1] ?? null;
      loc = v8[2];
    } else {
      const at = line.indexOf('@');
      if (at < 0) continue;
      fn = line.slice(0, at) || null;
      loc = line.slice(at + 1);
    }
    const m = loc ? /^(.*?):(\d+):(\d+)$/.exec(loc) : null;
    if (!m?.[1] || !m[2] || !m[3]) continue;
    frames.push({
      fn: fn && fn !== 'anonymous' ? fn : null,
      file: m[1],
      line: Number(m[2]),
      col: Number(m[3]),
    });
  }
  return frames;
}

/**
 * A file as a short path: the address and query dropped, and anything under apps/, packages/ or plugins/
 * cut back to that folder (`http://localhost:7941/src/a/b.ts?t=1` becomes `src/a/b.ts`).
 */
export function shortFile(file: string): string {
  let f = (file.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '').split('?')[0] ?? '').replace(/^\/+/, '');
  f = f.replace(/^@fs\//, '');
  const inRepo = /(?:^|\/)((?:apps|packages|plugins)\/.*)$/.exec(f);
  if (inRepo?.[1]) f = inRepo[1];
  return f.replace(/^node_modules\/\.vite\/deps\//, 'deps/');
}

/** This file, as the engine names it (a dev-server address with a query, or a path). */
const OWN_FILE = /[\\/]perfTimers\.ts(?:\?|$)/;

const isLibrary = (f: StackFrame) => /node_modules|\/deps\/|\/@vite\/|\/@react-refresh/.test(f.file);

const describe = (f: StackFrame) => `${shortFile(f.file)}:${f.line}:${f.col}${f.fn ? ` in ${f.fn}` : ''}`;

/** Functions that only pass a timer on (the query client's timeout manager, a bare setTimeout): they say nothing about why. */
const PLUMBING = /^(?:Object\.)?(?:setTimeout|setInterval|systemSetTimeoutZero)$|^TimeoutManager\./;

/**
 * Where in our code a timer was set from: the first frame outside this file and outside libraries. When the
 * whole stack is a library's (the query client re-arming a refetch interval), the first frame that is not
 * plumbing, so the site says what the library was doing (`#updateRefetchInterval`) and not just where.
 */
export function siteOf(frames: StackFrame[]): { site: string; via: string | null; stack: string[] } {
  const own = frames.filter((f) => !OWN_FILE.test(f.file));
  const ours = own.find((f) => !isLibrary(f));
  const first = own[0];
  const site = ours ?? own.find((f) => !(f.fn && PLUMBING.test(f.fn))) ?? first;
  return {
    site: site ? describe(site) : 'unknown',
    via: first && ours && first !== ours ? describe(first) : null,
    stack: own.slice(0, 6).map(describe),
  };
}

interface Site {
  kind: TimerEntry['kind'];
  site: string;
  via: string | null;
  stack: string[];
  delayMs: number | null;
  scheduled: number;
  fires: number[];
  rearmed: number;
  /** Armed intervals by id (a site can hold several). */
  armed: Set<unknown>;
}

export function installTimerCounter(opts: InstallOptions = {}): PerfHandle {
  const host = (opts.target ?? (globalThis as unknown as TimerHost)) as TimerHost;
  const now = opts.now ?? (() => performance.now());
  const minPeriod = opts.minPeriodMs ?? ONE_MINUTE_MS;
  const existing = host.__ancilePerf as PerfHandle | undefined;
  if (existing) return existing;

  const sites = new Map<string, Site>();
  /** The site of each armed interval, so clearInterval can tell which site went quiet. */
  const intervalSite = new Map<unknown, Site>();
  let opened = now();
  /** The site whose callback is running now, so a timeout it sets from the same site counts as re-armed. */
  let firing: Site | null = null;

  const original = {
    setTimeout: host.setTimeout.bind(host),
    setInterval: host.setInterval.bind(host),
    clearTimeout: host.clearTimeout.bind(host),
    clearInterval: host.clearInterval.bind(host),
    requestAnimationFrame: host.requestAnimationFrame?.bind(host),
    cancelAnimationFrame: host.cancelAnimationFrame?.bind(host),
  };

  const siteFor = (kind: TimerEntry['kind']): Site => {
    // React and the query client set timers many calls below our own code: look further down than the default ten.
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 40;
    const stack = new Error().stack ?? '';
    Error.stackTraceLimit = limit;
    const where = siteOf(parseStack(stack));
    const key = `${kind}|${where.site}`;
    let s = sites.get(key);
    if (!s) {
      s = {
        kind,
        site: where.site,
        via: where.via,
        stack: where.stack,
        delayMs: null,
        scheduled: 0,
        fires: [],
        rearmed: 0,
        armed: new Set(),
      };
      sites.set(key, s);
    }
    return s;
  };

  const hit = (s: Site) => {
    s.fires.push(now());
  };

  const run = (s: Site, fn: () => void) => {
    hit(s);
    const outer = firing;
    firing = s;
    try {
      fn();
    } finally {
      firing = outer;
    }
  };

  host.setTimeout = ((fn: unknown, delay?: number, ...args: unknown[]) => {
    if (typeof fn !== 'function') return original.setTimeout(fn as TimerHandler, delay, ...args);
    const s = siteFor('timeout');
    s.scheduled++;
    s.delayMs = delay ?? 0;
    if (firing === s) s.rearmed++;
    return original.setTimeout(() => run(s, () => (fn as (...a: unknown[]) => void)(...args)), delay);
  }) as unknown as typeof setTimeout;

  host.setInterval = ((fn: unknown, delay?: number, ...args: unknown[]) => {
    if (typeof fn !== 'function') return original.setInterval(fn as TimerHandler, delay, ...args);
    const s = siteFor('interval');
    s.scheduled++;
    s.delayMs = delay ?? 0;
    const id = original.setInterval(() => run(s, () => (fn as (...a: unknown[]) => void)(...args)), delay);
    s.armed.add(id as unknown);
    intervalSite.set(id as unknown, s);
    return id;
  }) as unknown as typeof setInterval;

  host.clearInterval = ((id?: unknown) => {
    intervalSite.get(id)?.armed.delete(id);
    intervalSite.delete(id);
    return original.clearInterval(id as Parameters<typeof clearInterval>[0]);
  }) as unknown as typeof clearInterval;

  if (original.requestAnimationFrame) {
    const raf = original.requestAnimationFrame;
    host.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const s = siteFor('raf');
      s.scheduled++;
      return raf((t) => {
        hit(s);
        cb(t);
      });
    }) as typeof requestAnimationFrame;
  }

  const handle: PerfHandle = {
    version: 1,
    sentinel: PERF_SENTINEL,
    reset() {
      opened = now();
      for (const s of sites.values()) {
        s.scheduled = 0;
        s.rearmed = 0;
        s.fires = [];
      }
    },
    report() {
      const t = now();
      const windowMs = Math.max(1, t - opened);
      const timers: TimerEntry[] = [];
      for (const s of sites.values()) {
        const fired = s.fires.length;
        const interval = s.kind === 'interval';
        const loop = s.kind === 'raf' && fired >= 3;
        const repeating = interval ? s.armed.size > 0 || fired > 0 : loop || fired >= 2 || s.rearmed > 0;
        if (!repeating) continue;
        const gap = fired >= 2 ? ((s.fires[fired - 1] ?? 0) - (s.fires[0] ?? 0)) / (fired - 1) : null;
        const periodMs = interval
          ? (s.delayMs ?? gap)
          : (gap ?? (s.kind === 'timeout' && s.rearmed > 0 ? s.delayMs : null));
        timers.push({
          kind: s.kind,
          site: s.site,
          via: s.via,
          stack: s.stack,
          delayMs: s.kind === 'raf' ? null : s.delayMs,
          scheduled: s.scheduled,
          fired,
          perMinute: Math.round((fired / windowMs) * ONE_MINUTE_MS * 100) / 100,
          periodMs: periodMs === null ? null : Math.round(periodMs),
          repeating,
          tooFast: periodMs !== null && periodMs < minPeriod,
          active: interval ? s.armed.size > 0 : true,
        });
      }
      timers.sort(
        (a, b) => (a.periodMs ?? Number.POSITIVE_INFINITY) - (b.periodMs ?? Number.POSITIVE_INFINITY),
      );
      return { windowMs: Math.round(windowMs), timers, tooFast: timers.filter((x) => x.tooFast).length };
    },
  };
  host.__ancilePerf = handle;
  return handle;
}
