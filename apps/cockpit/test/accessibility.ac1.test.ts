/**
 * ------------------------------------------------------------------
 *  Title    |  AC1 accessibility
 *  Ref      |  AC1 · aperture/access.css, prefs.css
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A test per setting (readable font, letter spacing, colour
 *           |  vision, contrast from the system), the forced-colours rules
 *           |  that keep glass, focus rings, status shapes and the mark
 *           |  visible, and a shape for every status.
 *  How      |  Reads the CSS the way contrast.test.ts does. Behaviour in a
 *           |  real browser is the gallery's forced-colours and
 *           |  colour-vision stories (testbed/gallery).
 * ------------------------------------------------------------------
 */
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveLook } from '@nvx/aperture';
import { entryById, Preferences } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lookOf } from '../src/state/prefs';
import { APERTURE, read, STYLES, stripComments } from './tokenCss';

const attrsOf = (acc: object, app: object = {}) =>
  resolveLook(lookOf(Preferences.parse({ accessibility: acc, appearance: app }))).attrs;

function media(matches: (q: string) => boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: matches(q),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}
afterEach(() => vi.unstubAllGlobals());

describe('each AC1 setting has one home, in Accessibility', () => {
  it.each([
    'accessibility.contrast',
    'accessibility.readableFont',
    'accessibility.letterSpacing',
    'accessibility.colourVision',
  ])('%s', (id) => {
    const e = entryById(id);
    expect(e?.group).toBe('accessibility');
    expect(e?.control.kind).not.toBe('custom');
  });
});

describe('readable font', () => {
  it('is off by default and puts Atkinson Hyperlegible on the document when on', () => {
    expect(attrsOf({}).font).toBe('archivo');
    expect(attrsOf({ readableFont: true }).font).toBe('readable');
    // It wins over the system font choice, because the person asked for this one.
    expect(attrsOf({ readableFont: true }, { font: 'system' }).font).toBe('readable');
  });

  it('is bundled (OFL) and named by one rule that only data-font=readable sets', () => {
    const tokens = stripComments(read(`${APERTURE}tokens.css`));
    expect(tokens).toMatch(/font-family: 'Atkinson Hyperlegible';[^}]*atkinson-hyperlegible-400\.woff2/);
    expect(tokens).toMatch(/font-family: 'Atkinson Hyperlegible';[^}]*atkinson-hyperlegible-700\.woff2/);
    const prefs = stripComments(read(`${APERTURE}prefs.css`));
    expect(prefs).toMatch(/:root\[data-font='readable'\]\s*\{[^}]*Atkinson Hyperlegible/);
    // Lazy: nothing outside that rule names the face, and the face is not preloaded.
    const uses = [...prefs.matchAll(/Atkinson Hyperlegible/g)].length;
    expect(uses).toBe(2);
    expect(read('../index.html')).not.toMatch(/atkinson/i);
    expect(read(`${APERTURE}fonts/LICENSE.txt`)).toMatch(/Atkinson Hyperlegible/);
  });

  it('leaves code in its own font', () => {
    const prefs = stripComments(read(`${APERTURE}prefs.css`));
    const block = prefs.match(/:root\[data-font='readable'\]\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(block).not.toMatch(/--font-mono/);
  });
});

describe('letter spacing', () => {
  it('becomes data-track and widens body text', () => {
    expect(attrsOf({}).track).toBe('standard');
    expect(attrsOf({ letterSpacing: 'wide' }).track).toBe('wide');
    expect(attrsOf({ letterSpacing: 'wider' }).track).toBe('wider');
    const prefs = stripComments(read(`${APERTURE}prefs.css`));
    expect(prefs).toMatch(/:root\[data-track='wide'\]\s*\{[^}]*--track: 0\.05em/);
    expect(prefs).toMatch(/:root\[data-track='wider'\]\s*\{[^}]*--track: 0\.12em/);
    expect(prefs).toMatch(/data-track='wide'\] body[^{]*\{[^}]*letter-spacing: var\(--track\)/);
  });
});

describe('colour vision', () => {
  it('becomes data-vision, and Standard leaves the colours alone', () => {
    expect(attrsOf({}).vision).toBe('standard');
    expect(attrsOf({ vision: 'red-green' }).vision).toBe('red-green');
    expect(attrsOf({ vision: 'blue-yellow' }).vision).toBe('blue-yellow');
  });

  it('remaps the status colours and the chart series in both worlds', () => {
    const prefs = stripComments(read(`${APERTURE}prefs.css`));
    for (const v of ['red-green', 'blue-yellow'])
      for (const w of ['dark', 'light']) {
        const block = prefs.match(
          new RegExp(`:root\\[data-vision='${v}'\\]\\[data-theme='${w}'\\]\\s*\\{([^}]*)\\}`),
        )?.[1];
        expect(block, `${v} ${w}`).toBeTruthy();
        for (const t of ['ok', 'fail', 'warn', 'info'])
          expect(block, `${v} ${w} --${t}`).toMatch(new RegExp(`--${t}: #[0-9a-f]{6};\\s*--${t}-rgb:`));
        for (const n of [1, 2, 3, 4]) expect(block).toContain(`--series-${n}:`);
      }
  });

  it('reaches the Usage chart and its legend, and the code colours', () => {
    const usage = stripComments(read(`${STYLES}usage.css`));
    expect(usage).not.toMatch(/var\(--s-(chalk|azure|cyan|jade)\)/);
    for (const n of [1, 2, 3, 4]) expect(usage).toContain(`var(--series-${n})`);
    const access = stripComments(read(`${APERTURE}access.css`));
    expect(access).toMatch(
      /data-vision='red-green'\],\s*:root\[data-vision='blue-yellow'\]\s*\{[^}]*--c-kw: var\(--series-1\)/,
    );
  });
});

