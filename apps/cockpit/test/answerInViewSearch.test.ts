/**
 * Finding the answer at the reading line without measuring every row (25 Nov). Each measure is a forced
 * layout and a long thread has hundreds of rows; the rows run top to bottom, so a binary search finds the same
 * answer from about nine of them.
 */
import { describe, expect, it } from 'vitest';
import { pickAnswer, pickAnswerAt } from '../src/thread/answerInView';

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rowsOf(n: number, rnd: () => number) {
  let top = -2000 * rnd();
  return Array.from({ length: n }, (_, i) => {
    top += 1 + 300 * rnd();
    return { id: `m${i}`, assistant: rnd() < 0.5, top };
  });
}

describe('pickAnswerAt', () => {
  it('finds the answer pickAnswer finds, for any line, in threads of any shape', () => {
    const rnd = seeded(11);
    for (let n = 0; n < 400; n++) {
      const rows = rowsOf(n % 40, rnd);
      for (const line of [
        -5000,
        rows[0]?.top ?? 0,
        (rows[n % 7]?.top ?? 0) + 0.5,
        400,
        3000,
        1e9,
        1.5 * rnd() * 4000,
      ]) {
        const got = pickAnswerAt(
          rows.length,
          (i) => rows[i]?.top ?? 0,
          (i) => rows[i]?.assistant ?? false,
          (i) => rows[i]?.id ?? '',
          line,
        );
        expect(got, JSON.stringify({ n: rows.length, line })).toBe(pickAnswer(rows, line));
      }
    }
  });

  it('measures about log2(n) rows of a 350-row thread, not all 350', () => {
    const rows = rowsOf(350, seeded(3));
    let measured = 0;
    pickAnswerAt(
      rows.length,
      (i) => {
        measured++;
        return rows[i]?.top ?? 0;
      },
      (i) => rows[i]?.assistant ?? false,
      (i) => rows[i]?.id ?? '',
      rows[200]?.top ?? 0,
    );
    expect(measured).toBeLessThanOrEqual(10);
  });
});
