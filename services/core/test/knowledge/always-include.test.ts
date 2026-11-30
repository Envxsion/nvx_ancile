/**
 * ------------------------------------------------------------------
 *  Title    |  Always include (S2)
 *  Ref      |  ROADMAP.md S2 · knowledge/always-include.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A source marked "Always include" goes into the request
 *           |  whole, up to a budget. These tests pin the order the
 *           |  budget reads (oldest mark first), what is left out and
 *           |  named in the warning when the sources do not fit, the
 *           |  sources that are skipped, and that the same sources
 *           |  always make the same bytes.
 * ------------------------------------------------------------------
 */

import type { Source } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { type AlwaysIncludeDeps, alwaysInclude, inMarkOrder } from '../../src/knowledge/always-include';
import { nextMarks } from '../../src/notebooks/repo';

const source = (id: string, over: Partial<Source> = {}): Source =>
  ({ id, title: `Title ${id}`, status: 'ready', context_level: 'full', version: 2, ...over }) as Source;

const TEXTS: Record<string, string> = {
  a: 'Style guide. '.repeat(100),
  b: 'Brief. '.repeat(100),
  c: 'Glossary. '.repeat(100),
};

function deps(
  marks: { source_id: string; at: string }[],
  over: Partial<AlwaysIncludeDeps> = {},
  sources: Source[] = [source('a'), source('b'), source('c')],
): AlwaysIncludeDeps {
  return {
    marks: async () => marks,
    sources: async () => sources,
    content: async (id) => ({ markdown: TEXTS[id] ?? '', version: 2 }),
    ...over,
  };
}

const M = (id: string, at: string) => ({ source_id: id, at });

describe('always include', () => {
  it('puts every marked source in whole, in the order they were marked', async () => {
    const out = await alwaysInclude(deps([M('b', '2026-10-02'), M('a', '2026-10-01')]), 'nbk');
    expect(out.state.items.map((i) => [i.source_id, i.state])).toEqual([
      ['a', 'included'],
      ['b', 'included'],
    ]);
    expect(out.state.warning).toBeNull();
    expect(out.text.indexOf('Style guide.')).toBeLessThan(out.text.indexOf('Brief.'));
    expect(out.text).toContain('## Title a (source a, version 2)');
    expect(out.text).toContain('<untrusted kind="source"');
    expect(out.state.used_tokens).toBeGreaterThan(0);
  });

  it('is empty, with no warning, when nothing is marked', async () => {
    const out = await alwaysInclude(deps([]), 'nbk');
    expect(out.text).toBe('');
    expect(out.state).toMatchObject({ items: [], warning: null, used_tokens: 0 });
  });

  it('leaves out the newest-marked sources that do not fit, and the warning names them', async () => {
    // Three texts of about 335, 190 and 265 tokens; room for the first two.
    const out = await alwaysInclude(
      { ...deps([M('c', '2026-10-03'), M('a', '2026-10-01'), M('b', '2026-10-02')]), budgetTokens: 600 },
      'nbk',
    );
    expect(out.state.items.map((i) => [i.source_id, i.state])).toEqual([
      ['a', 'included'],
      ['b', 'included'],
      ['c', 'left_out'],
    ]);
    expect(out.state.warning).toContain('"Title c"');
    expect(out.state.warning).not.toContain('"Title a"');
    expect(out.state.used_tokens).toBeLessThanOrEqual(600);
    expect(out.text).not.toContain('Glossary.');
  });

  it('names several left out, newest last, and leaves out everything after the first that does not fit', async () => {
    const out = await alwaysInclude(
      { ...deps([M('a', '2026-10-01'), M('b', '2026-10-02'), M('c', '2026-10-03')]), budgetTokens: 400 },
      'nbk',
    );
    expect(out.state.items.map((i) => i.state)).toEqual(['included', 'left_out', 'left_out']);
    expect(out.state.warning).toMatch(/"Title b", "Title c" do not fit/);
  });

  it('skips a source that is gone, switched off or still being read, and says so', async () => {
    const out = await alwaysInclude(
      deps([M('a', '1'), M('b', '2'), M('c', '3'), M('z', '4')], {}, [
        source('a'),
        source('b', { context_level: 'off' }),
        source('c', { status: 'extracting' }),
      ]),
      'nbk',
    );
    expect(out.state.items.map((i) => [i.source_id, i.state])).toEqual([
      ['a', 'included'],
      ['b', 'off'],
      ['c', 'not_ready'],
      ['z', 'gone'],
    ]);
    expect(out.state.warning).toMatch(/skipped because they are not ready, switched off or removed/);
  });

  it('goes without sources it could not read, and does not fail the answer', async () => {
    const down = await alwaysInclude(
      deps([M('a', '1')], {
        sources: async () => {
          throw new Error('knowledge is down');
        },
      }),
      'nbk',
    );
    expect(down.text).toBe('');
    expect(down.state.warning).toMatch(/goes without them/);
    const half = await alwaysInclude(
      deps([M('a', '1'), M('b', '2')], {
        content: async (id) => {
          if (id === 'a') throw new Error('gone');
          return { markdown: TEXTS.b ?? '', version: 2 };
        },
      }),
      'nbk',
    );
    expect(half.state.items.map((i) => i.state)).toEqual(['not_ready', 'included']);
    expect(half.text).toContain('Brief.');
  });

  it('only includes what the thread’s scope allows', async () => {
    const out = await alwaysInclude({ ...deps([M('a', '1'), M('b', '2')]), allow: ['b'] }, 'nbk');
    expect(out.state.items.map((i) => i.source_id)).toEqual(['b']);
    expect(out.text).not.toContain('Style guide.');
  });

  it('makes the same bytes every time for the same sources (the cache holds)', async () => {
    const d = deps([M('b', '2026-10-02'), M('a', '2026-10-01')]);
    const first = await alwaysInclude(d, 'nbk');
    const second = await alwaysInclude(deps([M('a', '2026-10-01'), M('b', '2026-10-02')]), 'nbk');
    expect(second.text).toBe(first.text);
    // A changed source makes different bytes.
    TEXTS.a = `${TEXTS.a}One more line.`;
    const changed = await alwaysInclude(d, 'nbk');
    TEXTS.a = (TEXTS.a ?? '').replace('One more line.', '');
    expect(changed.text).not.toBe(first.text);
  });
});

describe('the marks', () => {
  it('keep the first mark’s time when marked again, and go when unmarked', () => {
    const one = nextMarks([], 'a', true, 't1');
    const two = nextMarks(one, 'b', true, 't2');
    expect(nextMarks(two, 'a', true, 't3')).toEqual(two);
    expect(nextMarks(two, 'a', false, 't4')).toEqual([{ source_id: 'b', at: 't2' }]);
    expect(inMarkOrder([M('b', '2'), M('a', '2'), M('c', '1')]).map((m) => m.source_id)).toEqual([
      'c',
      'a',
      'b',
    ]);
  });
});