describe('more contrast', () => {
  it('System follows the computer: more contrast is High contrast', () => {
    media((q) => q.includes('prefers-contrast: more'));
    expect(attrsOf({}, { contrast: 'system' }).contrast).toBe('high');
    // A fixed choice is never overridden by the system.
    expect(attrsOf({}, { contrast: 'standard' }).contrast).toBe('standard');
  });

  it('System with the computer asking for nothing is Standard', () => {
    media(() => false);
    expect(attrsOf({}, { contrast: 'system' }).contrast).toBe('standard');
    expect(attrsOf({}, { contrast: 'high' }).contrast).toBe('high');
  });

  it('has a stand-in for the first paint, before a look is written', () => {
    const access = stripComments(read(`${APERTURE}access.css`));
    expect(access).toMatch(/@media \(prefers-contrast: more\)\s*\{\s*:root:not\(\[data-contrast\]\)/);
  });
});

describe('forced colours', () => {
  const access = stripComments(read(`${APERTURE}access.css`));
  const forced = access.slice(access.indexOf('@media (forced-colors: active)'));

  it('draws every focus ring in Highlight, even where a component turned its outline off', () => {
    expect(forced).toMatch(
      /:focus-visible\s*\{[^}]*outline-style: solid !important[^}]*outline-color: Highlight !important/,
    );
  });

  it('keeps glass, edges and the focus ring of a tile (already there)', () => {
    expect(forced).toMatch(/\.slab__edge\s*\{[^}]*CanvasText/);
    expect(forced).toMatch(/\.slab__face:focus-visible/);
  });

  it('shows the mark as a static outline: no motion, no gold, the core a ring', () => {
    expect(forced).toMatch(/\.ancile-mark,\s*\.ancile-mark__part\s*\{[^}]*animation: none !important/);
    expect(forced).toMatch(/\.ancile-mark \.glint\s*\{\s*display: none !important/);
    expect(forced).toMatch(
      /\.ancile-mark \.core circle:not\(\.glint\)\s*\{[^}]*fill: none[^}]*stroke: CanvasText/,
    );
  });

  it('keeps a shape and a system colour on status dots, meters and the chart', () => {
    for (const sel of ['.dot', '.u-meter', '.u-chart__bar', '.u-break__swatch'])
      expect(forced, sel).toContain(sel);
    expect(forced).toMatch(
      /\.u-meter\[data-tone='high'\] \.u-meter__fill\s*\{[^}]*repeating-linear-gradient/,
    );
  });

  it('stops custom CSS from switching the system colours off: only named surfaces keep forced-color-adjust: none', () => {
    expect(forced).toMatch(/html \*,[^{]*\{\s*forced-color-adjust: auto !important/);
    const sheets = [
      ...readdirSync(fileURLToPath(new URL(STYLES, import.meta.url)))
        .filter((f) => f.endsWith('.css'))
        .map((f) => [f, STYLES + f] as const),
      ['pro.css', `${APERTURE}pro.css`] as const,
    ];
    for (const [file, path] of sheets) {
      const css = stripComments(read(path));
      for (const m of css.matchAll(/([^{}]+)\{[^{}]*forced-color-adjust:\s*none/g)) {
        const sel = m[1]?.trim().split('\n').pop() ?? '';
        // Each is either the pdf text layer, a gilt fill, or inside the forced-colours block itself.
        expect(
          /textLayer|pro-gilt-fill|pro-gilt-progress|slab__face|\.dot|\.u-|\.flive__dot|\.cc-live__dot/.test(
            sel,
          ),
          `${file}: ${sel} turns forced colours off but is not named in access.css`,
        ).toBe(true);
      }
    }
    expect(forced).toMatch(/html \.slab__face,\s*html \.textLayer,\s*html \.pro-gilt-fill/);
  });
});

describe('a status is a shape as well as a colour', () => {
  const base = stripComments(read(`${STYLES}base.css`));
  const shapeOf = (status: string) => {
    const re = new RegExp(`\\.dot\\[data-status='${status}'\\]\\s*\\{([^}]*)\\}`);
    const body = base.match(re)?.[1] ?? '';
    const clip = body.match(/clip-path:\s*([^;]+);/)?.[1];
    if (clip) return `clip:${clip}`;
    if (/radial-gradient/.test(body)) return 'thick-ring';
    if (/inset 0 0 0 1\.5px/.test(body)) return 'thin-ring';
    return 'disc';
  };

  it('gives ok, degraded, down, restarting and idle five different shapes', () => {
    const shapes = ['ok', 'degraded', 'down', 'restarting', 'idle'].map(shapeOf);
    expect(new Set(shapes).size).toBe(5);
    expect(shapeOf('ok')).toBe('disc');
    expect(shapeOf('degraded')).toContain('--shape-triangle');
    expect(shapeOf('down')).toContain('--shape-diamond');
  });

  it('marks a meter near the line and over it with a pattern or a notch, and the chart engines with fills', () => {
    const usage = stripComments(read(`${STYLES}usage.css`));
    expect(usage).toMatch(/data-tone='high'\] \.u-meter__fill\s*\{[^}]*repeating-linear-gradient/);
    expect(usage).toMatch(/data-tone='over'\] \.u-meter__fill\s*\{[^}]*inset -3px/);
    expect(usage).toContain('url(#u-pat-cc)');
    expect(usage).toContain('url(#u-pat-lab)');
  });

  it('draws the patterns the chart refers to', () => {
    const view = read('../src/usage/UsageView.tsx');
    expect(view).toContain('id="u-pat-cc"');
    expect(view).toContain('id="u-pat-lab"');
  });
});
