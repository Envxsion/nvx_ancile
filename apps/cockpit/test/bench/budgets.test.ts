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
 *           |  skip quietly. Record a new baseline with
 *           |  ANCILE_BENCH=record (keys sorted, so rebases merge).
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

function timeMs(fn: () => void, runs = 5): number {
  fn(); // warm up
  const xs: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = now();
    fn();
    xs.push(now() - t0);
  }
  return median(xs);
}

const cal = Array.from({ length: 5 }, calibrationMs);
const noisy = Math.max(...cal) / Math.max(Math.min(...cal), 0.0001) > 2.5;
const skip = MODE === 'skip' || noisy;
const calibration = median(cal);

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
      const score = timeMs(fn) / calibration;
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
