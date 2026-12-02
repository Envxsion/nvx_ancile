/**
 * ------------------------------------------------------------------
 *  Title    |  One slice of the fused list for each model (RX1 step 2)
 *  Ref      |  context-compiler/slices.ts · table.ts (`sliceRoom`)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  In a run with several models, each gets the part of the
 *           |  one fused ranking that suits it. All share the cached
 *           |  start of the request; each tail is sized to its window,
 *           |  price and job; a very small window still gets the best
 *           |  item; a hosted model never gets a private one.
 *  How      |  `buildSlices` over a fused list made by hand, and over
 *           |  the real compiler turn for the cache claim.
 * ------------------------------------------------------------------
 */

import type { SearchHit } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { buildSlice, buildSlices, guardPrivate, type SliceTarget } from '../../src/context-compiler/slices';
import { chooseMode, roomOf, sectionBudgets, sliceRoom } from '../../src/context-compiler/table';
import { candidate, fusedOf } from '../retrieval/support';

const hit = (n: number, text = 'w'.repeat(1_600)): SearchHit => ({
  kind: 'chunk',
  chunk_id: `chk_${n}`,
  source_id: `src_${n}`,
  source_title: `Source ${n}`,
  text,
  heading_path: [],
  page: n,
  char_start: 0,
  char_end: text.length,
  score: 1 - n / 100,
  rerank_score: null,
  ranks: { vector: n, text: n },
});

const hits = Array.from({ length: 8 }, (_, i) => hit(i + 1));
const hitOf = (id: string) => hits.find((h) => h.chunk_id === id);
const passage = (n: number, over = {}) =>
  candidate('sources', `chk_${n}`, hits[n - 1]?.text ?? '', { score: 1 - n / 100, tokens: 410, ...over });

const lesson = (n: number, over = {}) =>
  candidate('memory', `FAILURES/x.md#k${n}`, `Lesson ${n}: ${'a lesson about pumps '.repeat(6)}`, {
    score: 0.5,
    ...over,
  });

const thread = (n: number, over = {}) =>
  candidate('threads', `m${n}`, `Earlier we said the pump seal job number ${n} was done on Friday.`, {
    provenance: { thread_id: `thr_${n}` },
    ...over,
  });

const target = (over: Partial<SliceTarget> = {}): SliceTarget => ({
  id: 'ollama/big',
  window: 200_000,
  hosted: false,
  role: 'answer',
  inputPerMtok: 0,
  ...over,
});

const base = (fused = fusedOf([lesson(1), passage(1), thread(1), lesson(2), passage(2), thread(2)])) => ({
  fused,
  opening: 'epoch_1',
  hitOf,
  limits: { k: 8, perSource: 4 },
});

const slice = (t: SliceTarget, fused = base().fused) => {
  const { mode, reason } = chooseMode({ taskClass: 'chat.default', handoff: false, window: t.window });
  return buildSlice({ ...base(fused), target: t, mode, modeReason: reason });
};

