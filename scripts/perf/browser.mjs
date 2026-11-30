/**
 * ------------------------------------------------------------------
 *  Title    |  The Cockpit in a browser
 *  Ref      |  EF1 §1 (Start-up, Rest), §2 · docs/testing.md
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  The two things only a browser can measure: how long
 *           |  the window takes to be usable, and what it costs while
 *           |  it sits open and idle.
 *  How      |  Playwright drives Chromium, paired with Core by the
 *           |  session cookie the harness made.
 *           |  Start-up: "usable" is the later of two moments: the
 *           |  shell (banner, navigation and main) has been painted,
 *           |  and Core has answered its first API call. Cold is a
 *           |  fresh profile (no HTTP cache, no stored state); warm is
 *           |  a second visit in the same profile, so the page can
 *           |  paint from what it kept.
 *           |  Rest: the page stays open on Home. The timer counter in
 *           |  the page (src/lib/perfTimers.ts) is reset when the window
 *           |  opens and read when it closes; Chromium's own counters
 *           |  give the main thread's CPU time and the GPU process's,
 *           |  and the sampler reads the OS counters of every process.
 * ------------------------------------------------------------------
 */

import { chromium } from '@playwright/test';
import { sleep } from '../lib.mjs';

const VIEWPORT = { width: 1440, height: 900 };

/**
 * Runs before any script of the page: notes when the shell is in the DOM and painted. A start-up context only;
 * the rest page has none, so nothing but the app is on it.
 */
const STARTUP_PROBE = `(() => {
  const m = { shellDomAt: null, shellPaintAt: null, coreAnswerAt: null, requests: 0, transferBytes: 0 };
  window.__perfStartup = m;
  // The dev server sends a thousand modules before the first API call: keep room for them, and watch with an
  // observer, which sees every entry even when the buffer is full.
  performance.setResourceTimingBufferSize(20000);
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      m.requests++;
      m.transferBytes += e.transferSize || 0;
      if (m.coreAnswerAt === null && e.name.includes('/api/v1/') && !e.name.includes('/session/') && e.responseStatus >= 200 && e.responseStatus < 300)
        m.coreAnswerAt = e.responseEnd;
    }
  }).observe({ type: 'resource', buffered: true });
  const check = () => {
    if (m.shellDomAt !== null) return;
    // The landmarks the shell has (the e2e suite finds them by role): header, nav and main, or an explicit role.
    if (document.querySelector('header, [role="banner"]') && document.querySelector('nav, [role="navigation"]') && document.querySelector('main, [role="main"]')) {
      m.shellDomAt = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => { m.shellPaintAt = performance.now(); }));
    }
  };
  new MutationObserver(check).observe(document, { childList: true, subtree: true });
})();`;

export const launchBrowser = ({ headed = false } = {}) => chromium.launch({ headless: !headed });

/** A context that is already paired with Core (the session cookie, for both of the addresses the page may use). */
export async function pairedContext(browser, { cookie, urls, probe = false }) {
  const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: 'dark' });
  await context.addCookies(urls.map((url) => ({ name: cookie.name, value: cookie.value, url })));
  if (probe) await context.addInitScript(STARTUP_PROBE);
  return context;
}

/** Load the page in a new tab of `context` and say when it was usable. */
async function loadOnce(context, url, timeoutMs) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url, { waitUntil: 'commit', timeout: timeoutMs });
  // Usable = the shell is painted AND Core has answered. Both are noted by the probe in the page.
  await page.waitForFunction(
    () => window.__perfStartup?.shellPaintAt != null && window.__perfStartup?.coreAnswerAt != null,
    null,
    { timeout: timeoutMs, polling: 25 },
  );
  const probe = await page.evaluate(() => {
    const fcp = performance.getEntriesByName('first-contentful-paint')[0];
    const m = window.__perfStartup;
    return {
      shellPaintMs: m.shellPaintAt,
      coreAnswerMs: m.coreAnswerAt,
      firstContentfulPaintMs: fcp ? fcp.startTime : null,
      requests: m.requests,
      transferKB: Math.round(m.transferBytes / 1024),
    };
  });
  return { page, errors, ...probe, usableMs: Math.max(probe.shellPaintMs, probe.coreAnswerMs) };
}

const round = (n, p = 0) => (n === null || n === undefined ? null : Math.round(n * 10 ** p) / 10 ** p);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

const summary = (runs) => ({
  usableMs: round(median(runs.map((r) => r.usableMs))),
  samplesMs: runs.map((r) => round(r.usableMs)),
  shellPaintMs: round(median(runs.map((r) => r.shellPaintMs))),
  coreAnswerMs: round(median(runs.map((r) => r.coreAnswerMs))),
  firstContentfulPaintMs: round(median(runs.map((r) => r.firstContentfulPaintMs ?? 0))),
  requests: round(median(runs.map((r) => r.requests))),
  transferKB: round(median(runs.map((r) => r.transferKB))),
  pageErrors: [...new Set(runs.flatMap((r) => r.errors))].slice(0, 5),
});

