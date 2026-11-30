#!/usr/bin/env node
/**
 * ------------------------------------------------------------------
 *  Title    |  pnpm perf:motion
 *  Ref      |  D11, DX4 (frame budgets) · EF1 §1 · docs/motion.md
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  Measure every motion intent against its frame budget:
 *           |  the share of slow frames while it plays, and the main
 *           |  thread's work per frame. One number list with EF1: the
 *           |  budgets are in budgets.json (motion.<intent>.*) and in
 *           |  aperture's motion/intents.ts, and a test keeps the two
 *           |  the same.
 *  How      |  Bundles aperture's motion modules (esbuild, through the
 *           |  Cockpit's Vite), opens them in Chromium on a page of
 *           |  tiles with real shadows and a glass bar, and plays each
 *           |  intent the way the app does (playIntent, the stagger,
 *           |  liftDrag under a real mouse, the hand-off trace and
 *           |  beacon, running ink, a morph, the pearled ring), in
 *           |  Day and Night, Balanced and Beautiful. A frame is slow
 *           |  as the governor counts it (state/prefs.ts frameIsSlow:
 *           |  over 1.5 frames of this display, and over 20 ms). Main
 *           |  thread time is Chromium's own TaskDuration. No server,
 *           |  no port, no stack: the page is set in place.
 *  Note     |  Flags: --out=<file> (perf-report-motion.json),
 *           |  --enforce (exit 1 over a budget), --headed, --rounds=<n>
 *           |  (2: each intent is played this many times per run).
 * ------------------------------------------------------------------
 */

import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { c, mark, ROOT } from '../lib.mjs';
import { evaluateBudgets, loadBudgets } from './metrics.mjs';

export const INTENTS = [
  'respond',
  'arrive',
  'withdraw',
  'lift',
  'acknowledge',
  'think',
  'stream',
  'handoff',
  'transform',
  'alert',
];
const MOTION = join(ROOT, 'packages', 'aperture', 'src', 'motion');
const MODULES = [
  'context',
  'intents',
  'resolve',
  'spring',
  'play',
  'stagger',
  'morph',
  'drag',
  'handoff',
  'ink',
  'mark',
];

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const flag = (name) => process.argv.includes(`--${name}`);

/** The motion modules as one script for the page (no React: the ticker and hooks are not needed here). */
export async function bundleMotion() {
  const cockpit = createRequire(join(ROOT, 'apps', 'cockpit', 'package.json'));
  const esbuild = createRequire(cockpit.resolve('vite'))('esbuild');
  const contents = MODULES.map(
    (m) => `export * from ${JSON.stringify(join(MOTION, `${m}.ts`).replace(/\\/g, '/'))};`,
  ).join('\n');
  const out = await esbuild.build({
    stdin: { contents, resolveDir: MOTION, loader: 'ts' },
    bundle: true,
    format: 'iife',
    globalName: 'Motion',
    write: false,
    target: 'es2022',
    logLevel: 'silent',
  });
  return out.outputFiles[0].text;
}

