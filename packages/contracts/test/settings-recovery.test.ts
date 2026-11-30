/**
 * ------------------------------------------------------------------
 *  Title    |  Settings recovery tests (contracts)
 *  Ref      |  ST1 §5.5, §5.7, §11 (spec ST1) · ST1c
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The bisect finds a planted bad change in at most six
 *           |  answers, and a suggestion is made only from measured
 *           |  figures, one at a time, never again once dismissed.
 *  How      |  Pure functions, played through with a planted cause.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import {
  answerBisect,
  type BisectState,
  bisectOn,
  pickSuggestion,
  type Suspect,
  startBisect,
} from '../src/settings-recovery';

const suspects = (n: number): Suspect[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `s${i}`,
    kind: i % 3 === 0 ? 'extension' : i % 3 === 1 ? 'css' : 'setting',
    label: `Suspect ${i}`,
  }));

/** The person's answers: broken when the planted cause is switched on, fine otherwise. */
function play(all: Suspect[], culprit: string): BisectState {
  let s = startBisect(all);
  while (!s.found && !s.none) s = answerBisect(s, bisectOn(s).has(culprit) ? 'broken' : 'fine');
  return s;
}

describe('the bisect', () => {
  it('finds a planted cause in at most 6 answers among up to 64 suspects, wherever it is', () => {
    for (const n of [2, 3, 5, 17, 40, 63, 64]) {
      const all = suspects(n);
      for (let i = 0; i < n; i++) {
        const done = play(all, `s${i}`);
        expect(done.found?.id).toBe(`s${i}`);
        expect(done.steps).toBeLessThanOrEqual(6);
      }
    }
  });

  it('needs at most ceil(log2 n) answers, and none for one suspect', () => {
    expect(startBisect(suspects(1)).found?.id).toBe('s0');
    expect(play(suspects(40), 's39').steps).toBeLessThanOrEqual(6);
    expect(play(suspects(8), 's5').steps).toBeLessThanOrEqual(3);
  });

  it('keeps cleared suspects on, so a step looks like the real thing', () => {
    let s = startBisect(suspects(8));
    expect([...bisectOn(s)]).toEqual(['s0', 's1', 's2', 's3']);
    s = answerBisect(s, 'fine');
    expect(s.cleared).toEqual(['s0', 's1', 's2', 's3']);
    expect([...bisectOn(s)]).toEqual(['s0', 's1', 's2', 's3', 's4', 's5']);
  });

  it('says there is nothing to blame when no suspect is left, and with none to start', () => {
    expect(startBisect([]).none).toBe(true);
    let s = startBisect(suspects(2));
    s = answerBisect(s, 'fine');
    // s0 cleared, s1 is the last suspect: found by elimination.
    expect(s.found?.id).toBe('s1');
  });
});

describe('suggestions', () => {
  const base = { effects: 'auto' as const, dismissed: [] as string[] };
  it('makes none without a measured fact', () => {
    expect(pickSuggestion(base)).toBeNull();
    expect(pickSuggestion({ ...base, slowFrames: 3, onBattery: true })).toBeNull();
  });
  it('suggests Performance on battery after enough slow frames, and says why', () => {
    const s = pickSuggestion({ ...base, slowFrames: 14, onBattery: true });
    expect(s?.id).toBe('effects-battery');
    expect(s?.why).toContain('14 frames');
    expect(s?.set).toEqual({ path: 'advanced.performance', value: 'performance' });
  });
  it('never suggests Performance when it is already on', () => {
    expect(pickSuggestion({ ...base, effects: 'performance', slowFrames: 99, onBattery: true })).toBeNull();
  });
  it('is dismissed for good, and only one comes at a time', () => {
    const m = { ...base, slowFrames: 99, onBattery: true, touched: { 'accessibility.motion': 9 } };
    expect(pickSuggestion(m)?.id).toBe('effects-battery');
    expect(pickSuggestion({ ...m, dismissed: ['effects-battery'] })?.id).toBe('effects-slow');
    expect(pickSuggestion({ ...m, dismissed: ['effects-battery', 'effects-slow'] })?.id).toBe(
      'motion-touched',
    );
    expect(
      pickSuggestion({ ...m, dismissed: ['effects-battery', 'effects-slow', 'motion-touched'] }),
    ).toBeNull();
  });
});
