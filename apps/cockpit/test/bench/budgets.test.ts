/**
 * ------------------------------------------------------------------
 *  Title    |  DX6: four small benchmarks with budgets
 *  Ref      |  DX6-SC11 · EF1 (pnpm perf)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Catch a build that got slower at four hot paths: store
 *           |  writes, signal writes, the run-status fold and a tile
 *           |  resize (size class and give-way for a sweep of widths).
 *  How      |  Each bench is timed as a ratio to a fixed calibration
 *           |  loop run on the same machine just before, so a slow or
 *           |  busy machine moves both and the ratio holds. The ratio
 *           |  is compared with the number in budgets.json (the last
 *           |  recorded build), with a wide tolerance. Where timing
 *           |  is not trustworthy (the calibration itself varies a
 *           |  lot between runs, or ANCILE_BENCH=skip) the benches
 *           |  skip quietly. A bench is the fastest of nine runs, and an
 *           |  allocating one is a ratio to an allocating loop. Record a
 *           |  new baseline with ANCILE_BENCH=record (keys sorted, so
 *           |  rebases merge).
 *  Note     |  No wall clock budget anywhere. Lower the number in
 *           |  budgets.json when a bench gets faster for good.
 * ------------------------------------------------------------------
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fold, type LiveTurn } from '../../src/lib/run';
import { type EmitOptions, emit, resetSignals } from '../../src/runtime/signals';
import { DEFAULT_GIVE_WAY, givenWay, SIZE_CLASSES, sizeClassOf } from '../../src/runtime/sizeClass';
import { useUi } from '../../src/state/ui';

const FILE = join(import.meta.dirname, 'budgets.json');
const MODE = process.env.ANCILE_BENCH ?? '';

interface Budgets {
  /** A bench may take this many times its recorded ratio before it fails. */
  tolerance: number;
  scores: Record<string, number>;
}

const read = (): Budgets => JSON.parse(readFileSync(FILE, 'utf8')) as Budgets;

/** Fail only when the score is more than `tolerance` times the recorded one. A missing record never fails. */
function overBudget(score: number, recorded: number | undefined, tolerance: number): boolean {
  if (recorded === undefined || recorded <= 0) return false;
  return score > recorded * tolerance;
}

const now = () => performance.now();
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

function calibrationMs(): number {
  const t0 = now();
  let acc = 0;
  for (let i = 0; i < 400_000; i++) acc += Math.sqrt(i) % 7;
  if (acc < 0) throw new Error('unreachable');
  return now() - t0;
}

/**
 * The second calibration, for a bench that allocates (the fold and the signal bus copy objects): such work runs
 * against the allocator and the garbage collector, which a busy hosted runner slows far more than it slows plain
 * arithmetic. Against the arithmetic loop alone, `status.fold` came out 9 times its recorded ratio on a Windows runner
 * with no change to the code.
 */
function allocCalibrationMs(): number {
  const t0 = now();
  let o = { a: 0, b: 1, c: 2, d: 3 };
  for (let i = 0; i < 200_000; i++) o = { ...o, a: i };
  if (o.a < 0) throw new Error('unreachable');
  return now() - t0;
}

/** The best of several runs: a hosted runner's noise only ever adds time, so the fastest run is the cleanest one. */
function timeMs(fn: () => void, runs = 9): number {
  for (let i = 0; i < 3; i++) fn(); // warm up, so the optimising compiler has seen it
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < runs; i++) {
    const t0 = now();
    fn();
    best = Math.min(best, now() - t0);
  }
  return best;
}

const spread = (xs: number[]) => Math.max(...xs) / Math.max(Math.min(...xs), 0.0001);
// The first run of each loop is the compiler warming up, not the machine.
calibrationMs();
allocCalibrationMs();
const cal = Array.from({ length: 5 }, calibrationMs);
const allocCal = Array.from({ length: 5 }, allocCalibrationMs);
const noisy = spread(cal) > 2.5 || spread(allocCal) > 2.5;
const skip = MODE === 'skip' || noisy;
const calibrations = { cpu: median(cal), alloc: median(allocCal) };
/** Which calibration a bench is a ratio to: the allocating ones to the allocating loop. */
const KIND: Record<string, keyof typeof calibrations> = { 'signal.write': 'alloc', 'status.fold': 'alloc' };

const turn: LiveTurn = {
  runId: 'r',
  threadId: 't',
  messageId: 'm',
  parts: [],
  status: 'running',
  modelId: null,
  modelName: null,
  fallback: null,
  waking: null,
  approvalId: null,
  approvals: {},
  error: null,
  done: false,
  lastSeq: 0,
  startedAt: null,
  calls: {},
  streamedChars: 0,
  reportedTokens: null,
  activity: null,
};

const BENCHES: Record<string, () => void> = {
  'store.write': () => {
    for (let i = 0; i < 2000; i++) useUi.getState().toggleRail();
  },
  'signal.write': () => {
    const from: EmitOptions = { from: { extension: 'bench' } };
    for (let i = 0; i < 5000; i++) emit('ext.bench.tick', { i }, from);
    resetSignals();
  },
  'status.fold': () => {
    let t = turn;
    for (let i = 0; i < 5000; i++)
      t = fold(t, { type: 'run.status', status: i % 2 ? 'running' : 'waiting', seq: i, at: 'x' } as never);
  },
  'tile.resize': () => {
    for (let w = 120; w < 2400; w += 2) {
      sizeClassOf(w);
      givenWay({ giveWay: DEFAULT_GIVE_WAY }, SIZE_CLASSES[w % SIZE_CLASSES.length]?.name ?? 'medium');
    }
  },
};

const scores: Record<string, number> = {};

describe('DX6: benchmarks against the last recorded build', () => {
  const budgets = read();

  it('the comparison fails above tolerance and never on a missing record', () => {
    expect(overBudget(3.1, 1, 3)).toBe(true);
    expect(overBudget(2.9, 1, 3)).toBe(false);
    expect(overBudget(50, undefined, 3)).toBe(false);
  });

  for (const [name, fn] of Object.entries(BENCHES))
    it.skipIf(skip)(`${name} stays within ${budgets.tolerance}x of its recorded ratio`, () => {
      const score = timeMs(fn) / calibrations[KIND[name] ?? 'cpu'];
      scores[name] = Number(score.toPrecision(3));
      if (MODE === 'record') return;
      expect(
        overBudget(score, budgets.scores[name], budgets.tolerance),
        `${name}: ${score.toFixed(2)} against ${budgets.scores[name]} recorded. If this is real, find what slowed it; if it is faster for good, record again with ANCILE_BENCH=record.`,
      ).toBe(false);
    });

  afterAll(() => {
    if (MODE !== 'record' || Object.keys(scores).length === 0) return;
    const sorted = Object.fromEntries(
      Object.entries({ ...budgets.scores, ...scores }).sort(([a], [b]) => a.localeCompare(b)),
    );
    writeFileSync(FILE, `${JSON.stringify({ tolerance: budgets.tolerance, scores: sorted }, null, 2)}\n`);
  });
});