/** Tiles with real shadows, a glass bar, an answer, a ring and a hand-off layer: the work layer at its busiest. */
const PAGE = `<!doctype html><html data-theme="dark" data-motion="full" data-fid="balanced" data-look="basalt"><head><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;background:#0d0e11;color:#e6e4ef;font:14px/1.5 system-ui,sans-serif}
html[data-theme=light] body{background:#f2efe9;color:#1d1b18}
.bar{position:fixed;top:0;left:0;right:0;height:44px;z-index:5;background:rgb(24 25 30/.55);-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px)}
html[data-theme=light] .bar{background:rgb(255 255 255/.6)}
.grid{display:grid;grid-template-columns:repeat(4,240px);gap:18px;padding:64px 24px 24px;position:relative}
.tile{height:150px;border-radius:12px;background:linear-gradient(160deg,#1d1f25,#16171c);box-shadow:inset 0 1px 0 rgb(255 255 255/.06),0 0 0 1px rgb(255 255 255/.05),0 10px 28px rgb(0 0 0/.4);padding:12px;overflow:hidden}
html[data-theme=light] .tile{background:linear-gradient(160deg,#fff,#faf8f4);box-shadow:0 1px 2px rgb(60 40 20/.12),0 12px 30px rgb(60 40 20/.14)}
html[data-fid=beautiful] .tile{box-shadow:inset 0 1px 0 rgb(255 255 255/.08),0 0 0 1px rgb(157 134 255/.12),0 0 24px rgb(157 134 255/.12),0 14px 34px rgb(0 0 0/.45)}
.tile[data-moving]{box-shadow:0 18px 40px rgb(0 0 0/.45)}
.notch{width:14px;height:14px;border-radius:3px;background:#e8a23a;margin-top:8px}
#ink{position:absolute;left:24px;top:420px;width:980px;margin:0;font-size:15px}
::highlight(ink-new){color:rgb(230 228 239/.62)}::highlight(ink-warm){color:rgb(230 228 239/.84)}
html[data-theme=dark] ::highlight(ink-new){color:#e6e4ef;text-shadow:0 0 6px rgb(157 134 255/.5)}
::highlight(ink-tip){text-shadow:0 0 8px rgb(157 134 255/.7)}
svg.layer{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}
.beacon{fill:#9d86ff}
.chip{position:absolute;left:30px;top:520px;width:90px;height:28px;border-radius:14px;background:#9d86ff}
.panel{position:absolute;left:300px;top:500px;width:520px;height:220px;border-radius:12px;background:#1d1f25;box-shadow:0 10px 28px rgb(0 0 0/.4)}
#ring{position:absolute;left:900px;top:520px;width:64px;height:64px}
#ring .glow{opacity:.3}
</style></head><body><div class="bar"></div><div class="grid" id="grid"></div><p id="ink"></p>
<svg id="ring" viewBox="0 0 34 34"><circle class="glow" cx="17" cy="17" r="9" fill="#9d86ff"/><path id="wax" d="M17,12.6 A4.4,4.4 0 1 1 17,21.4 A4.4,4.4 0 1 1 17,12.6" pathLength="360" fill="none" stroke="#9d86ff" stroke-width="2" stroke-linecap="round" stroke-dasharray="240 360"/></svg>
<svg class="layer" id="hand"></svg></body></html>`;

