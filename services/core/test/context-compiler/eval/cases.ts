/**
 * ------------------------------------------------------------------
 *  Title    |  Context compiler eval: the cases
 *  Ref      |  M11 · spec M11
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Twenty-eight small fixtures, each a turn that could carry
 *           |  more than it has room for and a statement about what
 *           |  must still be in, what must be out and why. Together
 *           |  they say that every mode keeps the notes and passages
 *           |  that matter within its own budget.
 *  How      |  Data first: a case names its window, job, notes and
 *           |  passages, the mode it expects, and the ids that must
 *           |  be kept. eval.test.ts runs each through the compiler
 *           |  and checks the same things for all of them (the
 *           |  budget, the receipt against the packers) before the
 *           |  case's own `check`. To tune a weight, change a line in
 *           |  src/context-compiler/table.ts and read which cases
 *           |  break; add a case when a turn goes wrong in life.
 * ------------------------------------------------------------------
 */

import { expect } from 'vitest';
import { MODES, roomOf, sectionBudgets } from '../../../src/context-compiler/table';
import type { EvalCase, NoteSpec } from './run';

const BIG = 200_000;
const MEDIUM = 32_000;
const SMALL = 8_000;

/** `n` notes in one file, ranked by confidence from high to low unless a spec says otherwise. */
const many = (
  path: string,
  n: number,
  tokens: number,
  over: Partial<NoteSpec> = {},
  prefix = 'n',
): NoteSpec[] =>
  Array.from({ length: n }, (_, i) => ({
    path,
    key: `${prefix}${String(i).padStart(3, '0')}`,
    tokens,
    confidence: 0.9 - i * 0.001,
    ...over,
  }));

const id = (path: string, key: string) => `${path}#${key}`;
const passages = (n: number, tokens = 400, best = 1, step = 0.04) =>
  Array.from({ length: n }, (_, i) => ({ n: i + 1, score: Math.max(0.001, best - i * step), tokens }));

