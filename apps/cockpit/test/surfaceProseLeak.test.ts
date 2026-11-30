/**
 * VB1: a surface sits inside an answer's markup in a thread (`.msg__body .md`), and the answer's prose rules for
 * lists, list items, tables and rules are written for words, not for a card. They once reached in: figures stacked
 * and indented, a plan's marks sat ten pixels above their words, tables were set as prose. The gallery never
 * saw it, because a story is not drawn inside a message. Each of those rules now says it is not for a surface.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '../src/styles/thread.css'), 'utf8')
  .replace(/\r\n/g, '\n')
  .replace(/\/\*[\s\S]*?\*\//g, '');

const PROSE = /(?:^|\s)(?:\.md|\.msg__body)\b[^,{]*?(?:\bul\b|\bol\b|\bli\b|\btable\b|\btd\b|\bth\b|\bhr\b)/;

describe('the thread’s prose rules and surfaces', () => {
  it('keeps every list, list item, table and rule rule of the answer out of a surface', () => {
    const leaks: string[] = [];
    for (const m of css.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
      for (const sel of (m[1] ?? '').split(/,(?![^(]*\))/).map((s) => s.trim())) {
        if (!PROSE.test(sel)) continue;
        // `.md :where(p, ul, ...)` has no specificity: the surface's own margins win over it.
        if (sel.includes(':where(')) continue;
        // A direct child of the answer's own markup is never inside a surface; the table wrapper is the markdown
        // renderer's own markup, which a surface does not use.
        if (/^\.md > /.test(sel) || sel.includes('data-streamdown')) continue;
        if (!sel.includes(':not(.sf *)')) leaks.push(sel);
      }
    }
    expect(leaks).toEqual([]);
  });

  it('keeps the sibling margin a list item gives its parts away from a plan step', () => {
    expect(css).toMatch(/\.md li:not\(\.sf \*\) > \* \+ \*/);
  });
});
