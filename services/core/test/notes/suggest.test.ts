/**
 * NK2a: cutting a whole-text change into parts, and fitting a suggestion to a note that moved on. Pure code: the
 * same texts always give the same answer, with no git and no database. The routes and the tools that use it are
 * tested through their real entry points in suggest-mode.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { applyEdit, fitOf, partsOf } from '../../src/notes/suggest';

/** Apply parts one after the other, as accepting them one by one would. */
const applyAll = (base: string, parts: { find: string; replace: string }[]) =>
  parts.reduce((text, p) => applyEdit(text, p.find, p.replace), base);

const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);

describe('partsOf', () => {
  it('is empty when nothing changed', () => {
    expect(partsOf('same\ntext', 'same\ntext')).toEqual([]);
  });

  it('cuts separate changes into separate parts that give the new text when all are applied', () => {
    const base = numbered(20).join('\n');
    const lines = numbered(20);
    lines[2] = 'line three, reworded';
    lines[15] = 'line sixteen, reworded';
    const next = lines.join('\n');
    const parts = partsOf(base, next);
    expect(parts).toHaveLength(2);
    expect(applyAll(base, parts)).toBe(next);
    // Each part is found in the text it was made from exactly once, or it could not be told from another place.
    for (const p of parts) expect(base.split(p.find).length - 1).toBe(1);
  });

  it('holds on to a neighbouring line for an insertion and a deletion, so line breaks come out right', () => {
    const base = 'a\nb\nc\nd\ne\nf\ng';
    expect(applyAll(base, partsOf(base, 'a\nb\nNEW\nc\nd\ne\nf\ng'))).toBe('a\nb\nNEW\nc\nd\ne\nf\ng');
    expect(applyAll(base, partsOf(base, 'a\nb\nd\ne\nf\ng'))).toBe('a\nb\nd\ne\nf\ng');
    expect(applyAll(base, partsOf(base, 'b\nc\nd\ne\nf\ng'))).toBe('b\nc\nd\ne\nf\ng');
    expect(applyAll(base, partsOf(base, 'a\nb\nc\nd\ne\nf'))).toBe('a\nb\nc\nd\ne\nf');
    expect(applyAll(base, partsOf(base, 'a\nb\nc\nd\ne\nf\ng\nh'))).toBe('a\nb\nc\nd\ne\nf\ng\nh');
  });

  it('adds everything to an empty note as one addition at the end', () => {
    expect(partsOf('', 'first words')).toEqual([{ find: '', replace: 'first words' }]);
  });

  it('turns changes that touch into one part, so no two parts reach into each other', () => {
    const base = numbered(10).join('\n');
    const lines = numbered(10);
    lines[3] = 'four';
    lines[5] = 'six';
    const parts = partsOf(base, lines.join('\n'));
    expect(parts).toHaveLength(1);
    expect(applyAll(base, parts)).toBe(lines.join('\n'));
  });

  it('gives a note of repeated lines a part that can be found once and lands in the right place', () => {
    const base = Array.from({ length: 200 }, () => 'same line').join('\n');
    const lines = base.split('\n');
    lines[100] = 'the odd one';
    const next = lines.join('\n');
    // Neighbouring lines never make the words unique here, so the part is the whole text for the whole text.
    expect(applyAll(base, partsOf(base, next))).toBe(next);
  });

  it('counts words that overlap themselves as being in more than one place', () => {
    expect(() => applyEdit('aaa', 'aa', 'b')).toThrow(/more than once/);
    expect(applyEdit('xaay', 'aa', 'b')).toBe('xby');
  });

  it('copes with a very long note without taking its time', () => {
    const base = numbered(30_000).join('\n');
    const lines = numbered(30_000);
    lines[10_000] = 'changed near the middle';
    lines[20_000] = 'changed near the end';
    const next = lines.join('\n');
    const started = Date.now();
    const parts = partsOf(base, next);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(applyAll(base, parts)).toBe(next);
  });

  it('applies in order for many random edits', () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    for (let round = 0; round < 60; round++) {
      const base = Array.from({ length: 12 + rand(20) }, (_, i) => `row ${i} ${'x'.repeat(rand(3))}`);
      const next = [...base];
      for (let k = 0; k < 1 + rand(4); k++) {
        const at = rand(next.length);
        const kind = rand(3);
        if (kind === 0) next.splice(at, 1);
        else if (kind === 1) next.splice(at, 0, `new ${round}-${k}`);
        else next[at] = `edited ${round}-${k}`;
      }
      const from = base.join('\n');
      const to = next.join('\n');
      expect(applyAll(from, partsOf(from, to)), `round ${round}`).toBe(to);
    }
  });
});

describe('fitOf', () => {
  const s = (find: string, replace: string) => ({ find, replace, field: 'body' as const });

  it('is clean while the words are in the note once, wherever they now are', () => {
    expect(fitOf(s('two', '2'), 'one two three', null)).toMatchObject({
      fit: 'clean',
      at: 4,
      result: 'one 2 three',
    });
  });

  it('adds at the end when there are no words to find', () => {
    expect(fitOf(s('', 'more'), 'text', null)).toMatchObject({ fit: 'clean', result: 'text\nmore' });
  });

  it('merges three ways when the words have moved or doubled, from the text it was made against', () => {
    const base = 'foo bar\nbaz';
    const now = 'foo bar\nbaz\nfoo again';
    expect(fitOf(s('foo', 'FOO'), now, base)).toMatchObject({
      fit: 'merged',
      result: 'FOO bar\nbaz\nfoo again',
    });
  });

  it('hands back the three texts when both changed the same lines', () => {
    const f = fitOf(s('beta', 'agent beta'), 'alpha\nmy bet\ngamma', 'alpha\nbeta\ngamma');
    expect(f.fit).toBe('conflict');
    expect(f.conflict).toEqual({
      base: 'alpha\nbeta\ngamma',
      mine: 'alpha\nagent beta\ngamma',
      theirs: 'alpha\nmy bet\ngamma',
    });
  });

  it('is stale with no earlier text to merge from, or when the words were not unique even then', () => {
    expect(fitOf(s('gone', 'x'), 'now different', null).fit).toBe('stale');
    expect(fitOf(s('dup', 'x'), 'dup dup', 'dup dup').fit).toBe('stale');
  });

  it('fits a title only while it is what it was', () => {
    const t = { find: 'Old', replace: 'New', field: 'title' as const };
    expect(fitOf(t, 'Old', null).fit).toBe('clean');
    expect(fitOf(t, 'Changed', null).fit).toBe('stale');
  });
});
