/**
 * ------------------------------------------------------------------
 *  Title    |  One ranking across every store, duplicates removed (RX1)
 *  Ref      |  retrieval/fuse.ts · context-compiler/compile.ts
 *           |  (`authorityOrder`)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Items from different stores are ranked together; two
 *           |  that say the same are one, and the one of higher
 *           |  authority stays, by meaning when a local model is ready
 *           |  and by words when it is not.
 *  How      |  The local model is the deterministic hash embedder
 *           |  (test/retrieval/support.ts); time is a ManualClock.
 * ------------------------------------------------------------------
 */

import { ManualClock } from '@nvx/resilience';
import { describe, expect, it } from 'vitest';
import { fuse } from '../../src/retrieval/fuse';
import { candidate, HASH_MODEL, hashEmbedder } from './support';

const PRIME =
  'Before first use the ZX-4410 pump must be primed: open valve V2, fill the housing, then close V2.';
const PRIME_REWORDED =
  'The ZX-4410 pump must be primed before first use: open valve V2, fill the housing, then close valve V2.';

describe('the same thing said twice is one item, and the higher authority stays', () => {
  it('the same words: your own note over a passage, with no model at all', async () => {
    const note = candidate('memory', 'FAILURES/pumps.md#prime', PRIME, {
      provenance: { by_you: true, state: 'confirmed' },
    });
    const passage = candidate('sources', 'chk_1', `${PRIME.toUpperCase()}  `, { score: 0.9 });
    const f = await fuse({ query: 'prime the pump', candidates: [passage, note], embed: null });
    expect(f.items.map((i) => i.c.id)).toEqual([note.id]);
    expect(f.merged).toEqual([{ dropped: passage, kept: note.id, how: 'same_words' }]);
    expect(f.dedupe).toBe('words');
    expect(f.embedder).toBeNull();
  });

  it('by meaning: a reworded passage is the note it repeats; the note (facts) outranks the passage (evidence)', async () => {
    const note = candidate('memory', 'FAILURES/pumps.md#prime', PRIME, {
      provenance: { state: 'confirmed' },
    });
    const passage = candidate('sources', 'chk_1', PRIME_REWORDED, { score: 0.9 });
    const f = await fuse({
      query: 'prime the pump',
      candidates: [passage, note],
      embed: hashEmbedder,
      cosineAt: 0.8,
    });
    expect(f.items.map((i) => i.c.id)).toEqual([note.id]);
    expect(f.merged).toMatchObject([{ dropped: { id: passage.id }, kept: note.id, how: 'meaning' }]);
    expect(f.dedupe).toBe('meaning');
    expect(f.embedder).toBe(HASH_MODEL);
  });

  it('within a section, confirmed outranks suggested, whichever came first', async () => {
    const suggested = candidate('memory', 'a#1', PRIME, { provenance: { state: 'suggested' } });
    const confirmed = candidate('memory', 'b#1', PRIME_REWORDED, { provenance: { state: 'confirmed' } });
    for (const order of [
      [suggested, confirmed],
      [confirmed, suggested],
    ]) {
      const f = await fuse({ query: 'prime', candidates: order, embed: hashEmbedder, cosineAt: 0.8 });
      expect(f.items.map((i) => i.c.id)).toEqual([confirmed.id]);
      expect(f.merged.map((m) => m.dropped.id)).toEqual([suggested.id]);
    }
  });

  it('the group takes the better position of the two, and the item of higher authority is its face', async () => {
    const q = 'prime the pump before first use';
    const passage = candidate('sources', 'chk_1', PRIME_REWORDED, { score: 0.9 });
    const other = candidate('sources', 'chk_2', 'Replace the shaft seal every two thousand operating hours.');
    const note = candidate('memory', 'a#1', PRIME, { provenance: { by_you: true } });
    const f = await fuse({
      query: q,
      candidates: [passage, other, note],
      embed: hashEmbedder,
      cosineAt: 0.8,
    });
    expect(f.items.map((i) => i.c.id)).toEqual([note.id, other.id]);
    expect(f.items.map((i) => i.rank)).toEqual([1, 2]);
  });

  it('a chain of the same thing said three times points every dropped one at the item that stands for them all', async () => {
    const a = candidate('memory', 'a#1', PRIME, { provenance: { state: 'suggested' } });
    const b = candidate('memory', 'b#1', PRIME.toUpperCase(), { provenance: { state: 'confirmed' } });
    const c = candidate('memory', 'c#1', `${PRIME}.`, { provenance: { by_you: true } });
    const f = await fuse({ query: 'prime', candidates: [a, b, c], embed: null });
    expect(f.items.map((i) => i.c.id)).toEqual([c.id]);
    expect(f.merged.map((m) => [m.dropped.id, m.kept])).toEqual([
      [a.id, c.id],
      [b.id, c.id],
    ]);
  });

  it('things that are only about the same subject are not merged', async () => {
    const a = candidate(
      'sources',
      'chk_1',
      'Error code E-17 means the impeller is blocked; switch off and clear it.',
    );
    const b = candidate(
      'sources',
      'chk_2',
      'Replace the shaft seal every 2,000 operating hours and torque the bolts.',
    );
    const c = candidate(
      'threads',
      'm1',
      'We decided to run the pump at sixty percent speed in the first week.',
    );
    const f = await fuse({ query: 'pump', candidates: [a, b, c], embed: hashEmbedder });
    expect(f.items).toHaveLength(3);
    expect(f.merged).toEqual([]);
  });
});

