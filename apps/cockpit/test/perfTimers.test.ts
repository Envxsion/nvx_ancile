/**
 * ------------------------------------------------------------------
 *  Title    |  Timer counter (perf mode)
 *  Ref      |  EF1 §6 · docs/testing.md (Efficiency budgets)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The counter that `pnpm perf` puts on the page can fail:
 *           |  a setInterval(…, 5000) planted in a page is reported, by
 *           |  the file that planted it, as breaking the once-a-minute
 *           |  budget; a timeout that arms itself again is reported
 *           |  and a one-shot is not; a frame loop is reported; an
 *           |  interval that was cleared is not. Perf mode stays off
 *           |  unless it is asked for, and the release check finds the
 *           |  counter in a bundle.
 *  How      |  Fake timers stand in for the page's, so a minute passes
 *           |  in a moment. The counter is installed on a stand-in host
 *           |  and reads the clock the fake timers drive.
 * ------------------------------------------------------------------
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain ESM script, no types
import { findPerf, markers } from '../scripts/no-perf.mjs';
import {
  installTimerCounter,
  PERF_SENTINEL,
  type PerfHandle,
  parseStack,
  shortFile,
  siteOf,
  type TimerHost,
} from '../src/lib/perfTimers';

/** A page's timer functions, backed by the fake clock, with a frame loop of 16 ms. */
function pageHost(): TimerHost {
  const host = {
    setTimeout: globalThis.setTimeout,
    setInterval: globalThis.setInterval,
    clearTimeout: globalThis.clearTimeout,
    clearInterval: globalThis.clearInterval,
    requestAnimationFrame: (cb: FrameRequestCallback) =>
      globalThis.setTimeout(() => cb(performance.now()), 16) as unknown as number,
    cancelAnimationFrame: (id: number) => globalThis.clearTimeout(id),
  };
  return host as unknown as TimerHost;
}

let host: TimerHost;
let perf: PerfHandle;

beforeEach(() => {
  vi.useFakeTimers();
  host = pageHost();
  perf = installTimerCounter({ target: host, now: () => Date.now() });
});
afterEach(() => vi.useRealTimers());

/** Run `ms` of page time. */
const wait = (ms: number) => vi.advanceTimersByTime(ms);

describe('the timer counter', () => {
  it('catches a setInterval(…, 5000) planted in a page, with the file that set it', () => {
    host.setInterval(() => {}, 5000);
    wait(60_000);
    const report = perf.report();
    expect(report.tooFast).toBe(1);
    const [t] = report.timers;
    expect(t).toMatchObject({ kind: 'interval', delayMs: 5000, periodMs: 5000, fired: 12, tooFast: true });
    expect(t?.site).toMatch(/perfTimers\.test\.ts:\d+:\d+/);
    expect(t?.perMinute).toBeCloseTo(12, 0);
  });

  it('lists every setInterval, and breaks the budget only for those under a minute', () => {
    host.setInterval(() => {}, 5 * 60_000);
    wait(60_000);
    const [t] = perf.report().timers;
    expect(t).toMatchObject({ kind: 'interval', periodMs: 300_000, fired: 0, tooFast: false, active: true });
    expect(perf.report().tooFast).toBe(0);
  });

  it('an interval that was cleared still counts for the window it fired in, and not for the next', () => {
    const id = host.setInterval(() => {}, 5000);
    wait(20_000);
    host.clearInterval(id);
    wait(40_000);
    expect(perf.report().timers[0]).toMatchObject({
      kind: 'interval',
      fired: 4,
      active: false,
      tooFast: true,
    });
    perf.reset();
    wait(60_000);
    expect(perf.report().timers).toEqual([]);
  });

  it('catches a setTimeout chain that arms itself again, and not a one-shot', () => {
    const tick = () => {
      host.setTimeout(tick, 10_000);
    };
    host.setTimeout(tick, 10_000);
    host.setTimeout(() => {}, 1000);
    wait(60_000);
    const report = perf.report();
    expect(report.timers).toHaveLength(1);
    // The site that arms it again is the chain; the first arming, from elsewhere, is a one-shot.
    expect(report.timers[0]).toMatchObject({ kind: 'timeout', fired: 5, periodMs: 10_000, tooFast: true });
    expect(report.timers[0]?.site).toMatch(/perfTimers\.test\.ts/);
  });

  it('a chain that fires once a minute or less is listed but within budget', () => {
    const tick = () => {
      host.setTimeout(tick, 90_000);
    };
    host.setTimeout(tick, 90_000);
    wait(200_000);
    const [t] = perf.report().timers;
    expect(t).toMatchObject({ kind: 'timeout', periodMs: 90_000, tooFast: false });
  });

  it('catches a frame loop', () => {
    const loop = () => {
      host.requestAnimationFrame?.(loop);
    };
    loop();
    wait(1000);
    const [t] = perf.report().timers;
    expect(t).toMatchObject({ kind: 'raf', tooFast: true });
    expect(t?.fired).toBeGreaterThan(50);
  });

  it('reset opens a new window: what happened before it is not counted', () => {
    host.setInterval(() => {}, 5000);
    wait(60_000);
    perf.reset();
    wait(30_000);
    const [t] = perf.report().timers;
    expect(t?.fired).toBe(6);
    expect(perf.report().windowMs).toBe(30_000);
  });

  it('runs the callback with its arguments and leaves the timer id usable', () => {
    const seen: unknown[] = [];
    const id = host.setTimeout((a: unknown, b: unknown) => seen.push(a, b), 100, 'x', 2);
    wait(100);
    expect(seen).toEqual(['x', 2]);
    expect(() => host.clearTimeout(id)).not.toThrow();
  });

  it('installs once per page', () => {
    expect(installTimerCounter({ target: host })).toBe(perf);
  });
});