export const CASES: EvalCase[] = [
  // ---- balanced: the everyday turn ---------------------------------------------------------------------
  {
    id: 'B01',
    proves: 'house rules survive a flood of facts',
    window: BIG,
    mode: 'balanced',
    notes: [...many('AGENTS.md', 6, 40, {}, 'rule'), ...many('PROJECTS/p.md', 300, 30)],
    must: Array.from({ length: 6 }, (_, i) => id('AGENTS.md', `rule00${i}`)),
    check: (o) => {
      const facts = [...o.items.values()].filter((i) => i.section === 'facts');
      expect(facts.filter((i) => !i.included).length).toBeGreaterThan(150);
    },
  },
  {
    id: 'B02',
    proves: 'your own notes beat suggestions, however confident the suggestion is',
    window: BIG,
    mode: 'balanced',
    notes: [
      ...many('PROJECTS/p.md', 140, 30, { note: 'unconfirmed', confidence: 0.99 }, 'sug'),
      ...many('PROJECTS/p.md', 5, 30, { byYou: true, confidence: 0.1 }, 'mine'),
    ],
    must: Array.from({ length: 5 }, (_, i) => id('PROJECTS/p.md', `mine00${i}`)),
    check: (o) => {
      const left = [...o.items.values()].filter((i) => i.state === 'suggested' && !i.included);
      expect(left.length).toBeGreaterThan(0);
    },
  },
  {
    id: 'B03',
    proves: 'disputed notes are the first to go when room runs out',
    window: BIG,
    mode: 'balanced',
    notes: [
      ...many('PROJECTS/p.md', 130, 30, {}, 'ok'),
      ...many(
        'PROJECTS/p.md',
        40,
        30,
        { note: 'disputed: contradicted by another note', confidence: 0.99 },
        'dis',
      ),
    ],
    must: [id('PROJECTS/p.md', 'ok000'), id('PROJECTS/p.md', 'ok001')],
    out: { [id('PROJECTS/p.md', 'dis000')]: 'budget', [id('PROJECTS/p.md', 'dis039')]: 'budget' },
  },
  {
    id: 'B04',
    proves: 'the same words are said once, and the weaker copy is named as a duplicate',
    window: BIG,
    mode: 'balanced',
    notes: [
      { path: 'USER.md', key: 'a', tokens: 10, text: 'Always quote flow in litres a minute.' },
      { path: 'PROJECTS/p.md', key: 'b', tokens: 10, text: 'Always quote flow in litres a minute.' },
    ],
    must: [id('USER.md', 'a')],
    out: { [id('PROJECTS/p.md', 'b')]: 'duplicate' },
  },
  {
    id: 'B05',
    proves: 'this thread’s own notes survive a flood of facts, because recent work has its own room',
    window: BIG,
    mode: 'balanced',
    notes: [...many('PROJECTS/p.md', 300, 30), ...many('THREADS/t.md', 6, 30, {}, 'thr')],
    must: Array.from({ length: 6 }, (_, i) => id('THREADS/t.md', `thr00${i}`)),
  },
  {
    id: 'B06',
    proves: 'one note too big for its room is left out, and does not hold up another file',
    window: BIG,
    mode: 'balanced',
    notes: [
      { path: 'PROJECTS/p.md', key: 'big', tokens: 5_000, byYou: true },
      ...many('PROJECTS/p.md', 3, 30, {}, 'after'),
      ...many('USER.md', 3, 30, {}, 'pref'),
    ],
    must: [id('USER.md', 'pref000'), id('USER.md', 'pref002')],
    out: { [id('PROJECTS/p.md', 'big')]: 'budget', [id('PROJECTS/p.md', 'after000')]: 'budget' },
  },
  {
    id: 'B07',
    proves: 'passages stay in their own room: the best goes in, the evidence share is not overspent',
    window: MEDIUM,
    mode: 'balanced',
    passages: passages(8, 470),
    must: ['chk_1'],
    check: (o) => {
      const room = sectionBudgets('balanced', roomOf('balanced', MEDIUM)).evidence;
      const spent = [...o.items.values()].filter((i) => i.section === 'evidence' && i.included);
      expect(spent.reduce((n, i) => n + i.tokens, 0)).toBeLessThanOrEqual(room);
      expect(spent.length).toBeLessThan(8);
      for (const i of o.items.values()) if (!i.included) expect(i.reason).toBe('budget');
    },
  },
  {
    id: 'B08',
    proves: 'passages far weaker than the best are left out as a low score, though there is room',
    window: BIG,
    mode: 'balanced',
    passages: [
      { n: 1, score: 1 },
      { n: 2, score: 0.8 },
      { n: 3, score: 0.09 },
      { n: 4, score: 0.02 },
    ],
    must: ['chk_1', 'chk_2'],
    out: { chk_3: 'low_score', chk_4: 'low_score' },
  },
  {
    id: 'B09',
    proves: 'the strongest passage is read first and the next strongest last',
    window: BIG,
    mode: 'balanced',
    passages: passages(7, 300),
    must: ['chk_1', 'chk_2'],
    check: (o) => {
      expect(o.grounded[0]).toBe('chk_1');
      expect(o.grounded.at(-1)).toBe('chk_2');
      expect(o.grounded).toHaveLength(7);
    },
  },
  {
    id: 'B10',
    proves: 'passages from a linked notebook are named as such, and kept like the others',
    window: BIG,
    mode: 'balanced',
    passages: [
      { n: 1, score: 1 },
      { n: 2, score: 0.7, linked: true },
    ],
    must: ['chk_1', 'chk_2'],
    check: (o) => expect(o.items.get('chk_2')?.state).toBe('linked'),
  },
  {
    id: 'B11',
    proves: 'retrieved lessons stay inside their share of the facts room',
    window: BIG,
    mode: 'balanced',
    notes: many('FAILURES/f.md', 40, 30, { relevance: 0.9 }, 'les').map((n, i) => ({
      ...n,
      relevance: 0.9 - i * 0.01,
    })),
    must: [id('FAILURES/f.md', 'les000')],
    check: (o) => {
      const share = Math.floor(sectionBudgets('balanced', roomOf('balanced', BIG)).facts * 0.3);
      const used = [...o.items.values()].filter((i) => i.included).reduce((n, i) => n + i.tokens, 0);
      expect(used).toBeLessThanOrEqual(share);
      expect(o.parts.ranked?.budgets.facts).toBe(share);
    },
  },
  {
    id: 'B12',
    proves: 'a model’s quirks are facts, ranked with the rest',
    window: BIG,
    mode: 'balanced',
    notes: many('MODELS/m.md', 2, 20, {}, 'quirk'),
    must: [id('MODELS/m.md', 'quirk000')],
    check: (o) => expect(o.items.get(id('MODELS/m.md', 'quirk000'))?.section).toBe('facts'),
  },
  {
    id: 'B13',
    proves: 'with nothing to pack, the receipt is empty and nothing breaks',
    window: BIG,
    mode: 'balanced',
    must: [],
    check: (o) => expect(o.items.size).toBe(0),
  },

  {
    id: 'B14',
    proves: 'notes that are out of date, taken back or replaced are named as left out for their state',
    window: BIG,
    mode: 'balanced',
    notes: many('PROJECTS/p.md', 3, 30),
    skipped: [
      { path: 'PROJECTS/p.md', key: 'old1', state: 'stale' },
      { path: 'PROJECTS/p.md', key: 'old2', state: 'refuted' },
      { path: 'PROJECTS/p.md', key: 'old3', state: 'superseded' },
    ],
    must: [id('PROJECTS/p.md', 'n000')],
    out: {
      [id('PROJECTS/p.md', 'old1')]: 'state',
      [id('PROJECTS/p.md', 'old2')]: 'state',
      [id('PROJECTS/p.md', 'old3')]: 'state',
    },
    check: (o) => expect(o.items.get(id('PROJECTS/p.md', 'old2'))?.state).toBe('refuted'),
  },

  {
    id: 'B15',
    proves:
      'a memory budget set lower in memory.yaml lowers the memory rooms by the same share, and rules still win',
    window: BIG,
    mode: 'balanced',
    configBudget: { share_of_context: 0.08, max_tokens: 1_000 },
    notes: [...many('AGENTS.md', 4, 40, {}, 'rule'), ...many('PROJECTS/p.md', 100, 30)],
    must: Array.from({ length: 4 }, (_, i) => id('AGENTS.md', `rule00${i}`)),
    check: (o) => {
      const usual = sectionBudgets('balanced', roomOf('balanced', BIG));
      // 1,000 of the usual 4,000: a quarter of every memory section's room.
      expect(o.parts.memory?.budgets.rules).toBe(Math.floor(usual.rules * 0.25));
      // What room the rules and recent work leave unused goes to facts, but the three together stay in a quarter.
      const kept = [...o.items.values()].filter((i) => i.included);
      const whole = o.parts.memory?.budgets ?? {};
      expect(Object.values(whole).reduce((n, b) => n + b, 0)).toBeLessThanOrEqual(
        (usual.rules + usual.facts + usual.recent) * 0.25,
      );
      expect(kept.reduce((n, i) => n + i.tokens, 0)).toBeLessThanOrEqual(
        Object.values(whole).reduce((n, b) => n + b, 0),
      );
    },
  },

  // ---- minimal: a small window -------------------------------------------------------------------------
  {
    id: 'N01',
    proves: 'a small window keeps your rules first and fills what is left with the notes you wrote',
    window: SMALL,
    mode: 'minimal',
    notes: [
      ...many('AGENTS.md', 10, 30, {}, 'rule'),
      ...many('PROJECTS/p.md', 10, 30, { byYou: true }, 'mine'),
    ],
    must: [id('AGENTS.md', 'rule000'), id('AGENTS.md', 'rule001')],
    check: (o) => {
      const rules = [...o.items.values()].filter((i) => i.section === 'rules' && i.included);
      expect(rules.length).toBeGreaterThanOrEqual(8);
    },
  },
  {
    id: 'N02',
    proves: 'a small window still gives the best passage, though it is bigger than the evidence room',
    window: SMALL,
    mode: 'minimal',
    passages: passages(5, 460),
    must: ['chk_1'],
    check: (o) => {
      expect(o.grounded).toEqual(['chk_1']);
      expect(o.items.get('chk_2')?.reason).toBe('budget');
    },
  },
  {
    id: 'N03',
    proves: 'the minimal mode asks for three passages at most',
    window: SMALL,
    mode: 'minimal',
    passages: passages(6, 60, 1, 0.01),
    must: ['chk_1'],
    check: (o) => expect(o.grounded.length).toBeLessThanOrEqual(MODES.minimal.k as number),
  },
  {
    id: 'N04',
    proves: 'a small window never drops what you wrote in your preferences',
    window: SMALL,
    mode: 'minimal',
    notes: many('USER.md', 5, 20, { byYou: true }, 'pref'),
    must: Array.from({ length: 5 }, (_, i) => id('USER.md', `pref00${i}`)),
  },
  {
    id: 'N05',
    proves:
      'the very smallest window makes no room for facts but does not fail, and the best passage still goes in',
    window: 1_000,
    mode: 'minimal',
    notes: many('PROJECTS/p.md', 5, 30),
    passages: passages(3, 300),
    must: ['chk_1'],
    check: (o) => expect(o.packed.length).toBeLessThanOrEqual(5),
  },

  // ---- deep: a harder question --------------------------------------------------------------------------
  {
    id: 'D01',
    proves: 'a deep question is given sixteen passages where the everyday turn gets eight',
    window: BIG,
    taskClass: 'chat.deep',
    mode: 'deep',
    passages: passages(16, 460, 1, 0.01),
    must: Array.from({ length: 16 }, (_, i) => `chk_${i + 1}`),
  },
  {
    id: 'D02',
    proves: 'a deep question reads a passage the everyday turn would call too weak (the floor is lower)',
    window: BIG,
    taskClass: 'chat.deep',
    mode: 'deep',
    passages: [
      { n: 1, score: 1 },
      { n: 2, score: 0.09 },
      { n: 3, score: 0.02 },
    ],
    must: ['chk_1', 'chk_2'],
    out: { chk_3: 'low_score' },
  },
  {
    id: 'D03',
    proves:
      'the frozen start of the request stays the everyday one on a deep turn, so the cached start does not move',
    window: BIG,
    taskClass: 'chat.deep',
    mode: 'deep',
    notes: many('PROJECTS/p.md', 5, 30),
    must: [id('PROJECTS/p.md', 'n000')],
    check: (o) => {
      expect(o.parts.memory?.mode).toBe('balanced');
      expect(o.parts.memory?.room).toBe(roomOf('balanced', BIG));
    },
  },

  // ---- handoff: carrying on from another model ----------------------------------------------------------
  {
    id: 'H01',
    proves: 'recent work gets the biggest share in a handover: two hundred thread notes all go in',
    window: BIG,
    handoff: true,
    mode: 'handoff',
    notes: many('THREADS/t.md', 200, 30, {}, 'thr'),
    must: [id('THREADS/t.md', 'thr000'), id('THREADS/t.md', 'thr199')],
    check: (o) => {
      const recent = sectionBudgets('handoff', roomOf('handoff', BIG)).recent;
      expect(o.parts.memory?.budgets.recent).toBe(recent);
      expect(recent).toBeGreaterThan(sectionBudgets('balanced', roomOf('balanced', BIG)).recent * 5);
    },
  },
  {
    id: 'H02',
    proves: 'a handover reads six passages at most',
    window: BIG,
    handoff: true,
    mode: 'handoff',
    passages: passages(10, 300, 1, 0.01),
    must: ['chk_1'],
    check: (o) => expect(o.grounded.length).toBeLessThanOrEqual(MODES.handoff.k as number),
  },
  {
    id: 'H03',
    proves: 'the frozen start follows a handover (the new model starts a new epoch anyway)',
    window: BIG,
    handoff: true,
    mode: 'handoff',
    notes: many('TASKS/k.md', 3, 30, {}, 'task'),
    must: [id('TASKS/k.md', 'task000')],
    check: (o) => expect(o.parts.memory?.mode).toBe('handoff'),
  },

  // ---- the window decides ------------------------------------------------------------------------------
  {
    id: 'W01',
    proves: 'a window exactly at the threshold is still the everyday mode',
    window: 24_000,
    mode: 'balanced',
    notes: many('AGENTS.md', 2, 30, {}, 'rule'),
    must: [id('AGENTS.md', 'rule000')],
  },
  {
    id: 'W02',
    proves: 'a window under the threshold is minimal, even for a deep job and a handover',
    window: 23_999,
    taskClass: 'chat.deep',
    handoff: true,
    mode: 'minimal',
    notes: many('AGENTS.md', 2, 30, {}, 'rule'),
    must: [id('AGENTS.md', 'rule000')],
  },
];
