/**
 * ------------------------------------------------------------------
 *  Title    |  No raw layer kits, no legacy layer classes
 *  Ref      |  UO1b (§8)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The raised layers (dialogs, menus, popovers and hover
 *           |  cards, tooltips, toasts) are Aperture's families. A
 *           |  screen that imports a Radix layer kit itself, or names
 *           |  an old layer class (.dialog, .scrim, .menu, .tip,
 *           |  .toast), would draw a layer nothing styles any more, so
 *           |  it fails here.
 *  How      |  Reads every .ts and .tsx under the Cockpit's src and
 *           |  every package but Aperture: an import of one of the six
 *           |  Radix layer kits is allowed only in packages/aperture
 *           |  and apps/cockpit/src/ui. Class words are read the way
 *           |  legacyControls.test.ts reads them: exact words only, so
 *           |  .dialog--wide or .menu-bar are someone else's.
 * ------------------------------------------------------------------
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = join(__dirname, '..', '..', '..');
const SRC = join(__dirname, '..', 'src');

const KITS = ['dialog', 'popover', 'dropdown-menu', 'context-menu', 'tooltip', 'hover-card', 'alert-dialog'];
const RAW = new RegExp(
  `from\\s+['"]@radix-ui/react-(${KITS.join('|')})['"]|import\\(\\s*['"]@radix-ui/react-(${KITS.join('|')})['"]`,
);

/** Where a Radix layer kit may be imported: the families themselves, and the Cockpit's ui pieces built on them. */
const ALLOWED = ['packages/aperture/', 'apps/cockpit/src/ui/'];

/** The old words. The new ones are Aperture's: ap-dialog, ap-scrim, ap-menu, ap-pop, ap-tip, ap-toast, ap-toaster. */
const LEGACY = [
  'dialog',
  'dialog__title',
  'dialog__lede',
  'dialog__actions',
  'dialog__head',
  'scrim',
  'scrim--light',
  'menu',
  'menu__item',
  'menu__sep',
  'menu__label',
  'menu__text',
  'menu__detail',
  'menu__noicon',
  'menu__chev',
  'tip',
  'toast',
  'toaster',
  'toast__icon',
  'toast__text',
  'toast__title',
  'toast__body',
  'toast__actions',
  'hint-pop__arrow',
] as const;
const OLD = new Set<string>(LEGACY);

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
const rel = (f: string, from = REPO) => relative(from, f).split(sep).join('/');

const STRING = /(["'`])((?:(?!\1).)*)\1/g;
const SELECTOR =
  /(?:^|[\s>+~,(])(?:button|input|select|textarea|a|div|span|label|li|p)?\.([a-zA-Z][\w-]*)(?=[\s.:[,)>+~]|$)/g;

function wordsInCode(line: string): string[] {
  const words: string[] = [];
  for (const attr of line.matchAll(/className=(\{[^}]*\}?|"[^"]*")/g))
    for (const m of (attr[1] ?? '').matchAll(STRING))
      for (const w of (m[2] ?? '').replace(/\$\{[^}]*\}/g, ' ').split(/\s+/)) if (w) words.push(w);
  for (const m of line.matchAll(STRING))
    for (const s of (m[2] ?? '').matchAll(SELECTOR)) if (s[1]) words.push(s[1]);
  return words;
}

/** Every TS source that is not a family: the Cockpit, the other apps and packages. */
function sources(): string[] {
  const roots = [join(REPO, 'apps'), join(REPO, 'packages'), join(REPO, 'plugins')];
  return roots.flatMap((r) => files(r, /\.tsx?$/)).filter((f) => !rel(f).includes('/test/'));
}

describe('raised layers (UO1b)', () => {
  it('imports a Radix layer kit only inside the families and the Cockpit ui pieces', () => {
    const found: string[] = [];
    for (const file of sources()) {
      const path = rel(file);
      if (ALLOWED.some((a) => path.startsWith(a))) continue;
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (RAW.test(line)) found.push(`${path}:${i + 1}`);
        });
    }
    expect(
      found,
      `Use the Aperture families (Dialog, ConfirmDialog; DropdownMenu, ContextMenu; Popover, HoverCard; Tooltip; ToastFace):\n${found.join('\n')}`,
    ).toEqual([]);
  });

  it('no screen names an old layer class', () => {
    const found: string[] = [];
    for (const file of files(SRC, /\.tsx?$/)) {
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (/^\s*(\*|\/\/|import )/.test(line)) return;
          for (const w of wordsInCode(line))
            if (OLD.has(w)) found.push(`${rel(file, SRC)}:${i + 1} names "${w}"`);
        });
    }
    expect(found, `Use the Aperture layer parts; they add the family classes:\n${found.join('\n')}`).toEqual(
      [],
    );
  });

  it('no stylesheet styles an old layer class', () => {
    const found: string[] = [];
    for (const file of files(SRC, /\.css$/)) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
      css.split(/\r?\n/).forEach((line, i) => {
        if (
          /^\s*[-\w]+\s*:(?!:|is|not|where|has|hover|focus|active|root)/.test(line) &&
          !/[{,]\s*$/.test(line)
        )
          return;
        for (const m of line.matchAll(/\.([a-zA-Z][\w-]*)/g))
          if (m[1] && OLD.has(m[1])) found.push(`${rel(file, SRC)}:${i + 1} styles ".${m[1]}"`);
      });
    }
    expect(
      found,
      `Place the Aperture layer class (ap-dialog, ap-menu, ap-pop, ap-tip, ap-toast) instead:\n${found.join('\n')}`,
    ).toEqual([]);
  });

  it('knows what it guards, and can fail', () => {
    expect(OLD.size).toBe(LEGACY.length);
    expect(OLD.has('dialog--wide')).toBe(false);
    expect(RAW.test("import * as Dialog from '@radix-ui/react-dialog';")).toBe(true);
    expect(RAW.test("import * as Tabs from '@radix-ui/react-tabs';")).toBe(false);
    expect(wordsInCode('<div className="menu cc-pick">')).toContain('menu');
    expect(wordsInCode("document.querySelector('.dialog.approval')")).toContain('dialog');
  });
});
