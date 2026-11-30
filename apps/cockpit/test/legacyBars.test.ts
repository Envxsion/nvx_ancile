/**
 * ------------------------------------------------------------------
 *  Title    |  No legacy bar segments, no raw tables
 *  Ref      |  UO1d (§8)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Bars, lists and tables are Aperture's families. A
 *           |  screen that names an old bar-segment class, or draws a
 *           |  bare <table> instead of Table, would draw something
 *           |  nothing styles any more, so it fails here.
 *  How      |  Reads every .ts and .tsx under the Cockpit's src and
 *           |  every .css file. Class words are exact words only.
 *           |  RAW_TABLE_DEBT lists the files that still draw a bare
 *           |  table; it may only shrink (UO1d handoff).
 * ------------------------------------------------------------------
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');
const OLD = new Set([
  'status-seg',
  'status-seg--static',
  'status-seg--attention',
  'statusbar__spacer',
  // UO1f: the toolbars' own button recipes.
  'bulkbar__btn',
  'bulkbar__btn--danger',
  'bulkbar__count',
  'selbar__btn',
  'selbar__btn--pro',
  'fsel__btn',
  'fsel__n',
  'fsel__sep',
]);

/** UO1f: the old list rows. A list draws through List and ListRow; `rows` and `row` are not classes any more. */
const OLD_ROW =
  /(^|[\s"'`{])(rows|row|row--link|row--health|row--node|row--model|row__title|row__meta|row__num)(?=[\s"'`}:[{,]|$)/;
const OLD_ROW_CSS =
  /(^|[\s,>+~])\.(rows|row|row__title|row__meta|row__num|row--link|row--health|row--node|row--model)(?![\w-])/;

/** Files that still draw a bare <table>. TODO(phase-3): UO1d follow-up; remove each as its screen moves to Table. */
const RAW_TABLE_DEBT: readonly string[] = [];

/**
 * A bare table somebody can see. A table with the `sr-only` class is the words behind a drawing (a chart's values
 * for a screen reader) and nobody sees it, so Aperture's Table (a focusable, scrolling, styled region) is the wrong
 * thing to draw there; every visible table is still Table's.
 */
const VISIBLE_TABLE = /<table(?![^>]*className="sr-only")[\s>]/;

function files(dir: string, ext: RegExp, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, ext, out);
    else if (ext.test(name)) out.push(p);
  }
  return out;
}
const rel = (f: string) => relative(SRC, f).split(sep).join('/');

describe('bars, lists and tables (UO1d)', () => {
  it('no source names an old bar-segment class', () => {
    const found: string[] = [];
    for (const file of files(SRC, /\.(tsx?|css)$/)) {
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (/^\s*(\*|\/\/|\/\*|import )/.test(line)) return;
          for (const m of line.matchAll(/[\w-]+/g))
            if (OLD.has(m[0])) found.push(`${rel(file)}:${i + 1} names "${m[0]}"`);
        });
    }
    expect(found, `Use segmentClass or BarSegment from @nvx/aperture:\n${found.join('\n')}`).toEqual([]);
  });

  it('draws tables with Table, except the files listed as debt', () => {
    const found: string[] = [];
    for (const file of files(SRC, /\.tsx$/)) {
      const path = rel(file);
      if (path.startsWith('ui/') || path.endsWith('.stories.tsx')) continue;
      if (VISIBLE_TABLE.test(readFileSync(file, 'utf8')) && !RAW_TABLE_DEBT.includes(path)) found.push(path);
    }
    expect(found, `Use Table, Thead, Tbody, Tr, Th and Td from @nvx/aperture:\n${found.join('\n')}`).toEqual(
      [],
    );
  });

  it('no screen draws a list row with the old .rows and .row classes', () => {
    const found: string[] = [];
    for (const file of files(SRC, /\.tsx$/)) {
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (/^\s*(\*|\/\/|\/\*|import )/.test(line)) return;
          const at = line.indexOf('className=');
          // Only the attribute: the words after the tag's closing bracket ("No rows for this range") are text.
          if (at >= 0 && OLD_ROW.test(line.slice(at).split(/(?<!=)>/)[0] ?? ''))
            found.push(`${rel(file)}:${i + 1}`);
        });
    }
    for (const file of files(SRC, /\.css$/)) {
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (/^\s*(\*|\/\*)/.test(line)) return;
          if (OLD_ROW_CSS.test(line)) found.push(`${rel(file)}:${i + 1}`);
        });
    }
    expect(found, `Use List and ListRow from @nvx/aperture:\n${found.join('\n')}`).toEqual([]);
  });

  it('keeps the debt list honest, and can fail', () => {
    for (const f of RAW_TABLE_DEBT)
      expect(/<table[\s>]/.test(readFileSync(join(SRC, f), 'utf8')), f).toBe(true);
    expect(OLD.has('status-seg')).toBe(true);
    expect(OLD.has('status-seg-x')).toBe(false);
    expect(OLD_ROW.test('className="rows auto"')).toBe(true);
    expect(OLD_ROW.test('className="st-rows"')).toBe(false);
    expect(OLD_ROW_CSS.test('.rows > li {')).toBe(true);
    expect(OLD_ROW_CSS.test('.st-rows {')).toBe(false);
  });
});
