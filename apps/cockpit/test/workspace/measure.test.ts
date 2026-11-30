/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the reading measure and density
 *  Ref      |  UX1a, Tests (the measure; density changes spacing, never text size)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A line of an answer holds 60 to 80 characters at
 *           |  1366, 1920, 2560 and 3440 px and at 200% zoom, and the
 *           |  composer shares the thread's column; and Density
 *           |  moves spacing only: no font size reads --dens.
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { charsPerLine, MEASURE_MAX, MEASURE_MIN, READ_W, type ReadWidth } from '../../src/state/measure';
import { measureMinimum, minimumOf, scaleFor } from '../../src/workspace/surfaces';

const SRC = join(__dirname, '..', '..', 'src');
const RAIL = 260;
/** The sidebar is an overlay under 820 px of window; otherwise it takes its width from the row. */
const paneOf = (windowWidth: number) => windowWidth - (windowWidth > 820 ? RAIL : 0);

describe('the measure', () => {
  it('is 60 to 80 characters for every Reading width but Full, the person’s own choice', () => {
    for (const [name, ch] of Object.entries(READ_W)) {
      if (name === 'full') continue;
      expect(ch, name).toBeGreaterThanOrEqual(MEASURE_MIN);
      expect(ch, name).toBeLessThanOrEqual(MEASURE_MAX);
    }
  });

  const widths = [1366, 1920, 2560, 3440];
  const prefs = ['narrow', 'normal', 'wide'] as const satisfies readonly ReadWidth[];
  const sizes = [13, 15, 17, 20];

  it('holds at 1366, 1920, 2560 and 3440 px, whatever the reading size', () => {
    for (const w of widths)
      for (const p of prefs)
        for (const size of sizes) {
          const n = charsPerLine(paneOf(w), size, p);
          expect(n, `${w} ${p} ${size}px`).toBeGreaterThanOrEqual(MEASURE_MIN);
          expect(n, `${w} ${p} ${size}px`).toBeLessThanOrEqual(MEASURE_MAX);
        }
  });

  it('holds at 200% zoom, which halves the window in CSS pixels', () => {
    for (const w of widths)
      for (const p of prefs) {
        const n = charsPerLine(paneOf(w / 2), 15, p);
        expect(n, `${w} at 200% ${p}`).toBeGreaterThanOrEqual(MEASURE_MIN);
        expect(n, `${w} at 200% ${p}`).toBeLessThanOrEqual(MEASURE_MAX);
      }
  });

  it('does not grow with the screen: 3440 reads like 1920', () => {
    expect(charsPerLine(paneOf(3440), 15, 'normal')).toBe(charsPerLine(paneOf(1920), 15, 'normal'));
  });

  it('asks the thread for room for 60 characters when panes sit beside it', () => {
    for (const size of sizes)
      expect(charsPerLine(measureMinimum(size), size, 'narrow')).toBeGreaterThanOrEqual(60);
    expect(minimumOf('view', { readSize: 15, density: 'comfortable', touch: false, side: true }).w).toBe(
      measureMinimum(15),
    );
    // Without panes beside it, the thread's own minimum stands.
    expect(minimumOf('view').w).toBeLessThan(measureMinimum(15));
  });
});

describe('the column the composer shares', () => {
  const thread = readFileSync(join(SRC, 'thread', 'ThreadView.tsx'), 'utf8');
  const css = readFileSync(join(SRC, 'styles', 'thread.css'), 'utf8');

  it('sets the messages and the composer in the same measure and gutter', () => {
    // Both the list and the composer sit in a .thread__measure inside the same gutter.
    expect(thread.match(/className="thread__measure"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(css).toMatch(/\.thread__composer\s*\{[^}]*var\(--gutter\)/);
    expect(css).toMatch(/\.thread__scroll\s*\{[^}]*var\(--gutter\)/);
    expect(css).toMatch(/\.thread__measure\s*\{[^}]*var\(--measure\)/);
    expect(css).toMatch(/\.msg\[data-role='assistant'\] \.msg__body\s*\{[^}]*max-width: var\(--measure\)/);
  });
});

describe('density', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.css') ? [join(dir, e.name)] : [],
    );
  const css = [
    ...files(join(SRC, 'styles')),
    ...files(join(__dirname, '..', '..', '..', '..', 'packages', 'aperture', 'src')),
  ];

  it('is read by no font size: spacing only', () => {
    const offenders: string[] = [];
    for (const f of css) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/font-size\s*:[^;{}]*var\(--dens\)[^;{}]*/g))
        offenders.push(`${f}: ${m[0]}`);
      for (const m of text.matchAll(/--(?:t-[a-z0-9-]+|read-size|code-size)\s*:[^;{}]*var\(--dens\)[^;{}]*/g))
        offenders.push(`${f}: ${m[0]}`);
    }
    expect(offenders).toEqual([]);
  });

  it('sets only --dens on the root, in the stylesheet that owns it', () => {
    const prefs = readFileSync(
      join(__dirname, '..', '..', '..', '..', 'packages', 'aperture', 'src', 'prefs.css'),
      'utf8',
    );
    for (const m of prefs.matchAll(/:root\[data-density='[a-z]+'\]\s*\{([^}]*)\}/g)) {
      const props = [...(m[1] as string).matchAll(/(--[a-z-]+)\s*:/g)].map((x) => x[1]);
      expect(props).toEqual(['--dens']);
    }
  });

  it('shrinks pane minimums a little when compact, and never the text', () => {
    expect(scaleFor({ readSize: 15, density: 'compact', touch: false })).toBeLessThan(
      scaleFor({ readSize: 15, density: 'comfortable', touch: false }),
    );
    // The same reading size under every density: the scale moves with density only.
    const sizes = ['compact', 'comfortable', 'spacious'].map((d) =>
      scaleFor({ readSize: 15, density: d as 'compact', touch: false }),
    );
    expect(new Set(sizes).size).toBe(3);
  });
});