describe('without a local model, words stand in and the result says so', () => {
  it('a reworded copy is merged by words when the words are nearly the same', async () => {
    const a = candidate('memory', 'a#1', PRIME);
    const b = candidate('threads', 'm1', PRIME.replace('then close V2', 'then close V2 again'));
    const f = await fuse({ query: 'prime', candidates: [a, b], embed: null, wordsAt: 0.85 });
    expect(f.dedupe).toBe('words');
    expect(f.items).toHaveLength(1);
    expect(f.merged[0]?.how).toBe('words');
  });

  it('a model that throws', async () => {
    const f = await fuse({
      query: 'pump',
      candidates: [candidate('memory', 'a#1', 'the pump needs priming')],
      embed: async () => {
        throw new Error('no local model is ready');
      },
    });
    expect(f).toMatchObject({ dedupe: 'words', embedder: null });
    expect(f.items).toHaveLength(1);
  });

  it('a model that answers with the wrong number of vectors', async () => {
    const f = await fuse({
      query: 'pump',
      candidates: [candidate('memory', 'a#1', 'the pump needs priming')],
      embed: async () => ({ model: 'bad', vectors: [] }),
    });
    expect(f.dedupe).toBe('words');
  });

  it('a model that is too slow: after its deadline the fusion goes on by words', async () => {
    const clock = new ManualClock();
    const p = fuse({
      query: 'pump',
      candidates: [candidate('memory', 'a#1', 'the pump needs priming')],
      embed: () => new Promise(() => {}),
      clock,
      deadlineMs: 1_500,
    });
    await clock.advance(1_501);
    expect(await p).toMatchObject({ dedupe: 'words', embedder: null });
  });
});

describe('one ranking', () => {
  const c = [
    candidate('memory', 'm1', 'Quote the seal torque in newton metres and the seal part number.', {
      score: 0.6,
    }),
    candidate('memory', 'm2', 'Use metric units everywhere and say litres, not gallons.', { score: 0.4 }),
    candidate('sources', 's1', 'Torque the seal housing bolts to 18 newton metres.', { score: 0.03 }),
    candidate('sources', 's2', 'Feed the starter flour and water daily and keep it warm.', { score: 0.02 }),
    candidate('threads', 't1', 'The seal torque was checked on Friday.', { score: 0.5 }),
  ];

  it('puts what bears on the question first, whichever store it came from, and keeps every store in play', async () => {
    const f = await fuse({
      query: 'what torque for the seal housing bolts?',
      candidates: c,
      embed: hashEmbedder,
    });
    const ids = f.items.map((i) => i.c.id);
    expect(new Set(ids.slice(0, 3))).toEqual(new Set(['sources:s1', 'memory:m1', 'threads:t1']));
    expect(ids.indexOf('sources:s2')).toBeGreaterThan(ids.indexOf('sources:s1'));
    expect(f.items.map((i) => i.rank)).toEqual([1, 2, 3, 4, 5]);
    for (const i of f.items) expect(i.relevance).toBeGreaterThanOrEqual(0);
  });

  it('is the same in any order of input within a store and across stores', async () => {
    const q = 'what torque for the seal housing bolts?';
    const base = await fuse({ query: q, candidates: c, embed: hashEmbedder });
    const swapped = await fuse({
      query: q,
      candidates: [c[2], c[3], c[4], c[0], c[1]].filter((x) => x !== undefined),
      embed: hashEmbedder,
    });
    // Each store's own order is what the stores gave; only the order between stores moved.
    expect(swapped.items.map((i) => i.c.id)).toEqual(base.items.map((i) => i.c.id));
  });

  it('keeps the privacy flag of every candidate it passes on', async () => {
    const f = await fuse({
      query: 'seal',
      candidates: [candidate('threads', 't1', 'a private conversation about the seal', { private: true })],
      embed: null,
    });
    expect(f.items[0]?.c.private).toBe(true);
  });

  it('with nothing to fuse, nothing comes back and no model is asked', async () => {
    let asked = 0;
    const f = await fuse({
      query: 'q',
      candidates: [],
      embed: async (t) => {
        asked++;
        return hashEmbedder(t);
      },
    });
    expect(f.items).toEqual([]);
    expect(asked).toBe(0);
  });
});
