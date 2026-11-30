/**
 * TX1: a table test per parser over real-shaped fixtures. A fold keeps every must-keep line, is shorter,
 * is the same bytes every time, and leaves text it does not recognise exactly as it was.
 */
import { describe, expect, it } from 'vitest';
import { BALANCED_MIN_CHARS, foldOutput } from '../../src/saver/fold';
import { collapseFrames, foldTrace, stripNoise } from '../../src/saver/noise';
import { FIXTURES, type Parser, UNRECOGNISED } from './fixtures';

const PARSERS: Parser[] = ['tests', 'build', 'trace', 'log', 'json', 'table', 'noise'];
const KIND: Record<Parser, string[]> = {
  tests: ['tests'],
  build: ['build'],
  trace: ['trace', 'tests', 'noise'],
  log: ['log'],
  json: ['json'],
  table: ['table'],
  noise: ['noise'],
};

describe.each(PARSERS)('the %s parser', (parser) => {
  const fixtures = FIXTURES.filter((x) => x.parser === parser);

  it('has at least 8 real-shaped fixtures', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(8);
  });

  it.each(fixtures.map((x) => [x.id, x] as const))(
    '%s: keeps its must-keep lines and is shorter',
    (_id, x) => {
      const r = foldOutput(x.text, 'max');
      expect(r, `${x.id} was not folded`).not.toBeNull();
      for (const m of x.must) expect(r?.text, `${x.id} lost: ${m}`).toContain(m);
      expect(r?.text.length).toBeLessThan(x.text.length * 0.85);
      expect(KIND[parser]).toContain(r?.kind);
    },
  );

  it.each(fixtures.map((x) => [x.id, x] as const))('%s: gives the same bytes every time', (_id, x) => {
    expect(foldOutput(x.text, 'max')).toEqual(foldOutput(x.text, 'max'));
    expect(foldOutput(x.text, 'balanced')).toEqual(foldOutput(x.text, 'balanced'));
  });
});

describe('text no parser recognises', () => {
  it.each(UNRECOGNISED.map((t, i) => [i, t] as const))('is left as it was (%i)', (_i, t) => {
    expect(foldOutput(t, 'max')).toBeNull();
    expect(foldOutput(t, 'balanced')).toBeNull();
  });
});

describe('the modes', () => {
  it('off folds nothing', () => {
    for (const x of FIXTURES) expect(foldOutput(x.text, 'off')).toBeNull();
  });

  it('balanced folds only output over 4 KB; max folds shorter output too', () => {
    const small = FIXTURES.filter((x) => x.text.length < BALANCED_MIN_CHARS);
    const big = FIXTURES.filter((x) => x.text.length >= BALANCED_MIN_CHARS);
    for (const x of small) expect(foldOutput(x.text, 'balanced')).toBeNull();
    expect(big.length).toBeGreaterThan(30);
    for (const x of big) expect(foldOutput(x.text, 'balanced'), x.id).not.toBeNull();
  });

  it('never grows a result', () => {
    for (const x of FIXTURES) {
      const r = foldOutput(x.text, 'max');
      if (r) expect(r.text.length).toBeLessThan(x.text.length);
    }
  });
});

describe('noise', () => {
  it('removes colour codes, redraws, progress bars and blobs, and nothing else', () => {
    expect(stripNoise('\u001b[31mred\u001b[0m text')).toBe('red text');
    expect(stripNoise('10%\r50%\rdone')).toBe('done');
    expect(stripNoise(`a\n${'Q'.repeat(300)}\nb`)).toBe('a\n[base64 blob, 300 characters]\nb');
    const plain = 'nothing to remove here, 100% sure';
    expect(stripNoise(plain)).toBe(plain);
  });

  it('collapses library frames to a count and keeps the person’s own frames', () => {
    const out = collapseFrames([
      'Error: x',
      '    at mine (/work/src/a.ts:1:1)',
      '    at a (/work/node_modules/lib/a.js:1:1)',
      '    at b (/work/node_modules/lib/b.js:2:2)',
      '    at node:internal/process:5:5',
    ]);
    expect(out).toEqual(['Error: x', '    at mine (/work/src/a.ts:1:1)', '    … 3 library frames left out']);
  });

  it('leaves a short trace alone', () => {
    expect(foldTrace('Error: x\n    at mine (/work/src/a.ts:1:1)')).toBeNull();
  });
});
