/**
 * ------------------------------------------------------------------
 *  Title    |  One pass of the gallery
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Open the gallery, show one story state, run its play
 *           |  steps with real input, then measure every cell in each
 *           |  world: the static rules, a Tab walk for focus, a
 *           |  screenshot (a boxed one when something is wrong).
 *  How      |  The specs call measure() and attach what it returns;
 *           |  the reporter (reporter.ts) judges it against the
 *           |  baseline. Nothing in here decides pass or fail.
 * ------------------------------------------------------------------
 */

import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';
import type { StoryInfo } from '../../../apps/cockpit/testbed/gallery/api';
import {
  type DataSet,
  type Fidelity,
  GALLERY_PATH,
  GALLERY_PORT,
  type WorldId,
} from '../../../apps/cockpit/testbed/gallery/dims';
import type { CellSpec } from '../../../apps/cockpit/testbed/gallery/harness';
import type { Step } from '../../../apps/cockpit/testbed/gallery/types';
import { MAX_TAB_STOPS } from '../config.mjs';
import { rules } from '../inpage/rules.mjs';
import type { CellResult, Fault, OptOut } from './types';

export const env = {
  url: process.env.GALLERY_URL ?? `http://127.0.0.1:${GALLERY_PORT}`,
  shots: process.env.GALLERY_NO_SHOTS !== '1',
  only: (process.env.GALLERY_ONLY ?? '').split(',').filter(Boolean),
  seed: process.env.GALLERY_SEED ?? '',
  report: resolve(process.cwd(), process.env.GALLERY_REPORT_DIR ?? 'gallery-report'),
  noVariants: process.env.GALLERY_NO_VARIANTS === '1',
};

/** Where a test's time went, by step, in ms: attached to the test and summed by the reporter (one line at the end). */
const prof: Record<string, number> = {};
const timed = async <T>(step: string, f: () => Promise<T>): Promise<T> => {
  const t0 = performance.now();
  try {
    return await f();
  } finally {
    prof[step] = (prof[step] ?? 0) + performance.now() - t0;
  }
};

export const cellKey = (c: CellSpec) =>
  c.kind === 'tile'
    ? `tile-${c.w}${c.h ? `x${c.h}` : ''}`
    : c.kind === 'neighbours'
      ? `neighbours-${c.w}`
      : `stage-${c.at}`;

/** Pages already showing the gallery: a worker's page (lib/fixtures.ts) is opened once and reused. */
const opened = new WeakSet<Page>();

export async function openGallery(page: Page): Promise<void> {
  if (opened.has(page) && !page.isClosed()) return;
  await timed('open', async () => {
    await page.goto(`${env.url}${GALLERY_PATH}?bare=1`);
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-gallery-ready'), null, {
      timeout: 60_000,
    });
    opened.add(page);
  });
}

/** Size every page the test uses, and open the gallery on each (once: a worker's pages are reused). */
export async function prepare(pages: Page[], size: { width: number; height: number }): Promise<void> {
  await Promise.all(
    pages.map(async (p) => {
      await p.setViewportSize(size);
      await openGallery(p);
    }),
  );
}

/**
 * Run jobs on several pages at once (a worker's page and its twin, lib/fixtures.ts), each page taking the next job
 * when it is free. Most of a pass is the browser settling, animating and waiting for a key, so two pages finish in
 * about half the time. Every job is done before this returns; the first failure is thrown after.
 */
export async function inParallel<T>(
  pages: Page[],
  jobs: readonly T[],
  run: (page: Page, job: T) => Promise<void>,
): Promise<void> {
  const queue = [...jobs];
  const failures: unknown[] = [];
  await Promise.all(
    pages.map(async (page) => {
      for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
        try {
          await run(page, job);
        } catch (e) {
          failures.push(e);
          queue.length = 0;
        }
      }
    }),
  );
  if (failures.length) throw failures[0];
}

export interface ShowRequest {
  id: string;
  state: string;
  data: DataSet;
  world: WorldId;
  cells: CellSpec[];
  profile?: string;
  fidelity?: Fidelity;
}

/** Pages with a pointer still held down by a `hold` step: the next show lets go before it resets. */
const held = new WeakSet<Page>();

