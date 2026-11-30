/**
 * ------------------------------------------------------------------
 *  Title    |  The undo stress test
 *  Ref      |  spec LB5 (the stress test)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A scripted run of random create, modify, delete and
 *           |  rename across text and binary files, with undo to random
 *           |  steps and back. Every tree must match the checkpoint it
 *           |  went back to, and the way back (Redo) must match the end.
 *  How      |  A fixed random seed, so a failure repeats. The default is
 *           |  small enough for CI (300 files, 40 steps, 6 undo points).
 *           |  UNDO_STRESS_BIG=1 runs a large size: about 5,000
 *           |  files, 200 steps, 20 undo points. UNDO_STRESS_OUT=<file>
 *           |  writes the numbers (time per checkpoint, restore time,
 *           |  the store's disk use against the folder's) as JSON.
 *  Note     |  Run the big one on its own:
 *           |  UNDO_STRESS_BIG=1 vitest run test/undo/stress.test.ts
 * ------------------------------------------------------------------
 */
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { type Harness, harness } from './harness';

const BIG = process.env.UNDO_STRESS_BIG === '1';
const FILES = BIG ? 5_000 : 300;
const STEPS = BIG ? 200 : 40;
const POINTS = BIG ? 20 : 6;

let h: Harness;
afterEach(() => h?.cleanup());

/** A small seeded generator (mulberry32), so a failing run can be repeated. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function folderBytes(dir: string): number {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    n += e.isDirectory() ? folderBytes(p) : statSync(p).size;
  }
  return n;
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
};

it(`undoes to random steps and back across ${FILES} files and ${STEPS} steps; every tree matches`, {
  timeout: BIG ? 30 * 60_000 : 5 * 60_000,
}, async () => {
  h = harness();
  const rand = rng(20261118);
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)] as T;
  const text = (n: number) => Array.from({ length: n }, () => `line ${Math.floor(rand() * 1e9)}`).join('\n');
  const bytes = (n: number) => Buffer.from(Array.from({ length: n }, () => Math.floor(rand() * 256)));
  const body = (name: string) =>
    name.endsWith('.bin') ? bytes(64 + Math.floor(rand() * 8_000)) : text(1 + Math.floor(rand() * 40));

  const names: string[] = [];
  const name = () =>
    `d${Math.floor(rand() * 40)}/s${Math.floor(rand() * 8)}/f${Math.floor(rand() * 1e6)}.${rand() < 0.3 ? 'bin' : 'txt'}`;
  for (let i = 0; i < FILES; i++) {
    const n = name();
    if (names.includes(n)) continue;
    names.push(n);
    h.put(n, body(n));
  }
  h.runFor('run_1', 'msg_1');
  const start = await h.tree();

  const trees: string[] = [];
  const times: number[] = [];
  let last = start;
  await h.svc.begin({ runId: 'run_1', folder: h.folder, engine: 'builtin' });
  for (let i = 0; i < STEPS; i++) {
    const ops = 1 + Math.floor(rand() * 3);
    for (let k = 0; k < ops; k++) {
      const r = rand();
      if (r < 0.3 || names.length < 10) {
        const n = name();
        if (!names.includes(n)) {
          names.push(n);
          h.put(n, body(n));
        }
      } else if (r < 0.65) {
        const n = pick(names);
        h.put(n, body(n));
      } else if (r < 0.85) {
        const at = Math.floor(rand() * names.length);
        h.del(names[at] as string);
        names.splice(at, 1);
      } else {
        const at = Math.floor(rand() * names.length);
        const to = name();
        if (!names.includes(to)) {
          h.mv(names[at] as string, to);
          names[at] = to;
        }
      }
    }
    const t0 = performance.now();
    const out = await h.svc.step({ runId: 'run_1', folder: h.folder, call: `c${i}`, tool: 'terminal_run' });
    times.push(performance.now() - t0);
    if (out.commit) last = await h.treeAt(out.commit);
    trees.push(last);
  }
  expect(await h.tree()).toBe(trees.at(-1));

  // Undo to random steps and back.
  const restoreMs: number[] = [];
  const redoMs: number[] = [];
  const end = trees.at(-1) as string;
  const used = new Set<number>();
  while (used.size < POINTS) used.add(Math.floor(rand() * (STEPS - 1)));
  for (const k of used) {
    const t0 = performance.now();
    const back = await h.svc.undoAfterStep('run_1', `c${k}`);
    restoreMs.push(performance.now() - t0);
    if (back.state === 'nothing') {
      // Nothing after step k changed a file: the tree is already the one after k.
      expect(end).toBe(trees[k]);
      continue;
    }
    expect(back.counts.kept).toBe(0);
    expect(back.counts.failed).toBe(0);
    expect(await h.tree()).toBe(trees[k]);
    const t1 = performance.now();
    const fwd = await h.svc.redo(back.undo_id as string);
    redoMs.push(performance.now() - t1);
    expect(fwd.counts.failed).toBe(0);
    expect(await h.tree()).toBe(end);
  }

  // The whole run, and back.
  const whole = await h.svc.undoRun('run_1');
  expect(await h.tree()).toBe(start);
  await h.svc.redo(whole.undo_id as string);
  expect(await h.tree()).toBe(end);

  const usage = await h.svc.usage();
  const folder = folderBytes(h.folder);
  const result = {
    files_at_start: FILES,
    steps: STEPS,
    undo_points: used.size,
    checkpoint_ms: {
      avg: times.reduce((a, b) => a + b, 0) / times.length,
      p50: pct(times, 50),
      p95: pct(times, 95),
      max: Math.max(...times),
    },
    restore_ms: { avg: restoreMs.reduce((a, b) => a + b, 0) / restoreMs.length, max: Math.max(...restoreMs) },
    redo_ms: {
      avg: redoMs.length ? redoMs.reduce((a, b) => a + b, 0) / redoMs.length : 0,
      max: redoMs.length ? Math.max(...redoMs) : 0,
    },
    folder_bytes: folder,
    store_bytes: usage.total_bytes,
    store_vs_folder: usage.total_bytes / folder,
    checkpoints: usage.folders[0]?.size.checkpoints ?? 0,
  };
  console.log(`[undo stress] ${JSON.stringify(result)}`);
  if (process.env.UNDO_STRESS_OUT)
    writeFileSync(process.env.UNDO_STRESS_OUT, JSON.stringify(result, null, 2));
});
