/**
 * ------------------------------------------------------------------
 *  Title    |  Token contract
 *  Ref      |  DX3 (spec DX3 §5)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Fail when a look leaves a semantic token out, when a
 *           |  custom property is read but never defined, or when a
 *           |  legacy alias points at nothing.
 *  How      |  Reads the token CSS the way the browser would
 *           |  (tokenCss.ts), then scans every css/ts/tsx file under
 *           |  apps/ and packages/aperture for var(--x) and for the
 *           |  places that define --x.
 *  Note     |  A var() with a fallback is allowed to be undefined.
 *           |  Properties a script sets at run time are listed where
 *           |  they are set (inline styles, setProperty), and found by
 *           |  the same scan.
 * ------------------------------------------------------------------
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { LAZY_LOOKS } from '@nvx/aperture';
import { DAY_LOOKS, LOOKS as LOOK_LIST, NIGHT_LOOKS } from '@nvx/contracts/looks';
import { describe, expect, it } from 'vitest';
import { LOOK_SWATCHES } from '../src/routes/settings/lookSwatches';
import { contrast, here, parse, read, stripComments, tokensFor } from './tokenCss';

/** The contract. semantic.css lists the same names in its header. */
const SEMANTIC = [
  // Ground
  '--ground',
  '--ground-rgb',
  '--ground-a',
  '--ground-b',
  // Surfaces
  '--surface',
  '--surface-a',
  '--surface-2',
  '--raise',
  '--well',
  '--side',
  // Ink
  '--ink',
  '--ink-rgb',
  '--ink-2',
  '--ink-3',
  // Edges
  '--hair',
  '--hair-2',
  // Light
  '--light-rgb',
  '--shade-rgb',
  '--glow-1-rgb',
  '--glow-2-rgb',
  '--lx',
  '--ly',
  '--sun-warmth',
  // Brand
  '--signal',
  '--signal-rgb',
  '--signal-fill',
  '--gold',
  '--gold-rgb',
  '--glint',
  '--saffron',
  // Status
  '--ok',
  '--ok-rgb',
  '--fail',
  '--fail-rgb',
  '--warn',
  '--warn-rgb',
  '--info',
  '--info-rgb',
  // Other
  '--code-ground',
  '--dot',
];

/** Colours the contrast maths reads: they must parse. */
const COLOURS = [
  '--ground',
  '--ground-a',
  '--ground-b',
  '--surface',
  '--surface-a',
  '--surface-2',
  '--raise',
  '--well',
  '--side',
  '--ink',
  '--ink-2',
  '--ink-3',
  '--hair',
  '--hair-2',
  '--signal',
  '--signal-fill',
  '--gold',
  '--glint',
  '--saffron',
  '--ok',
  '--fail',
  '--warn',
  '--info',
  '--code-ground',
  '--dot',
];

const LOOKS = [
  { name: 'Night / basalt', look: { theme: 'dark', look: 'basalt', fid: 'balanced' } as const },
  { name: 'Day / lime', look: { theme: 'light', look: 'lime', fid: 'balanced' } as const },
  // The six that load on demand (TT1): each defines the whole contract on its own.
  { name: 'Day / ivory silk', look: { theme: 'light', look: 'ivory-silk' } as const },
  { name: 'Day / sandstone', look: { theme: 'light', look: 'sandstone' } as const },
  { name: 'Day / chalk paper', look: { theme: 'light', look: 'chalk-paper' } as const },
  { name: 'Night / obsidian', look: { theme: 'dark', look: 'obsidian' } as const },
  { name: 'Night / ember', look: { theme: 'dark', look: 'ember' } as const },
  { name: 'Night / maroon silk', look: { theme: 'dark', look: 'maroon-silk' } as const },
  // The attributes are optional: a bare world is its default look.
  { name: 'Night, no look attribute', look: { theme: 'dark' } as const },
  { name: 'Day, no look attribute', look: { theme: 'light' } as const },
];