/**
 * Pages whose pointer a play step moved. A page of its own starts with no pointer on it; a worker's page (lib/fixtures.ts)
 * keeps the last one, and an element under it shows its hover look (a message's toolbar). The next show moves it away.
 */
const pointed = new WeakSet<Page>();

export const show = async (page: Page, req: ShowRequest) => {
  if (held.delete(page)) await page.mouse.up();
  if (pointed.delete(page)) await page.mouse.move(-20, -20);
  return timed('show', () => page.evaluate((r) => window.__gallery.show(r), req));
};

/** Run play steps with real input. A step that cannot run is reported, not thrown. */
export async function play(page: Page, cell: Locator, steps: Step[]): Promise<string[]> {
  return timed('play', () => playSteps(page, cell, steps));
}

async function playSteps(page: Page, cell: Locator, steps: Step[]): Promise<string[]> {
  const problems: string[] = [];
  for (const s of steps) {
    try {
      if (s.do !== 'wait' && s.do !== 'press' && s.do !== 'focus') pointed.add(page);
      if (s.do === 'wait') await page.waitForTimeout(s.ms);
      else if (s.do === 'press') {
        if (s.target) await (s.page ? page : cell).locator(s.target).first().press(s.key, { timeout: 5000 });
        else await page.keyboard.press(s.key);
      } else {
        const t = (s.page ? page : cell).locator(s.target).first();
        if (s.do === 'click')
          await t.click({ timeout: 5000, ...(s.button === 'right' ? { button: 'right' as const } : {}) });
        else if (s.do === 'dblclick') await t.dblclick({ timeout: 5000 });
        else if (s.do === 'hover') await t.hover({ timeout: 5000 });
        else if (s.do === 'hold') {
          await t.hover({ timeout: 5000 });
          await page.mouse.down();
          held.add(page);
        } else if (s.do === 'focus') await t.focus({ timeout: 5000 });
        else if (s.do === 'type') {
          await t.click({ timeout: 5000 });
          await page.keyboard.type(s.text);
        }
      }
    } catch (e) {
      problems.push(
        `play step ${JSON.stringify(s)} did not run: ${String((e as Error).message).split('\n')[0]}`,
      );
    }
  }
  await page.evaluate(() => window.__gallery.settle());
  return problems;
}

export interface MeasureOptions {
  info: StoryInfo['states'][number] & { storyId: string };
  data: DataSet | 'screen';
  variant: string;
  worlds: readonly WorldId[];
  cells: CellSpec[];
  windowWidth: number;
  engine: string;
  pointer?: 'fine' | 'coarse';
  /** Limit to these rules (the touch pass runs `tap` only). */
  only?: string[];
  forced?: boolean;
  walk?: boolean;
  shots?: boolean;
  textSize?: boolean;
  /** Judge only what is inside this selector (the neighbours pass: the middle pane, not the ones beside it). */
  scope?: string;
}

export const slug = (s: string) => s.replace(/[^\w.-]+/g, '_');

export async function shoot(page: Page, cell: Locator, stage: boolean, file: string): Promise<string> {
  mkdirSync(dirname(file), { recursive: true });
  // A contact sheet, not a pixel baseline: a JPEG encodes several times faster than a PNG of a tile (SB17).
  const jpeg = file.endsWith('.jpg') ? { type: 'jpeg' as const, quality: 72 } : {};
  const opts = {
    path: file,
    caret: 'hide' as const,
    scale: 'css' as const,
    ...jpeg,
  };
  if (stage) await page.screenshot(opts);
  else await cell.screenshot(opts);
  return file;
}

