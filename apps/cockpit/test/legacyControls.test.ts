/**
 * ------------------------------------------------------------------
 *  Title    |  No legacy control classes
 *  Ref      |  UO1a (§8)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The four component families (controls, inputs, toggles,
 *           |  tabs) are Aperture's. A screen that names an old class
 *           |  (.btn, .icon-btn, .link-btn, .input, .switch, .check,
 *           |  .segmented, .tabs__tab, .m-ctl) would bring back a look
 *           |  nothing styles any more, so it fails here.
 *  How      |  Reads every .tsx and .ts under src: the words of each
 *           |  className string and each selector string. Reads every
 *           |  .css under src: class selectors. Exact words only, so
 *           |  .check-choice or .switcher are someone else's.
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');

/** The old words, by family. The new ones are Aperture's: ap-btn, ap-input, ap-switch, ap-check, ap-radio, ap-seg, ap-tabs, ap-tab. */
const LEGACY = [
  // controls
  'btn',
  'btn--primary',
  'btn--ghost',
  'btn--quiet',
  'btn--danger',
  'btn--sm',
  'btn--lg',
  'btn--xs',
  'btn--block',
  'btn--icon',
  'icon-btn',
  'icon-btn--sm',
  'icon-btn--xs',
  'icon-btn__badge',
  'link-btn',
  'link-btn--danger',
  'link-btn--quiet',
  'm-ctl',
  'm-ctl--primary',
  'm-ctl--sm',
  // inputs
  'input',
  'input--sm',
  'input--mono',
  // toggles
  'switch',
  'check',
  'radio',
  'radio__dot',
  'segmented',
  'segmented__opt',
  'segmented__plate',
  'segmented__label',
  // tabs
  'tabs',
  'tabs__tab',
  'tabs__label',
  'tabs__line',
  'mem-tab',
  'mem-tab__count',
  'add-sources__tab',
  'add-sources__plate',
  'viewer__tab',
  'or-tab',
] as const;
const OLD = new Set<string>(LEGACY);

function files(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, ext, out);
    else if (ext.test(name)) out.push(p);
  }
  return out;
}
const rel = (f: string) => relative(SRC, f).split(sep).join('/');

/** The class words in a line of TS or TSX: className strings and the selector strings a story or a query uses. */
const STRING = /(["'`])((?:(?!\1).)*)\1/g;
/** A class in a selector: after a space, a combinator, a bracket or an element name, never inside a dotted id (model.switch). */
const SELECTOR =
  /(?:^|[\s>+~,(])(?:button|input|select|textarea|a|div|span|label|li)?\.([a-zA-Z][\w-]*)(?=[\s.:[,)>+~]|$)/g;

function wordsInCode(line: string): string[] {
  const words: string[] = [];
  // className="a b" · className={'a b'} · className={`a ${x} b`} · className={x ? 'a' : 'b'}
  for (const attr of line.matchAll(/className=(\{[^}]*\}?|"[^"]*")/g))
    for (const m of (attr[1] ?? '').matchAll(STRING))
      for (const w of (m[2] ?? '').replace(/\$\{[^}]*\}/g, ' ').split(/\s+/)) if (w) words.push(w);
  // Selectors in strings: '.btn--primary', 'button.input', '.grant-replay .link-btn'
  for (const m of line.matchAll(STRING))
    for (const s of (m[2] ?? '').matchAll(SELECTOR)) if (s[1]) words.push(s[1]);
  return words;
}

describe('legacy control classes (UO1a)', () => {
  it('no screen names an old class of the four families', () => {
    const found: string[] = [];
    for (const file of files(SRC, /\.tsx?$/)) {
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (/^\s*(\*|\/\/|import )/.test(line)) return;
          for (const w of wordsInCode(line)) if (OLD.has(w)) found.push(`${rel(file)}:${i + 1} names "${w}"`);
        });
    }
    expect(
      found,
      `Use the Aperture families (Button, IconButton, buttonClass; Input, TextArea, Select, SearchField; Switch, Checkbox, RadioGroup, Segmented; Tabs, tabsClass):\n${found.join('\n')}`,
    ).toEqual([]);
  });

  it('no stylesheet styles an old class of the four families', () => {
    const found: string[] = [];
    for (const file of files(SRC, /\.css$/)) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
      css.split(/\r?\n/).forEach((line, i) => {
        // Selectors only: skip declarations (a property, then a colon, then a value).
        if (
          /^\s*[-\w]+\s*:(?!:|is|not|where|has|hover|focus|active|root)/.test(line) &&
          !/[{,]\s*$/.test(line)
        )
          return;
        for (const m of line.matchAll(/\.([a-zA-Z][\w-]*)/g))
          if (m[1] && OLD.has(m[1])) found.push(`${rel(file)}:${i + 1} styles ".${m[1]}"`);
      });
    }
    expect(
      found,
      `Restyle the Aperture family class (ap-btn, ap-input, ap-switch, ap-check, ap-seg, ap-tab) for placement only:\n${found.join('\n')}`,
    ).toEqual([]);
  });

  it('knows the old words it guards', () => {
    expect(OLD.size).toBe(LEGACY.length);
    expect(OLD.has('btn')).toBe(true);
    expect(OLD.has('check-choice')).toBe(false);
  });
});