describe('every look defines every semantic token', () => {
  it.each(LOOKS)('$name', ({ look }) => {
    const t = tokensFor(look);
    const missing = SEMANTIC.filter((n) => !(t[n] ?? '').trim());
    expect(missing, `missing from this look: ${missing.join(', ')}`).toEqual([]);
  });

  it.each(LOOKS)('$name: the colours parse (the contrast test can read them)', ({ look }) => {
    const t = tokensFor(look);
    const bad = COLOURS.filter((n) => {
      try {
        parse(t[n]);
        return false;
      } catch {
        return true;
      }
    });
    expect(bad).toEqual([]);
  });

  it('the light vector is a unit vector in both worlds', () => {
    for (const { look } of LOOKS) {
      const t = tokensFor(look);
      const len = Math.hypot(Number(t['--lx']), Number(t['--ly']));
      expect(len, `${look.theme}`).toBeGreaterThan(0.97);
      expect(len, `${look.theme}`).toBeLessThan(1.03);
    }
  });

  it('semantic.css names the same tokens the test requires', () => {
    const header = read('../../../packages/aperture/src/tokens/semantic.css').slice(0, 2000);
    const unnamed = SEMANTIC.filter((n) => !n.endsWith('-rgb') && !header.includes(n));
    expect(unnamed).toEqual([]);
  });
});

/* ---- Every custom property that is read is defined somewhere ----------- */

const ROOTS = [here('../../'), here('../../../packages/aperture/src/')];
/** The website (apps/site) has its own tokens, prefixed --al-, and its own token check. */
const OTHER_DESIGN = new Set([here('../../site')]);
const SKIP = new Set([
  'node_modules',
  'dist',
  'target', // the desktop shell's Rust build output (apps/desktop/src-tauri/target), git-ignored
  'coverage',
  '.vite',
  'test-results',
  'playwright-report',
  'test', // the tests quote names as examples
  'e2e',
]);
/** Set by a library at run time: Radix on its popper content, pdf.js on the page. */
const BY_LIBRARY = /^--(radix-[\w-]+|total-scale-factor)$/;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (OTHER_DESIGN.has(p)) continue;
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(css|tsx?|html)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}

