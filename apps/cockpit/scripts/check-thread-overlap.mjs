/**
 * ------------------------------------------------------------------
 *  Title    |  Long thread: nothing draws on another, nothing jumps
 *  Ref      |  UI glitch pass (25 Nov) · thread/LazyRow.tsx · rowHeight.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Prove two things about a long imported thread (mixed
 *           |  message shapes: long markdown lists, tables, tool
 *           |  groups, a compaction divider with its summary, an
 *           |  image, a clamped paste), at three widths, read from the
 *           |  end to the top and back:
 *           |  1. no row's words are drawn on top of another row's;
 *           |  2. reading does not move. Scroll up a step and the row
 *           |     under the reading line has moved by that step and no
 *           |     more. A row that was 180 px (the browser's guess),
 *           |     then the height of its raw text, then its real height
 *           |     moved everything under it by a screen or more as it
 *           |     drew: reading up, 67 steps in 100 before
 *           |     rowHeight.ts and 5 after; over a whole walk up and
 *           |     back, 16 to 18% before and 2% after.
 *  How      |  Start a Cockpit dev server (any port), then:
 *           |    COCKPIT_URL=http://127.0.0.1:8581 node scripts/check-thread-overlap.mjs
 *           |  Core's API is answered in the browser from a generated
 *           |  thread (scripts/lib/mixed-workspace.mjs), so no
 *           |  workspace is read and no model is called. At every
 *           |  stop it takes each line of text that is really drawn
 *           |  (not under a closed <details>, not in a row the browser
 *           |  is skipping, not clipped by a clamp) and fails when two
 *           |  lines of different rows share a rectangle taller than
 *           |  2 px.
 *           |  Env: COCKPIT_URL (default http://127.0.0.1:8581), TURNS
 *           |  (175 turns = about 350 messages), SHOTS=dir for a
 *           |  screenshot of the first overlap, NOCLIP=1 to count
 *           |  clamped text too (it is not drawn, so it is a false
 *           |  alarm: it is how the boxes of closed <details> and
 *           |  clamped pastes looked like overlap to a script).
 *  Note     |  Exits 1 on an overlap, or when over 10% of the steps
 *           |  move the row being read by more than 40 px beyond the
 *           |  scroll. A dev aid and a merge check for
 *           |  thread/LazyRow.tsx, thread/rowHeight.ts and
 *           |  styles/thread.css.
 * ------------------------------------------------------------------
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { serve, workspace } from './lib/mixed-workspace.mjs';

const base = process.env.COCKPIT_URL ?? 'http://127.0.0.1:8581';
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ws = workspace({ turns: Number(process.env.TURNS ?? 175), rail: 20 });

/** Runs in the page: the lines of text really drawn, and the pairs of different rows that share a rectangle. */
function findOverlaps(clipped) {
  const list = document.querySelector('.thread__messages');
  if (!list) return { lines: 0, hits: [] };
  const rows = [...list.children];
  const lines = [];
  const walker = document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue?.trim()) continue;
    const el = n.parentElement;
    if (!el) continue;
    // Not drawn: under a closed <details>, display:none, or a content-visibility row that is skipped.
    if (!el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })) continue;
    const row = rows.find((r) => r.contains(el));
    if (!row) continue;
    // What an ancestor clips (a clamped paste, a scroller) is not drawn.
    let clip = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
    for (let a = el; a && a !== list; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (!clipped || (cs.overflowX === 'visible' && cs.overflowY === 'visible')) continue;
      const b = a.getBoundingClientRect();
      clip = {
        left: cs.overflowX === 'visible' ? clip.left : Math.max(clip.left, b.left),
        right: cs.overflowX === 'visible' ? clip.right : Math.min(clip.right, b.right),
        top: cs.overflowY === 'visible' ? clip.top : Math.max(clip.top, b.top),
        bottom: cs.overflowY === 'visible' ? clip.bottom : Math.min(clip.bottom, b.bottom),
      };
    }
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const raw of range.getClientRects()) {
      const r = {
        left: Math.max(raw.left, clip.left),
        right: Math.min(raw.right, clip.right),
        top: Math.max(raw.top, clip.top),
        bottom: Math.min(raw.bottom, clip.bottom),
      };
      if (r.right - r.left < 2 || r.bottom - r.top < 2) continue;
      lines.push({
        row: rows.indexOf(row),
        id: row.dataset.mid ?? `row${rows.indexOf(row)}`,
        ...r,
        text: n.nodeValue.trim().slice(0, 40),
      });
    }
  }
  lines.sort((a, b) => a.top - b.top);
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i];
      const b = lines[j];
      if (b.top >= a.bottom - 2) break;
      if (a.row === b.row) continue;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 2 && h > 2)
        hits.push({ a: `${a.id} "${a.text}"`, b: `${b.id} "${b.text}"`, w: Math.round(w), h: Math.round(h) });
    }
  }
  return { lines: lines.length, hits };
}