describe('a slice is sized to its model', () => {
  it('the room follows the mode of its window, its price and its job', () => {
    expect(sliceRoom('balanced', 200_000, 'answer', 0)).toBe(roomOf('balanced', 200_000));
    expect(sliceRoom('balanced', 200_000, 'check', 0)).toBe(Math.floor(roomOf('balanced', 200_000) * 0.6));
    expect(sliceRoom('balanced', 200_000, 'route', 0)).toBe(Math.floor(roomOf('balanced', 200_000) * 0.25));
    // A model over 5 dollars per million input tokens gets four fifths, over 15 three fifths.
    expect(sliceRoom('balanced', 200_000, 'answer', 6)).toBe(Math.floor(roomOf('balanced', 200_000) * 0.8));
    expect(sliceRoom('balanced', 200_000, 'answer', 20)).toBe(Math.floor(roomOf('balanced', 200_000) * 0.6));
  });

  it('a large window takes more of the same list than a small one, and the sections add up to the room', () => {
    const big = slice(target({ window: 200_000 }));
    const small = slice(target({ id: 'ollama/small', window: 16_000 }));
    expect(big.mode).toBe('balanced');
    expect(small.mode).toBe('minimal');
    expect(big.room).toBeGreaterThan(small.room);
    const kept = (s: typeof big) => s.kept.length + (s.evidence?.got.chosen.length ?? 0);
    expect(kept(big)).toBeGreaterThan(kept(small));
    for (const s of [big, small]) {
      const b = sectionBudgets(s.mode, s.room);
      expect(s.budgets).toEqual({ rules: 0, facts: b.facts, recent: b.recent, evidence: b.evidence });
      expect(Object.values(b).reduce((n, x) => n + x, 0)).toBe(s.room);
    }
  });

  it('a costly model and a model that only checks get a smaller tail than the one that answers', () => {
    const fused = fusedOf([...hits.map((_, i) => passage(i + 1)), thread(1), lesson(1)]);
    const answer = slice(target(), fused);
    const costly = slice(target({ inputPerMtok: 20 }), fused);
    const check = slice(target({ role: 'check' }), fused);
    const route = slice(target({ role: 'route' }), fused);
    const spent = (s: typeof answer) =>
      s.kept.reduce((n, f) => n + f.c.tokens, 0) +
      (s.evidence?.got.chosen.reduce((n, c) => n + c.tokens, 0) ?? 0);
    expect(costly.room).toBeLessThan(answer.room);
    expect(spent(costly)).toBeLessThanOrEqual(spent(answer));
    expect(spent(check)).toBeLessThan(spent(answer));
    expect(spent(route)).toBeLessThanOrEqual(spent(check));
  });
});

describe('a very small window still gets the single best item', () => {
  const tiny = target({ id: 'ollama/tiny', window: 2_000 });

  it('the best item of all, when it is a note', () => {
    const fused = fusedOf([lesson(1), passage(1), thread(1)]);
    const s = slice(tiny, fused);
    expect(s.mode).toBe('minimal');
    expect(s.room).toBeLessThan(300);
    expect(s.kept.map((f) => f.c.id)).toContain('memory:FAILURES/x.md#k1');
  });

  it('the best item of all, when it is a passage that does not fit the room', () => {
    const fused = fusedOf([passage(1), lesson(1)]);
    const s = slice(tiny, fused);
    expect(s.evidence?.got.chosen.map((c) => c.id)).toContain('chk_1');
  });

  it('the best item is kept even when something else is far closer to the question', () => {
    // Fused rank 1 is not always the closest by meaning; a small window must still hold it, not drop it as weak.
    const fused = fusedOf([thread(1), lesson(1)]);
    const [first, second] = fused;
    if (!first || !second) throw new Error('fixture');
    first.relevance = 0.05;
    second.relevance = 0.9;
    const s = slice(target({ id: 'ollama/tiny', window: 2_000 }), fused);
    expect(s.kept.map((f) => f.c.id)).toContain('threads:m1');
  });

  it('with no room at all', () => {
    const s = slice(target({ window: 1, role: 'route' }), fusedOf([thread(1), thread(2)]));
    expect(s.room).toBe(0);
    expect(s.kept.map((f) => f.c.id)).toEqual(['threads:m1']);
  });

  it('the best item this model may see: a hosted model’s best skips the private one', () => {
    const fused = fusedOf([thread(1, { private: true }), thread(2)]);
    const s = slice(target({ window: 1, hosted: true }), fused);
    expect(s.kept.map((f) => f.c.id)).toEqual(['threads:m2']);
  });
});