/** Runs in the page: set up the tiles once, then play an intent by name until it has finished. */
const SETUP = () => {
  const M = window.Motion;
  const grid = document.getElementById('grid');
  for (let i = 0; i < 12; i++) {
    const t = document.createElement('div');
    t.className = 'tile';
    t.innerHTML = `<strong>Tile ${i + 1}</strong><div>Research, 6 sources</div><div class="notch"></div>`;
    grid.append(t);
  }
  const tiles = [...grid.children];
  const ctx = () => M.readMotionContext();
  const all = (hs) => Promise.all(hs.map((h) => h.finished));
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // The lift: the first tile can be picked up; the harness drives the mouse.
  M.liftDrag(tiles[0], { ctx, onDrop: () => null });

  window.__play = async (name) => {
    const r = M.resolveIntent(name, ctx());
    switch (name) {
      case 'respond':
        for (let k = 0; k < 6; k++) {
          await all(
            tiles.map((t) =>
              M.playIntent(t, 'respond', {
                from: { scale: 1, opacity: 1 },
                to: { scale: 0.985, opacity: 1 },
              }),
            ),
          );
          await wait(20);
        }
        return;
      case 'arrive': {
        const plan = M.staggerPlan(tiles.length, ctx());
        await all(tiles.map((t, i) => M.playIntent(t, 'arrive', {}, { delay: plan.rows(i).delay })));
        return;
      }
      case 'withdraw':
        await all(tiles.map((t) => M.playIntent(t, 'withdraw')));
        return;
      case 'acknowledge':
        await all(
          tiles.map((t) =>
            M.playIntent(t.querySelector('.notch'), 'acknowledge', {
              from: { scale: r.travel.scale, opacity: 0 },
            }),
          ),
        );
        return;
      case 'alert':
        await all(
          tiles.map((t) =>
            M.playIntent(t.querySelector('.notch'), 'alert', {
              from: { scale: r.travel.scale, opacity: 0.55 },
              to: { scale: 1, opacity: 1 },
            }),
          ),
        );
        return;
      case 'transform': {
        const chip = document.createElement('div');
        chip.className = 'chip';
        const panel = document.createElement('div');
        panel.className = 'panel';
        document.body.append(chip, panel);
        await M.morph(chip, panel, { ctx: ctx() }).finished;
        chip.remove();
        panel.remove();
        return;
      }
      case 'handoff': {
        const svg = document.getElementById('hand');
        const p = M.handoffPath(box(tiles[2]), box(tiles[0]), [box(tiles[1])], { clearance: 12 });
        svg.innerHTML = `<path d="${p.d}" fill="none" stroke="#9d86ff" stroke-width="2" stroke-dasharray="${p.length}"/><circle class="beacon" r="4" cx="0" cy="0"/>`;
        const trace = svg.firstElementChild;
        const beacon = svg.lastElementChild;
        const ms = Math.max(r.ms, 1);
        const pts = Array.from({ length: 24 }, (_, i) => p.at(i / 23));
        const a = trace.animate([{ strokeDashoffset: p.length }, { strokeDashoffset: 0 }], {
          duration: ms,
          easing: 'ease-in-out',
        });
        const b = beacon.animate(
          pts.map((q) => ({ transform: `translate(${q.x}px, ${q.y}px)` })),
          { duration: ms, easing: 'ease-in-out' },
        );
        await Promise.all([a.finished, b.finished]);
        svg.innerHTML = '';
        return;
      }
      case 'think': {
        // The ring takes up a pearl a step at a time; the edge breathes while work runs (light, opacity only).
        const wax = document.getElementById('wax');
        const glow = document.querySelector('#ring .glow');
        const loop = r.loopMs
          ? glow.animate([{ opacity: 0.2 }, { opacity: 0.5 }, { opacity: 0.2 }], {
              duration: Math.min(r.loopMs, 1800),
              iterations: 1,
            })
          : null;
        for (const len of [280, 320, 240]) {
          const a = wax.animate(
            [{ strokeDasharray: wax.getAttribute('stroke-dasharray') }, { strokeDasharray: `${len} 360` }],
            { duration: Math.max(r.ms, 1), easing: 'ease-in-out', fill: 'forwards' },
          );
          await a.finished;
          wax.setAttribute('stroke-dasharray', `${len} 360`);
          a.cancel();
          await wait(120);
        }
        loop?.cancel();
        return;
      }
      case 'stream': {
        const p = document.getElementById('ink');
        p.textContent = '';
        const ink = M.runningInk(p, { ctx });
        const words =
          'Everest is 8,848.86 m tall, so 8,849 m partly holds: it rounds the surveyed height, which every source under the answer gives to the centimetre, and the claim is marked as one that partly holds.'.split(
            ' ',
          );
        for (const w of words) {
          p.append(document.createTextNode(`${w} `));
          await wait(28);
        }
        await wait(Math.max(r.ms * 3, 60));
        ink.destroy();
        return;
      }
      default:
        return;
    }
  };
};