describe('reading a stack', () => {
  it('reads V8 frames, with and without a function name', () => {
    const frames = parseStack(
      [
        'Error',
        '    at poll (http://localhost:7941/src/health/useHealth.ts?t=1:41:5)',
        '    at http://localhost:7941/src/app/Shell.tsx:9:1',
        '    at async Object.run (node:internal/x:1:2)',
      ].join('\n'),
    );
    expect(frames.map((f) => [f.fn, f.line, f.col])).toEqual([
      ['poll', 41, 5],
      [null, 9, 1],
      ['async Object.run', 1, 2],
    ]);
  });

  it('reads WebKit and Gecko frames', () => {
    const frames = parseStack('poll@http://localhost:7941/src/a.ts:3:4\n@http://localhost:7941/src/b.ts:5:6');
    expect(frames.map((f) => [f.fn, f.file, f.line])).toEqual([
      ['poll', 'http://localhost:7941/src/a.ts', 3],
      [null, 'http://localhost:7941/src/b.ts', 5],
    ]);
  });

  it('names what a library was doing when no frame of ours is on the stack', () => {
    const frames = parseStack(
      [
        'Error',
        '    at Object.setInterval (http://localhost:7941/node_modules/.vite/deps/chunk-ABC.js?v=1:5:37)',
        '    at TimeoutManager.setInterval (http://localhost:7941/node_modules/.vite/deps/chunk-ABC.js?v=1:109:27)',
        '    at #updateRefetchInterval (http://localhost:7941/node_modules/.vite/deps/chunk-ABC.js?v=1:1756:46)',
        '    at QueryObserver.onQueryUpdate (http://localhost:7941/node_modules/.vite/deps/chunk-ABC.js?v=1:1914:48)',
      ].join('\n'),
    );
    const where = siteOf(frames);
    expect(where.site).toBe('deps/chunk-ABC.js:1756:46 in #updateRefetchInterval');
    expect(where.stack[0]).toMatch(/Object\.setInterval/);
    // A frame of ours, when there is one, wins over any library frame.
    const withOurs = parseStack(
      [
        'Error',
        '    at Object.setInterval (http://x/deps/a.js:1:1)',
        '    at poll (http://x/src/a/b.ts:3:4)',
      ].join('\n'),
    );
    expect(siteOf(withOurs).site).toBe('src/a/b.ts:3:4 in poll');
  });

  it('shortens a file to where it lives in the repository', () => {
    expect(shortFile('http://localhost:7941/src/a/b.ts?t=1')).toBe('src/a/b.ts');
    expect(shortFile('http://localhost:7941/@fs/C:/dev/nvx/packages/aperture/src/x.ts')).toBe(
      'packages/aperture/src/x.ts',
    );
    expect(shortFile('http://localhost:7941/node_modules/.vite/deps/react-query.js?v=2')).toBe(
      'deps/react-query.js',
    );
  });
});

describe('perf mode stays off unless it is asked for', () => {
  it('importing perfBoot without VITE_ANCILE_PERF leaves the page alone', async () => {
    delete (window as unknown as Record<string, unknown>).__ancilePerf;
    const before = window.setInterval;
    await import('../src/lib/perfBoot');
    expect((window as unknown as Record<string, unknown>).__ancilePerf).toBeUndefined();
    expect(window.setInterval).toBe(before);
  });
});

describe('the release check', () => {
  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const fakeDist = (files: Record<string, string>) => {
    dir = mkdtempSync(join(tmpdir(), 'ancile-noperf-'));
    for (const [name, body] of Object.entries(files)) {
      const p = join(dir, name);
      mkdirSync(join(p, '..'), { recursive: true });
      writeFileSync(p, body);
    }
    return dir;
  };

  it('reads the sentinel from the file that defines it, and the name the page gets', () => {
    expect(markers()).toEqual([PERF_SENTINEL, '__ancilePerf']);
  });

  it('passes a build with only the app in it', () => {
    expect(findPerf(fakeDist({ 'index.html': '<div id=root>', 'assets/a.js': 'console.log(1)' }))).toEqual(
      [],
    );
  });

  it('fails a build that holds the counter, however the bundler named the chunk', () => {
    const d = fakeDist({ 'assets/index-a.js': `window.__ancilePerf={sentinel:"${PERF_SENTINEL}"}` });
    expect(findPerf(d).join('\n')).toMatch(/assets\/index-a\.js contains/);
  });
});