/** Runs in the page: the row under the middle of the thread, and where it is. */
function rowAtReadingLine() {
  const sc = document.querySelector('.thread__scroll');
  const box = sc.getBoundingClientRect();
  const mid = box.top + box.height / 2;
  for (const li of document.querySelectorAll('.thread__messages > li[data-mid]')) {
    const r = li.getBoundingClientRect();
    if (r.top <= mid && r.bottom > mid) return { id: li.dataset.mid, top: r.top };
  }
  return null;
}

const browser = await chromium.launch();
let failed = 0;
for (const [width, height] of [
  [1366, 768],
  [1024, 768],
  [768, 1024],
]) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  await serve(page, ws);
  await page.goto(`${base}/t/${ws.THREAD}`, { waitUntil: 'load' });
  await page.waitForSelector('.thread__messages', { timeout: 60_000 });
  await page.waitForTimeout(1500);

  let stops = 0;
  let linesSeen = 0;
  const seen = new Set();
  const check = async (label) => {
    stops++;
    const r = await page.evaluate(findOverlaps, !process.env.NOCLIP);
    linesSeen += r.lines;
    for (const h of r.hits) {
      const k = `${h.a}|${h.b}`;
      if (seen.has(k)) continue;
      seen.add(k);
      failed++;
      console.log(`OVERLAP ${width}x${height} ${label}: ${h.a} over ${h.b} (${h.w}x${h.h}px)`);
      if (SHOTS && failed === 1) await page.screenshot({ path: join(SHOTS, `overlap-${width}.png`) });
    }
  };

  // Read from the end to the first message, in steps of 400 px, and back to the end.
  const STEP = 400;
  let steps = 0;
  let jumps = 0;
  const walk = async (dir) => {
    for (let i = 0; i < 2000; i++) {
      const before = await page.evaluate(rowAtReadingLine);
      const moved = await page.evaluate(
        ([d, step]) => {
          const el = document.querySelector('.thread__scroll');
          if (!el) return false;
          const was = el.scrollTop;
          el.scrollTop = d < 0 ? Math.max(0, was - step) : was + step;
          return was - el.scrollTop;
        },
        [dir, STEP],
      );
      await page.waitForTimeout(70);
      if (before && moved) {
        const after = await page.evaluate((id) => {
          const li = document.querySelector(`.thread__messages > li[data-mid="${id}"]`);
          return li ? li.getBoundingClientRect().top : null;
        }, before.id);
        // The row should be where the scroll put it. Further off than that, rows above it changed size as they drew.
        if (after !== null) {
          steps++;
          if (Math.abs(after - before.top - moved) > 40) jumps++;
        }
      }
      if (i % 3 === 0) await check(dir < 0 ? `up ${i}` : `down ${i}`);
      if (!moved) break;
    }
  };
  await check('at the end');
  await walk(-1);
  await page.waitForTimeout(400);
  await check('at the top');
  await walk(1);
  await page.waitForTimeout(800);
  await check('back at the end');
  const drawn = await page.evaluate(() => document.querySelectorAll('.thread__messages > li .msg').length);
  const share = steps ? jumps / steps : 0;
  console.log(
    `${width}x${height}: ${stops} stops, ${linesSeen} text lines checked, ${drawn} rows drawn at the end of ${ws.MSGS.length} messages; ${jumps} of ${steps} scroll steps moved the row being read by over 40 px more than the scroll did (${(share * 100).toFixed(0)}%)`,
  );
  if (share > 0.1) {
    failed++;
    console.log(`JUMPS ${width}x${height}: reading moves. Rows are changing height as they draw.`);
  }
  await ctx.close();
}
await browser.close();
if (failed) {
  console.error(`${failed} problem${failed === 1 ? '' : 's'} found.`);
  process.exit(1);
}
console.log('No row draws on another, and reading does not jump.');