/** Frame intervals and main-thread time while `run` plays. */
async function measure(page, cdp, run) {
  const task = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    return metrics.find((m) => m.name === 'TaskDuration')?.value ?? 0;
  };
  await page.evaluate(() => {
    // One recorder at a time: a new measurement ends the last one's loop.
    window.__gen = (window.__gen ?? 0) + 1;
    const gen = window.__gen;
    const frames = [];
    window.__frames = frames;
    const loop = (t) => {
      if (window.__gen !== gen) return;
      frames.push(t);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  const t0 = await task();
  await run();
  const t1 = await task();
  const frames = await page.evaluate(() => {
    window.__gen++;
    return window.__frames;
  });
  const dts = frames.slice(1).map((t, i) => t - frames[i]);
  const usable = dts.filter((d) => d > 4 && d < 250);
  const display = usable.length ? Math.min(...usable) : 1000 / 60;
  // As the governor counts it (state/prefs.ts frameIsSlow).
  const slow = dts.filter((d) => d > Math.max(20, display * 1.5)).length;
  return {
    frames: dts.length,
    displayMs: Math.round(display * 100) / 100,
    slowFramePct: dts.length ? Math.round((slow / dts.length) * 1000) / 10 : 0,
    mainMsPerFrame: dts.length ? Math.round(((t1 - t0) * 1000 * 100) / dts.length) / 100 : 0,
  };
}

/** Drag the first tile under a real mouse: press, hold, a path of moves, release, and its landing. */
async function drag(page) {
  const b = await page.locator('.tile').first().boundingBox();
  const x = b.x + 40;
  const y = b.y + 30;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(200);
  for (let i = 1; i <= 30; i++) {
    await page.mouse.move(x + i * 12, y + Math.sin(i / 4) * 40);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(700);
}

export async function measureMotion({ headed = false, rounds = 2 } = {}) {
  const script = await bundleMotion();
  const browser = await chromium.launch({ headless: !headed });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
    await page.setContent(PAGE);
    await page.addScriptTag({ content: script });
    await page.evaluate(`(${SETUP.toString()})()`);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    // A pass that is not measured, so the first intent does not pay for the page warming up.
    for (const name of INTENTS)
      await (name === 'lift' ? drag(page) : page.evaluate((n) => window.__play(n), name));
    const intents = {};
    for (const name of INTENTS) {
      intents[name] = {};
      for (const theme of ['light', 'dark'])
        for (const fid of ['balanced', 'beautiful']) {
          await page.evaluate(
            ([t, f]) => {
              document.documentElement.dataset.theme = t;
              document.documentElement.dataset.fid = f;
              document.documentElement.dataset.look = t === 'light' ? 'lime' : 'basalt';
            },
            [theme, fid],
          );
          const runs = [];
          for (let k = 0; k < rounds; k++)
            runs.push(
              await measure(page, cdp, () =>
                name === 'lift' ? drag(page) : page.evaluate((n) => window.__play(n), name),
              ),
            );
          const key = `${theme === 'light' ? 'day' : 'night'}.${fid}`;
          intents[name][key] = {
            frames: runs.reduce((n, r) => n + r.frames, 0),
            displayMs: Math.min(...runs.map((r) => r.displayMs)),
            slowFramePct: Math.max(...runs.map((r) => r.slowFramePct)),
            mainMsPerFrame: Math.max(...runs.map((r) => r.mainMsPerFrame)),
          };
        }
    }
    return { schema: 1, measuredAt: new Date().toISOString(), motion: { intents } };
  } finally {
    await browser.close();
  }
}

async function main() {
  const out = resolve(ROOT, arg('out', 'perf-report-motion.json'));
  const rounds = Math.max(1, Number(arg('rounds', '2')) || 2);
  console.log(`${mark.step} Playing each motion intent in Chromium (Day and Night, Balanced and Beautiful)`);
  const report = await measureMotion({ headed: flag('headed'), rounds });
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  const rows = evaluateBudgets(report, loadBudgets()).filter((r) => r.id.startsWith('motion.'));
  const pad = (s, n) => String(s).padEnd(n);
  console.log(`\n${pad('Budget', 34)}${pad('Value', 10)}${pad('Max', 8)}Status`);
  for (const r of rows) {
    const status = r.status === 'pass' ? c.ok('pass') : r.status === 'fail' ? c.fail('over') : r.status;
    console.log(`${pad(r.id, 34)}${pad(r.value ?? '-', 10)}${pad(r.max, 8)}${status}`);
  }
  console.log(`\nWritten to ${out}`);
  const failed = rows.filter((r) => r.status === 'fail');
  if (failed.length && flag('enforce')) {
    console.error(`${mark.fail} ${failed.length} motion budget(s) over.`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main().catch((e) => {
    console.error(`${mark.fail} The motion measurement could not run: ${e?.message ?? e}`);
    process.exit(2);
  });