export async function walkFocus(
  page: Page,
  cell: string,
  forced: boolean,
  selector = `[data-cell="${cell}"]`,
  layers = true,
): Promise<{ faults: Fault[]; stops: number }> {
  const faults: Fault[] = [];
  let stops = 0;
  const ready = await page.evaluate(rules, { op: 'sentinel', cell });
  if (!ready) return { faults, stops };
  // The ring animates in (140 ms) and the walk waited for it at every stop. It is measured where it ends, so the
  // arrival is switched off for the walk: the same rings, without 140 ms a stop (SB17).
  await page.evaluate(() => {
    const el = document.createElement('style');
    el.id = 'g-walk-style';
    el.textContent = ':focus-visible{animation:none!important}';
    document.head.append(el);
  });
  for (let i = 0; i < MAX_TAB_STOPS; i++) {
    prof['n:stops'] = (prof['n:stops'] ?? 0) + 1;
    await timed('walk.press', () => page.keyboard.press('Tab'));
    // The focus ring animates in (140 ms): measure it once it has arrived.
    await timed('walk.settle', () =>
      page.evaluate(async () => {
        const finite = document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY);
        await Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
      }),
    );
    type FocusResult = {
      done?: boolean;
      rule?: string;
      label: string;
      target?: string;
      message?: string;
      hint?: string;
      rect?: Fault['rect'];
      skippedBy?: string | null;
    };
    const measureFocus = (recheck: boolean) =>
      page.evaluate(rules, {
        op: 'focus',
        cellSelector: selector,
        cell,
        forced,
        layers,
        recheck,
      }) as Promise<FocusResult>;
    let r = await timed('walk.measure', () => measureFocus(false));
    // A ring that is missing may only be late (an engine applies :focus-visible a frame after the key, and WebKit
    // reports the ring's arrival animation finished a frame or more before the computed style shows it): a fault
    // stays missing, so a few more looks cost nothing where there is none (four, 40 ms apart: eight at 60 ms cost a second at every ring that really is missing).
    for (let again = 0; again < 4 && !r.done && r.rule === 'focus'; again++) {
      prof['n:retries'] = (prof['n:retries'] ?? 0) + 1;
      await page.evaluate(
        () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      );
      await page.waitForTimeout(40);
      r = await measureFocus(true);
    }

    if (r.done) break;
    stops++;
    if (r.rule && !r.skippedBy)
      faults.push({
        rule: r.rule,
        label: r.label,
        target: r.target ?? r.label,
        message: r.message ?? '',
        hint: r.hint ?? '',
        rect: r.rect ?? null,
        cell,
      });
  }
  await page.evaluate(() => {
    document.getElementById('g-walk-style')?.remove();
    (document.activeElement as HTMLElement | null)?.blur?.();
  });
  return { faults, stops };
}

/**
 * Measure a shown state. Shows it for the first world, then switches world for the rest;
 * statics and screenshots first, then the Tab walks (which can open tooltips).
 */
export async function measure(page: Page, o: MeasureOptions): Promise<CellResult[]> {
  const results: CellResult[] = [];
  const { id } = { id: o.info.storyId };
  const engine = o.engine;
  const base = (world: string, cell: string): CellResult => ({
    id,
    state: o.info.name,
    variant: o.variant,
    data: o.data,
    world,
    cell,
    window: o.windowWidth,
    engine,
    faults: [],
    optOuts: [],
    harness: [],
    stats: { elements: 0, texts: 0, targets: 0, tabStops: 0 },
  });

  const harness = async (): Promise<string[]> => {
    const d = await page.evaluate(() => window.__gallery.diagnostics());
    return [
      ...d.errors,
      ...d.unmocked.map((u) => `a call nobody declared: ${u} (add ctx.api() to the story)`),
      ...d.blocked.map((b) => `a blocked network call: ${b}`),
    ];
  };

  const bySlot = new Map<string, CellResult>();
  const slot = (world: string, cell: string) => {
    const k = `${world}|${cell}`;
    let r = bySlot.get(k);
    if (!r) {
      r = base(world, cell);
      bySlot.set(k, r);
      results.push(r);
    }
    return r;
  };

  const staticPass = async (world: WorldId) => {
    await timed('world', () => page.evaluate((w) => window.__gallery.setWorld(w), world));
    for (const c of o.cells) {
      const key = cellKey(c);
      const r = slot(world, key);
      const res = (await timed('static', () =>
        page.evaluate(rules, {
          op: 'static',
          cellSelector: `[data-cell="${key}"]`,
          cell: key,
          pointer: o.pointer ?? 'fine',
          rules: o.only,
          forced: o.forced,
          textSize: o.textSize,
          data: o.data,
          scope: o.scope,
          dx5: ['base', 'neighbours', 'selftest'].includes(o.variant),
        }),
      )) as { faults: Fault[]; optOuts: OptOut[]; stats: CellResult['stats'] };
      r.faults.push(...res.faults);
      r.optOuts.push(...res.optOuts);
      r.stats = res.stats;
      const wantShot = (o.shots ?? true) && env.shots && o.variant === 'base';
      const cellLoc = page.locator(`[data-cell="${key}"]`);
      const stem = join(
        env.report,
        'shots',
        slug(id),
        slug(o.info.name),
        `${o.variant === 'base' ? '' : `${slug(o.variant)}-`}${o.data}-${world}-${key}${o.windowWidth !== 1400 && c.kind === 'stage' ? `-w${o.windowWidth}` : ''}`,
      );
      if (res.faults.length) {
        await page.evaluate(rules, { op: 'mark', faults: res.faults });
        r.failShot = await timed('shot', () => shoot(page, cellLoc, c.kind === 'stage', `${stem}.fail.jpg`));
        await page.evaluate(rules, { op: 'unmark' });
      }
      // A cell with faults has its boxed picture; the plain one is for the clean ones.
      if (wantShot && !res.faults.length)
        r.shot = await timed('shot', () => shoot(page, cellLoc, c.kind === 'stage', `${stem}.jpg`));
    }
  };

  const walkPass = async (world: WorldId) => {
    await page.evaluate((w) => window.__gallery.setWorld(w), world);
    for (const c of o.cells) {
      const key = cellKey(c);
      const w = await timed('walk', () => walkFocus(page, key, Boolean(o.forced)));
      const r = slot(world, key);
      r.faults.push(...w.faults);
      r.stats.tabStops = Math.max(r.stats.tabStops, w.stops);
    }
    await page.evaluate(rules, { op: 'unmark' });
  };

  for (const world of o.worlds) await staticPass(world);
  if (o.walk) for (const world of o.worlds) await walkPass(world);

  // Harness trouble belongs to the whole pass: put it on the first result.
  const trouble = [...(await harness())];
  if (results[0]) results[0].harness.push(...trouble);
  return results;
}

