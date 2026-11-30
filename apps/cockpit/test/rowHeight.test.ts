/**
 * How tall a message row will be before it is drawn (25 Nov). A row used to be 180 px, then the height of its raw
 * words, then its real height, and everything under it moved by a screen as it drew. The estimate is read from the
 * message's own text; what a row measured once is kept and used instead of any guess.
 *
 * The real heights below were measured in Chromium in the thread's own type (15.5 px on a 25.6 px line) for the
 * same markdown, in columns of 602, 685 and 1,029 px, by scripts/check-thread-overlap.mjs's generated thread.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { MessageView } from '../src/lib/types';
import {
  estimateRowHeight,
  forgetHeights,
  markdownHeight,
  recalledHeight,
  rememberHeight,
} from '../src/thread/rowHeight';

const LIST = [
  '## What changed',
  '',
  ...Array.from(
    { length: 18 },
    (_, i) =>
      `- point ${i + 1}: a long line that wraps over more than one row in a narrow column, with \`code\` and a [link](https://example.com)`,
  ),
  '',
  '1. first step with a nested list',
  '   - nested a',
  '   - nested b with enough words to wrap in a narrow column so the item is two lines tall',
  '2. second step',
  '',
  '| name | value | note |',
  '|---|---|---|',
  ...Array.from(
    { length: 6 },
    (_, i) => `| row ${i} | ${i * 7} | a note that is a little longer than the others |`,
  ),
  '',
  '> a quote that wraps over a couple of lines so the block has a believable height when it is drawn in full.',
  '',
  '```ts',
  ...Array.from({ length: 10 }, (_, i) => `export const value${i} = compute(${i}, "text ${i}");`),
  '```',
  'A closing paragraph.',
].join('\n');

const view = (role: 'user' | 'assistant', parts: NonNullable<MessageView['parts']>): MessageView =>
  ({ id: 'm1', role, parts, blocks: [] }) as unknown as MessageView;
const tool = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ type: 'tool_call', call_id: `c${i}`, tool: 'Read', args: {} }));

/** [column px, measured px] for the same answer. */
const MEASURED: [number, number][] = [
  [1029, 1455],
  [685, 1455],
  [602, 1941],
];

describe('estimateRowHeight', () => {
  it('is within 3% of what an answer of lists, a table, a quote and code measures, at three column widths', () => {
    for (const [column, real] of MEASURED) {
      const est = estimateRowHeight(
        view('assistant', [{ type: 'text', text: `Answer 1.\n\n${LIST}` }]),
        column,
      );
      expect(Math.abs(est - real) / real, `${column}px: ${est} against ${real}`).toBeLessThan(0.03);
    }
  });

  it('counts a run of tool steps as one closed group, and an image at its own proportions', () => {
    const text = { type: 'text', text: 'Looking into it.' } as const;
    const plain = estimateRowHeight(view('assistant', [text]), 685);
    const grouped = estimateRowHeight(view('assistant', [text, ...tool(6)] as never), 685);
    const regrouped = estimateRowHeight(view('assistant', [text, ...tool(1)] as never), 685);
    expect(grouped).toBe(regrouped);
    expect(grouped - plain).toBeGreaterThan(30);
    expect(grouped - plain).toBeLessThan(60);
    const image = { type: 'image', url: 'x', mime: 'image/png', width: 640, height: 320 } as const;
    // Narrower than the picture: it scales down with the column.
    const wide = estimateRowHeight(view('assistant', [text, image]), 1029) - plain;
    const narrow =
      estimateRowHeight(view('assistant', [text, image]), 320) -
      estimateRowHeight(view('assistant', [text]), 320);
    expect(wide).toBeCloseTo(332, 0);
    expect(narrow).toBeCloseTo(172, 0);
  });

  it('takes a short turn of yours as one line, and clamps a long paste at a dozen lines', () => {
    expect(
      estimateRowHeight(view('user', [{ type: 'text', text: 'how does the importer page it?' }]), 685),
    ).toBe(74);
    const paste = 'a long pasted paragraph that goes on and on. '.repeat(40);
    expect(estimateRowHeight(view('user', [{ type: 'text', text: paste }]), 685)).toBe(341);
    expect(estimateRowHeight(view('user', [{ type: 'text', text: paste.repeat(4) }]), 685)).toBe(341);
  });

  it('grows with the words and shrinks with a wider column, and is never absurd', () => {
    const at = (chars: number, column: number) =>
      estimateRowHeight(view('assistant', [{ type: 'text', text: 'word '.repeat(chars / 5) }]), column);
    expect(at(2000, 685)).toBeGreaterThan(at(500, 685));
    expect(at(2000, 1029)).toBeLessThan(at(2000, 400));
    expect(estimateRowHeight(view('assistant', [{ type: 'text', text: '' }]), 685)).toBeGreaterThanOrEqual(
      48,
    );
    expect(
      estimateRowHeight(view('assistant', [{ type: 'text', text: 'x '.repeat(500_000) }]), 685),
    ).toBeLessThanOrEqual(6000);
  });

  it('reads markdown as it is drawn: a link is its words, a fence is a frame and its lines', () => {
    // 90 drawn characters fit a 685 px column in one line; the same line with a long link target would not.
    const words = 'word '.repeat(17).trim();
    expect(
      markdownHeight(`[${words}](https://example.com/a/very/long/address/that/is/never/drawn/at/all)`, 685),
    ).toBe(markdownHeight(words, 685));
    expect(markdownHeight('```\na\nb\nc\n```', 685)).toBeGreaterThan(markdownHeight('```\na\n```', 685));
  });
});

describe('what a row measured', () => {
  beforeEach(forgetHeights);

  it('is given back for the same message in a column of about the same width, and only then', () => {
    expect(recalledHeight('m1', 685)).toBeUndefined();
    rememberHeight('m1', 685, 1455.4);
    expect(recalledHeight('m1', 685)).toBe(1455);
    expect(recalledHeight('m1', 690)).toBe(1455);
    expect(recalledHeight('m1', 1029)).toBeUndefined();
    expect(recalledHeight('m2', 685)).toBeUndefined();
  });

  it('ignores a box that measured nothing, and keeps a bounded number', () => {
    rememberHeight('m1', 685, 0);
    expect(recalledHeight('m1', 685)).toBeUndefined();
    for (let i = 0; i < 4_500; i++) rememberHeight(`m${i}`, 685, 100 + i);
    expect(recalledHeight('m0', 685)).toBeUndefined();
    expect(recalledHeight('m4499', 685)).toBe(4599);
  });
});
