/**
 * RF1a: the value map. One dot per model and effort: typical time and cost per task as billed (cache reads and
 * the prices of the day included, so a price change never reprices old answers), and how many answers stood.
 * Hollow under 10 tasks; tasks compared by length; test notebooks, live tests and Flow lab trials left out.
 */
import { describe, expect, it } from 'vitest';
import { type AnswerRow, dotWords, lengthOf, valueMap } from '../../src/efficiency/value-map';

const row = (over: Partial<AnswerRow> = {}): AnswerRow => ({
  model_id: 'anthropic/opus-5-5',
  effort: 'low',
  ms: 80_000,
  cost_usd: 0.55,
  input_tokens: 3_000,
  output_tokens: 500,
  cached_tokens: 2_000,
  cache_reported: true,
  notebook_id: 'nbk_a',
  kept: true,
  excluded: false,
  private: false,
  ...over,
});

const many = (n: number, over: Partial<AnswerRow> = {}) => Array.from({ length: n }, () => row(over));

describe('valueMap', () => {
  it('one dot per model and effort, with the median time and billed cost, the kept count and cache share', () => {
    const rows = [
      ...many(9, {}),
      row({ kept: false, cost_usd: 0.6, ms: 90_000 }),
      ...many(4, { effort: 'high', cost_usd: 1.2, ms: 200_000 }),
      ...many(12, { model_id: 'deepseek/flash', effort: null, cost_usd: 0.01, ms: 20_000, cached_tokens: 0 }),
    ];
    const m = valueMap(rows, { nameOf: (id) => (id === 'anthropic/opus-5-5' ? 'Opus 5.5' : null) });
    expect(m.length).toBe('short');
    expect(m.dots.map((d) => [d.name, d.effort, d.tasks, d.hollow])).toEqual([
      ['deepseek/flash', null, 12, false],
      ['Opus 5.5', 'low', 10, false],
      ['Opus 5.5', 'high', 4, true],
    ]);
    const opus = m.dots.find((d) => d.effort === 'low');
    expect(opus).toMatchObject({ ms: 80_000, cost_usd: 0.55, kept: 9, tasks: 10 });
    expect(opus?.cache_share).toBeCloseTo(2 / 3, 2);
    expect(m.dots.find((d) => d.effort === null)?.cache_share).toBe(0);
    expect(dotWords(opus as never)).toBe('Opus 5.5, low: 80 s, $0.55, kept 9 of 10');
  });

  it('a provider that reported no cache figures is unknown, not zero', () => {
    const m = valueMap(many(3, { cache_reported: false, cached_tokens: 0 }));
    expect(m.dots[0]?.cache_share).toBeNull();
  });

  it('compares tasks by length: the busiest length shows unless one is asked for', () => {
    const rows = [
      ...many(3),
      ...many(5, { input_tokens: 30_000, cost_usd: 2 }),
      ...many(1, { input_tokens: 90_000 }),
    ];
    expect(lengthOf(rows[3] as AnswerRow)).toBe('medium');
    const m = valueMap(rows);
    expect(m.length).toBe('medium');
    expect(m.lengths).toEqual([
      { length: 'short', tasks: 3 },
      { length: 'medium', tasks: 5 },
      { length: 'long', tasks: 1 },
    ]);
    expect(m.dots[0]?.cost_usd).toBe(2);
    expect(valueMap(rows, { length: 'short' }).dots[0]?.tasks).toBe(3);
  });

  it('leaves out test notebooks, live tests and Flow lab trials, and says how many', () => {
    const m = valueMap([...many(2), ...many(3, { excluded: true })]);
    expect(m.excluded).toBe(3);
    expect(m.dots[0]?.tasks).toBe(2);
  });

  it('keeps each answer at its own price: a model whose price fell does not reprice its past', () => {
    const before = many(5, { cost_usd: 1 });
    const after = many(6, { cost_usd: 0.1 });
    expect(valueMap([...before, ...after]).dots[0]?.cost_usd).toBe(0.1);
    expect(valueMap([...before, ...many(4, { cost_usd: 0.1 })]).dots[0]?.cost_usd).toBe(1);
  });

  it('says when every task comes from a private notebook', () => {
    expect(valueMap(many(2, { private: true })).private_only).toBe(true);
    expect(valueMap([...many(2, { private: true }), row()]).private_only).toBe(false);
    expect(valueMap([]).private_only).toBe(false);
  });

  it('nothing yet: no dots, no lengths', () => {
    const m = valueMap([]);
    expect(m.dots).toEqual([]);
    expect(m.lengths).toEqual([]);
    expect(m.min_tasks).toBe(10);
  });

  it('hover words for free, tiny and long answers', () => {
    expect(dotWords({ name: 'Qwen', effort: null, ms: 4_200, cost_usd: 0, kept: 3, tasks: 4 })).toBe(
      'Qwen: 4.2 s, free, kept 3 of 4',
    );
    expect(
      dotWords({ name: 'Flash', effort: 'high', ms: 600_000, cost_usd: 0.0012, kept: 1, tasks: 1 }),
    ).toBe('Flash, high: 10 min, $0.0012, kept 1 of 1');
  });
});