/**
 * Time to a usable window, cold then warm. Cold is a new profile each time; warm is the same profile visited
 * again after the first visit has had time to store its state.
 */
export async function measureStartup(
  browser,
  { url, cookie, cookieUrls, runs = 3, timeoutMs = 90_000, log = () => {} },
) {
  const cold = [];
  let keep = null;
  for (let i = 0; i < runs; i++) {
    const context = await pairedContext(browser, { cookie, urls: cookieUrls, probe: true });
    const r = await loadOnce(context, url, timeoutMs);
    log(`  cold ${i + 1}: ${round(r.usableMs)} ms`);
    cold.push(r);
    await r.page.close();
    if (i === runs - 1) keep = context;
    else await context.close();
  }
  // Time for the first visit's state (stored queries, preferences) to be written before the second.
  await sleep(3000);
  const warm = [];
  for (let i = 0; i < runs; i++) {
    const r = await loadOnce(keep, url, timeoutMs);
    log(`  warm ${i + 1}: ${round(r.usableMs)} ms`);
    warm.push(r);
    await r.page.close();
  }
  await keep.close();
  return { cold: summary(cold), warm: summary(warm) };
}

const metric = (list, name) => list.find((m) => m.name === name)?.value ?? null;

/**
 * Open the Cockpit on Home, let it settle, then watch it for `seconds`. `sampler` (already built, not yet
 * started; null to leave the OS counters out) reads the OS counters, `onWindow` is told when the window opens
 * and closes so the caller can reset and read its own counters (the database's, the services' log bytes).
 */
export async function measureRest(
  browser,
  { url, cookie, cookieUrls, seconds, settleSeconds, sampler, chromium: group, onWindow, log = () => {} },
) {
  const context = await pairedContext(browser, { cookie, urls: cookieUrls });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url, { waitUntil: 'commit', timeout: 90_000 });
  await page.waitForSelector('main, [role="main"]', { timeout: 90_000 });
  const counterOn = await page.evaluate(() => Boolean(window.__ancilePerf));
  log(`  settling for ${settleSeconds} s`);
  await sleep(settleSeconds * 1000);

  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  const browserCdp = await browser.newBrowserCDPSession();
  const processInfo = async () => (await browserCdp.send('SystemInfo.getProcessInfo')).processInfo;
  const pidsOf = (info, type) => info.filter((p) => p.type === type).map((p) => p.id);
  const before = await processInfo();
  // The sampler follows these Chromium processes one by one (not their trees: the browser process is every other one's parent).
  group?.set({
    renderer: pidsOf(before, 'renderer'),
    gpu: pidsOf(before, 'gpu'),
    browser: pidsOf(before, 'browser'),
    utility: pidsOf(before, 'utility'),
  });

  await sampler?.start();
  const m0 = (await cdp.send('Performance.getMetrics')).metrics;
  if (counterOn) await page.evaluate(() => window.__ancilePerf.reset());
  const opened = await onWindow('open');
  log(`  at rest for ${seconds} s`);
  await sleep(seconds * 1000);
  const m1 = (await cdp.send('Performance.getMetrics')).metrics;
  const timers = counterOn ? await page.evaluate(() => window.__ancilePerf.report()) : null;
  const closed = await onWindow('close');
  const after = await processInfo();
  const series = sampler ? await sampler.stop() : [];

  const wall = metric(m1, 'Timestamp') - metric(m0, 'Timestamp');
  const cpuOf = (list, type) => list.filter((p) => p.type === type).reduce((n, p) => n + (p.cpuTime ?? 0), 0);
  const gpuCpu = cpuOf(after, 'gpu') - cpuOf(before, 'gpu');
  const hasGpu = before.some((p) => p.type === 'gpu');
  const out = {
    series,
    counterInstalled: counterOn,
    timers,
    opened,
    closed,
    wallSeconds: round(wall, 1),
    mainThreadCpuPercent: round(((metric(m1, 'ThreadTime') - metric(m0, 'ThreadTime')) / wall) * 100, 2),
    rendererCpuPercent: round(((cpuOf(after, 'renderer') - cpuOf(before, 'renderer')) / wall) * 100, 2),
    gpuCpuPercent: hasGpu ? round((gpuCpu / wall) * 100, 2) : null,
    jsHeapMB: round(metric(m1, 'JSHeapUsedSize') / 1048576, 1),
    domNodes: metric(m1, 'Nodes'),
    eventListeners: metric(m1, 'JSEventListeners'),
    documents: metric(m1, 'Documents'),
    pageErrors: [...new Set(errors)].slice(0, 5),
  };
  await context.close();
  return out;
}
