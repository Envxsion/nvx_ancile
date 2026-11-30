/**
 * ------------------------------------------------------------------
 *  Title    |  The context compiler: modes, budgets, ranking (M11)
 *  Ref      |  spec M11
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The pure part of the compiler through its real entry
 *           |  points: the mode a turn gets, the room and shares it is
 *           |  given, authority-first ranking within them, why an item
 *           |  is left out, and the strongest-at-the-ends order.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { type Candidate, compile } from '../../src/context-compiler/compile';
import { strongestAtEnds } from '../../src/context-compiler/reorder';
import {
  chooseMode,
  MODES,
  roomOf,
  SECTIONS,
  SMALL_WINDOW,
  sectionBudgets,
  stableMode,
} from '../../src/context-compiler/table';

const cand = (id: string, over: Partial<Candidate> = {}): Candidate => ({
  id,
  section: 'facts',
  part: 'memory',
  source: 'PROJECTS/pumps.md',
  score: 0.5,
  state: 'confirmed',
  tokens: 10,
  tier: 2,
  ...over,
});

describe('the one table', () => {
  it('shares each mode out whole', () => {
    for (const [mode, row] of Object.entries(MODES)) {
      const sum = SECTIONS.reduce((n, s) => n + row.shares[s], 0);
      expect(Math.abs(sum - 1), mode).toBeLessThan(1e-9);
    }
  });

  it('splits any room exactly, by largest remainder', () => {
    for (const mode of Object.keys(MODES) as (keyof typeof MODES)[])
      for (let room = 0; room <= 600; room += 7) {
        const b = sectionBudgets(mode, room);
        expect(
          SECTIONS.reduce((n, s) => n + b[s], 0),
          `${mode} ${room}`,
        ).toBe(room);
        for (const s of SECTIONS) expect(b[s]).toBeGreaterThanOrEqual(0);
      }
  });

  it('takes a share of the window, and never more than the cap', () => {
    expect(roomOf('balanced', 32_000)).toBe(Math.floor(32_000 * MODES.balanced.windowShare));
    expect(roomOf('balanced', 2_000_000)).toBe(MODES.balanced.roomCap);
    expect(roomOf('deep', 2_000_000)).toBe(MODES.deep.roomCap);
    expect(roomOf('balanced', 0)).toBe(0);
  });
});

describe('which mode', () => {
  it('is balanced unless the turn says otherwise', () => {
    expect(chooseMode({ taskClass: 'chat.default', handoff: false, window: 200_000 })).toEqual({
      mode: 'balanced',
      reason: 'default',
    });
  });

  it('is deep for the deep chat job', () => {
    expect(chooseMode({ taskClass: 'chat.deep', handoff: false, window: 200_000 }).mode).toBe('deep');
    expect(chooseMode({ taskClass: 'chat.deep.long', handoff: false, window: 200_000 }).mode).toBe('deep');
  });

  it('is handoff for a handover', () => {
    expect(chooseMode({ taskClass: 'chat.default', handoff: true, window: 200_000 })).toEqual({
      mode: 'handoff',
      reason: 'handoff',
    });
  });

  it('is minimal when the window is small, whatever else is asked', () => {
    const small = SMALL_WINDOW - 1;
    expect(chooseMode({ taskClass: 'chat.deep', handoff: true, window: small })).toEqual({
      mode: 'minimal',
      reason: 'small_window',
    });
    expect(chooseMode({ taskClass: 'chat.default', handoff: false, window: SMALL_WINDOW }).mode).toBe(
      'balanced',
    );
  });

  it('keeps the frozen start of a request the same whatever the job', () => {
    expect(stableMode(200_000)).toBe('balanced');
    expect(stableMode(SMALL_WINDOW - 1)).toBe('minimal');
  });
});

describe('compile', () => {
  const budgets = { rules: 100, facts: 100, recent: 100, evidence: 100 };

  it('ranks by authority first, then by score: a lower score in a higher tier comes first', () => {
    const r = compile(
      [
        cand('high-score-suggested', { tier: 1, score: 0.99, tokens: 60 }),
        cand('low-score-written', { tier: 3, score: 0.1, tokens: 60 }),
      ],
      { rules: 0, facts: 60, recent: 0, evidence: 0 },
    );
    const kept = r.items.filter((i) => i.included).map((i) => i.id);
    expect(kept).toEqual(['low-score-written']);
    expect(r.items.find((i) => i.id === 'high-score-suggested')).toMatchObject({
      included: false,
      reason: 'budget',
    });
  });

  it('keeps sections apart: evidence cannot spend the rules room', () => {
    const r = compile(
      [
        cand('rule', { section: 'rules', tokens: 90 }),
        cand('p1', { section: 'evidence', part: 'evidence', tokens: 90 }),
        cand('p2', { section: 'evidence', part: 'evidence', tokens: 90 }),
      ],
      { rules: 100, facts: 0, recent: 0, evidence: 100 },
    );
    expect(r.items.filter((i) => i.included).map((i) => i.id)).toEqual(['rule', 'p1']);
    expect(r.items.find((i) => i.id === 'p2')?.reason).toBe('budget');
    expect(r.spent.evidence).toBe(90);
    expect(r.spent.rules).toBe(90);
  });

  it('lets room a section left unused go to the next, in the order of authority', () => {
    const r = compile(
      [
        cand('rule', { section: 'rules', tokens: 10 }),
        cand('f1', { tokens: 80, tier: 3 }),
        cand('f2', { tokens: 80, tier: 2 }),
      ],
      { rules: 100, facts: 100, recent: 0, evidence: 0 },
    );
    // f2 does not fit facts (100), but rules left 90 unused, and the whole room is 200.
    expect(r.items.filter((i) => i.included).map((i) => i.id)).toEqual(['rule', 'f1', 'f2']);
  });

  it('never lets a lower-ranked item jump ahead of one that did not fit, in one file', () => {
    const r = compile(
      [
        cand('big', { tokens: 70, tier: 3, group: { id: 'a.md', tokens: 5 } }),
        cand('small', { tokens: 5, tier: 2, group: { id: 'a.md', tokens: 5 } }),
        cand('other', { tokens: 5, tier: 1, group: { id: 'b.md', tokens: 5 } }),
      ],
      { rules: 0, facts: 50, recent: 0, evidence: 0 },
    );
    const by = new Map(r.items.map((i) => [i.id, i]));
    expect(by.get('big')).toMatchObject({ included: false, reason: 'budget' });
    expect(by.get('small')).toMatchObject({ included: false, reason: 'budget' });
    // Another file is its own line and may still go in.
    expect(by.get('other')?.included).toBe(true);
  });

  it("charges a file's heading once, when its first entry goes in", () => {
    const r = compile(
      [
        cand('a', { tokens: 10, tier: 3, group: { id: 'f.md', tokens: 8 } }),
        cand('b', { tokens: 10, tier: 2, group: { id: 'f.md', tokens: 8 } }),
      ],
      { rules: 0, facts: 28, recent: 0, evidence: 0 },
    );
    expect(r.spent.facts).toBe(28);
    expect(r.items.every((i) => i.included)).toBe(true);
  });

  it('says the same words once, and leaves the weaker copy out as a duplicate', () => {
    const r = compile(
      [
        cand('one', { tier: 3, dupKey: 'use british spelling' }),
        cand('two', { tier: 2, dupKey: 'use british spelling' }),
      ],
      budgets,
    );
    expect(r.items.find((i) => i.id === 'one')?.included).toBe(true);
    expect(r.items.find((i) => i.id === 'two')).toMatchObject({ included: false, reason: 'duplicate' });
  });

  it('reports what was held back before ranking, with its own reason', () => {
    const r = compile(
      [cand('old', { hold: 'state', state: 'suggested' }), cand('ok'), cand('far', { hold: 'low_score' })],
      budgets,
    );
    expect(r.items.find((i) => i.id === 'old')).toMatchObject({ included: false, reason: 'state' });
    expect(r.items.find((i) => i.id === 'far')).toMatchObject({ included: false, reason: 'low_score' });
    expect(r.items.find((i) => i.id === 'ok')?.included).toBe(true);
  });

  it('always keeps the one item marked must, even over its room', () => {
    const r = compile(
      [
        cand('best', { section: 'evidence', part: 'evidence', tokens: 500, must: true }),
        cand('next', { section: 'evidence', part: 'evidence', tokens: 20, tier: 0 }),
      ],
      { rules: 0, facts: 0, recent: 0, evidence: 100 },
    );
    expect(r.items.find((i) => i.id === 'best')?.included).toBe(true);
    expect(r.items.find((i) => i.id === 'next')).toMatchObject({ included: false, reason: 'budget' });
  });

  it('is the same every time for the same input (the cached start of a request depends on it)', () => {
    const input = Array.from({ length: 30 }, (_, i) =>
      cand(`e${i}`, { tokens: 5 + (i % 7), score: (i % 5) / 5, tier: i % 3 }),
    );
    const a = compile(input, { ...budgets, facts: 90 });
    const b = compile([...input].reverse(), { ...budgets, facts: 90 });
    expect(a.items.map((i) => `${i.id}:${i.included}`)).toEqual(b.items.map((i) => `${i.id}:${i.included}`));
  });
});

describe('strongest at the ends', () => {
  it('puts the best first and the second best last', () => {
    expect(strongestAtEnds(['a', 'b', 'c', 'd', 'e'])).toEqual(['a', 'c', 'e', 'd', 'b']);
    expect(strongestAtEnds(['a', 'b', 'c', 'd'])).toEqual(['a', 'c', 'd', 'b']);
    expect(strongestAtEnds(['a', 'b'])).toEqual(['a', 'b']);
    expect(strongestAtEnds(['a'])).toEqual(['a']);
    expect(strongestAtEnds([])).toEqual([]);
  });

  it('keeps every item once', () => {
    const xs = Array.from({ length: 11 }, (_, i) => i);
    expect([...strongestAtEnds(xs)].sort((x, y) => x - y)).toEqual(xs);
  });
});