/** Wait for fonts, animations and layout on a page that is not the gallery (the app's own screens). */
export async function settlePage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const raf = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    await raf();
    await raf();
    const sig = () => {
      const parts: string[] = [];
      let i = 0;
      for (const el of document.querySelectorAll('body *')) {
        if (i++ > 800) break;
        const r = el.getBoundingClientRect();
        parts.push(`${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`);
      }
      return parts.join('|');
    };
    let steady = 0;
    let last = '';
    for (let i = 0; i < 40 && steady < 2; i++) {
      for (const a of document.getAnimations()) {
        const t = a.effect?.getComputedTiming();
        if (t && t.iterations === Number.POSITIVE_INFINITY) a.cancel();
      }
      const running = document.getAnimations().filter((a) => a.playState === 'running').length;
      const s = sig();
      steady = running === 0 && s === last ? steady + 1 : 0;
      last = s;
      await sleep(90);
    }
  });
}

/**
 * A play step that cannot run (the control is outside the window, covered, disabled) is a layout fault:
 * somebody could not press it. It joins the faults, where the baseline can hold it.
 */
function unreachable(results: CellResult[]): void {
  for (const r of results) {
    const keep: string[] = [];
    for (const h of r.harness) {
      const m = /^play step (\{.*\}) did not run: (.*)$/.exec(h);
      if (!m) keep.push(h);
      else
        r.faults.push({
          rule: 'unreachable',
          label: m[1] ?? '',
          target: `play ${m[1]}`,
          message: `a step the story plays could not run, so a person could not do it either: ${m[1]} (${m[2]})`,
          hint: 'The control is outside the window, covered or disabled. Keep every control inside the window (scroll the body, not the page) and above anything else.',
          rect: null,
          cell: r.cell,
        });
    }
    r.harness = keep;
  }
}

export async function attachResults(info: TestInfo, results: CellResult[]): Promise<void> {
  unreachable(results);
  await info.attach('gallery-profile', { body: JSON.stringify(prof), contentType: 'application/json' });
  for (const k of Object.keys(prof)) delete prof[k];
  await info.attach('gallery-cells', { body: JSON.stringify(results), contentType: 'application/json' });
}

export function storiesFor(manifest: StoryInfo[]): StoryInfo[] {
  return manifest.filter((s) => env.only.length === 0 || env.only.includes(s.id));
}