/** var(--x) with no fallback: the only reads that can come back empty. */
const BARE_READ = /var\(\s*(--[A-Za-z][\w-]*)\s*\)/g;
/** Anywhere a property can be given a value: a declaration, an inline style key, setProperty. */
const DEFINE = [
  /(?:^|[\s;{(])(--[A-Za-z][\w-]*)\s*:/g,
  /['"`](--[A-Za-z][\w-]*)['"`]\s*:/g,
  /setProperty\(\s*['"`](--[A-Za-z][\w-]*)/g,
  /@property\s+(--[A-Za-z][\w-]*)/g,
];

describe('every custom property that is read is defined', () => {
  const defined = new Set<string>();
  const reads = new Map<string, string[]>();
  for (const root of ROOTS)
    for (const f of files(root)) {
      const raw = readFileSync(f, 'utf8');
      const text = f.endsWith('.css') ? stripComments(raw) : raw;
      for (const re of DEFINE) {
        re.lastIndex = 0;
        for (let m = re.exec(text); m; m = re.exec(text)) if (m[1]) defined.add(m[1]);
      }
      // A property built from a template (`--s-${hue}`) is defined by the loop that builds it.
      for (const m of text.matchAll(/(--[A-Za-z][\w-]*)\$\{/g)) if (m[1]) defined.add(`${m[1]}*`);
      const rel = relative(here('../../../'), f).split(sep).join('/');
      BARE_READ.lastIndex = 0;
      for (let m = BARE_READ.exec(text); m; m = BARE_READ.exec(text)) {
        const name = m[1] as string;
        const at = text.slice(0, m.index).split('\n').length;
        reads.set(name, [...(reads.get(name) ?? []), `${rel}:${at}`]);
      }
    }

  it('finds the sheets (else this passes on nothing)', () => {
    expect(defined.size).toBeGreaterThan(200);
    expect(reads.size).toBeGreaterThan(100);
    expect(defined.has('--ground')).toBe(true);
  });

  it('nothing reads a property that nothing defines', () => {
    const undefinedReads = [...reads]
      .filter(
        ([name]) =>
          !BY_LIBRARY.test(name) &&
          !defined.has(name) &&
          ![...defined].some((d) => d.endsWith('*') && name.startsWith(d.slice(0, -1))),
      )
      .map(
        ([name, at]) => `${name} (${at.slice(0, 2).join(', ')}${at.length > 2 ? `, +${at.length - 2}` : ''})`,
      );
    expect(undefinedReads, `read but never defined:\n${undefinedReads.join('\n')}`).toEqual([]);
  });
});

/* ---- Every legacy alias resolves ---------------------------------------- */

describe('every legacy alias resolves', () => {
  const legacy = stripComments(read('../../../packages/aperture/src/tokens/legacy.css'));
  const names = [...new Set([...legacy.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1] as string))];

  it('lists the aliases (else this passes on nothing)', () => {
    expect(names.length).toBeGreaterThan(20);
  });

  it.each(LOOKS)('$name', ({ look }) => {
    const t = tokensFor(look);
    const dead = names.filter((n) => !(t[n] ?? '').trim() || /var\(/.test(t[n] ?? ''));
    expect(dead).toEqual([]);
  });
});

/* ---- The eight themes (TT1) ---------------------------------------------- */

describe('the eight themes', () => {
  const NEW = LOOKS.filter(
    ({ look }) => 'look' in look && look.look && !['lime', 'basalt'].includes(look.look),
  );

  it('every theme in the contract has a token file, and every token file is a theme in the contract', () => {
    const files = readdirSync(here('../../../packages/aperture/src/looks/'))
      .filter((f) => f.endsWith('.css'))
      .map((f) => f.replace(/\.css$/, ''))
      .sort();
    const lazy = LOOK_LIST.filter((l) => !['lime', 'basalt'].includes(l.id))
      .map((l) => l.id)
      .sort();
    expect(files).toEqual(lazy);
    expect([...LAZY_LOOKS].sort()).toEqual(lazy);
    expect(LOOK_LIST).toHaveLength(8);
    expect(DAY_LOOKS).toHaveLength(4);
    expect(NIGHT_LOOKS).toHaveLength(4);
  });

  it.each(NEW)('$name: the theme is its own world, not a recolour of the default', ({ look }) => {
    const t = tokensFor(look);
    const base = tokensFor({ theme: look.theme });
    for (const n of ['--ground', '--surface', '--ink', '--hair', '--light-rgb', '--code-ground'])
      expect(t[n], n).not.toBe(base[n]);
  });

  it.each(NEW)('$name: signal, gold and status colours are not the ground', ({ look }) => {
    const t = tokensFor(look);
    const ground = parse(t['--ground']);
    for (const n of ['--signal', '--gold', '--saffron', '--ok', '--fail', '--warn', '--info'])
      expect(contrast(parse(t[n]), ground), n).toBeGreaterThan(2.5);
  });

  it('the swatch of every theme is its own ground, surface, ink and light', () => {
    for (const l of LOOK_LIST) {
      const t = tokensFor({ theme: l.world === 'day' ? 'light' : 'dark', look: l.id });
      const hex = (c: string) => c.toLowerCase();
      const light = t['--light-rgb'] ?? '';
      const asHex = (rgb: string) =>
        `#${rgb
          .split(' ')
          .map((v) => Number(v).toString(16).padStart(2, '0'))
          .join('')}`;
      const sw = LOOK_SWATCHES[l.id] ?? [];
      expect(hex(sw[0] ?? ''), `${l.id} ground`).toBe(hex(t['--ground'] ?? ''));
      expect(hex(sw[1] ?? ''), `${l.id} surface`).toBe(hex(t['--surface'] ?? ''));
      expect(hex(sw[2] ?? ''), `${l.id} ink`).toBe(hex(t['--ink'] ?? ''));
      // Basalt is lit by its violet lamp, the same value as its signal: --light-rgb "157 134 255".
      expect(hex(sw[3] ?? ''), `${l.id} light`).toBe(asHex(light));
    }
  });
});