describe('a hosted model never gets a private item, and private and open never mix into its slice', () => {
  const fused = fusedOf([
    lesson(1, { private: true }),
    passage(1, { private: true }),
    thread(1),
    passage(2),
    thread(2, { private: true }),
    lesson(2),
  ]);

  it('leaves every private item out, each with the reason', () => {
    const s = slice(target({ hosted: true }), fused);
    expect(s.heldPrivate).toBe(3);
    expect(s.kept.every((f) => !f.c.private)).toBe(true);
    expect(s.hits.map((h) => h.chunk_id)).toEqual(['chk_2']);
    expect(
      s.lines
        .filter((l) => l.reason === 'private')
        .map((l) => l.id)
        .sort(),
    ).toEqual(['FAILURES/x.md#k1', 'threads:m2']);
  });

  it('a local model may have them, and then holds none back', () => {
    const s = slice(target({ hosted: false }), fused);
    expect(s.heldPrivate).toBe(0);
    expect(s.kept.some((f) => f.c.private)).toBe(true);
    expect(s.hits.map((h) => h.chunk_id).sort()).toEqual(['chk_1', 'chk_2']);
  });

  it('in one run, the hosted model and the local one are cut from the same list and only the local holds the private ones', () => {
    const [local, hosted] = buildSlices({ ...base(fused) }, [
      { target: target({ id: 'ollama/big' }), mode: 'balanced', modeReason: 'default' },
      { target: target({ id: 'anthropic/claude', hosted: true }), mode: 'balanced', modeReason: 'default' },
    ]);
    const ids = (s: NonNullable<typeof local>) => new Set(s.kept.map((f) => f.c.id));
    expect(ids(local as NonNullable<typeof local>).has('threads:m2')).toBe(true);
    expect(ids(hosted as NonNullable<typeof hosted>).has('threads:m2')).toBe(false);
  });

  it('a slice that somehow holds a private item or passage is emptied, not sent', () => {
    // The guard reads what the slice holds, not the filter that made it: hand it a hosted slice that went wrong.
    const fusedAll = fusedOf([thread(1, { private: true }), passage(1, { private: true })]);
    const open = slice(target({ hosted: true }), fusedOf([thread(2), passage(2)]));
    expect(open.kept.length + open.hits.length).toBeGreaterThan(0);
    const leaked = { ...open, kept: [fusedAll[0] as (typeof fusedAll)[number]] };
    expect(guardPrivate(leaked, fusedAll)).toMatchObject({ kept: [], hits: [], lines: [], evidence: null });
    const leakedHit = { ...open, hits: [hits[0] as SearchHit] };
    expect(guardPrivate(leakedHit, fusedAll)).toMatchObject({ kept: [], hits: [], lines: [] });
    // A local model's slice is never emptied for holding them.
    const local = { ...leaked, target: target({ hosted: false }) };
    expect(guardPrivate(local, fusedAll).kept).toHaveLength(1);
  });
});

describe('every slice shares the same cached start', () => {
  const fused = fusedOf([lesson(1), passage(1), thread(1), passage(2), lesson(2)]);
  const targets = [
    { target: target({ id: 'a/big' }), mode: 'balanced' as const, modeReason: 'default' as const },
    {
      target: target({ id: 'b/small', window: 16_000 }),
      mode: 'minimal' as const,
      modeReason: 'small_window' as const,
    },
    {
      target: target({ id: 'c/hosted', hosted: true, inputPerMtok: 10, role: 'check' }),
      mode: 'balanced' as const,
      modeReason: 'default' as const,
    },
  ];

  it('one opening for the run, whatever each tail holds; no slice holds a rule or anything frozen into the start', () => {
    const slices = buildSlices({ ...base(fused), opening: 'epoch_42' }, targets);
    expect(new Set(slices.map((s) => s.opening))).toEqual(new Set(['epoch_42']));
    for (const s of slices) {
      expect(s.budgets.rules).toBe(0);
      expect(s.lines.every((l) => l.section !== 'rules')).toBe(true);
      expect(s.kept.every((f) => f.c.store !== 'sources')).toBe(true);
    }
    expect(new Set(slices.map((s) => s.room)).size).toBe(3);
  });

  it('building slices changes nothing it was given, and gives the same slices in any order', () => {
    const before = JSON.stringify(fused);
    const a = buildSlices({ ...base(fused) }, targets);
    expect(JSON.stringify(fused)).toBe(before);
    const b = buildSlices({ ...base(fused) }, [...targets].reverse()).reverse();
    expect(b.map((s) => s.kept.map((f) => f.c.id))).toEqual(a.map((s) => s.kept.map((f) => f.c.id)));
    expect(b.map((s) => s.hits.map((h) => h.chunk_id))).toEqual(a.map((s) => s.hits.map((h) => h.chunk_id)));
  });
});
