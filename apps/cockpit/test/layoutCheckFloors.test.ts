/**
 * What the layout check found outside the shell (25 Nov, every size, both worlds): text under its floor, targets
 * under 24 px, a control shown only on hover, a spinner that spills, text cut with no title. Each is a rule of the
 * stylesheet or a line of markup; this test reads them, so a change that undoes one fails here before the gallery.
 * The floors are the layout check's (docs/testing.md, States gallery): text 13 px, meta 12 px, badges 11 px,
 * targets 24 px.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APERTURE, here, read, STYLES, stripComments } from './tokenCss';

/** The declarations of the first rule whose selector list holds exactly `selector`. */
function rule(css: string, selector: string): string {
  const text = stripComments(css);
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const list = (m[1] ?? '').split(',').map((s) => s.trim());
    if (list.includes(selector) && list.length === 1) return m[2] ?? '';
  }
  throw new Error(`No rule for ${selector}`);
}
const prop = (decls: string, name: string): string | undefined =>
  new RegExp(`(^|[;\\s])${name}:\\s*([^;]+);`).exec(decls)?.[2]?.trim();

const tokens = read(`${APERTURE}tokens.css`);
const px = (token: string) => Number(new RegExp(`${token}:\\s*([\\d.]+)px`).exec(tokens)?.[1]);

describe('the type floors the layout check holds (13 px text, 12 px meta, 11 px badges)', () => {
  it('has the tokens the fixes name at those sizes', () => {
    expect(px('--t-small')).toBe(13);
    expect(px('--t-meta')).toBe(12);
    expect(px('--t-badge')).toBe(11);
  });

  const sheets: Record<string, string> = {
    'receipt.css': read(`${STYLES}receipt.css`),
    'models.css': read(`${STYLES}models.css`),
  };

  it.each([
    ['receipt.css', '.rc-strip', '--t-small'],
    ['receipt.css', '.rc-badge', '--t-badge'],
    ['receipt.css', '.rc__h', '--t-small'],
    ['receipt.css', '.rc-table thead th', '--t-small'],
    ['models.css', '.mu-group__title', '--t-small'],
    ['models.css', '.mu-tier__label', '--t-small'],
    ['models.css', '.model-company__name', '--t-small'],
    ['models.css', '.mu-row__done', '--t-small'],
  ])('%s: %s is drawn at %s', (file, selector, token) => {
    // The last rule for a selector wins; .mu-row__done also has a shared rule above its own.
    const text = stripComments(sheets[file] ?? '');
    const re = new RegExp(
      `(?<=^|\\})\\s*${selector.replace(/[.\s]/g, (c) => (c === '.' ? '\\.' : '\\s+'))}\\s*\\{([^{}]*)\\}`,
      'g',
    );
    const decls = [...text.matchAll(re)].map((m) => m[1] ?? '');
    expect(decls.length, selector).toBeGreaterThan(0);
    const sizes = decls.map((d) => prop(d, 'font-size')).filter(Boolean);
    expect(sizes.at(-1), selector).toBe(`var(${token})`);
  });
});

describe('targets of at least 24 px', () => {
  it('the receipt strip, the older-models summary and the switch', () => {
    expect(prop(rule(read(`${STYLES}receipt.css`), '.rc-strip'), 'min-height')).toBe('24px');
    const older = rule(read(`${STYLES}models.css`), '.model-older__summary');
    expect(prop(older, 'min-height')).toBe('24px');
    const sw = rule(read(`${APERTURE}toggle.css`), '.ap-switch');
    expect(prop(sw, 'height')).toBe('max(24px, var(--ctl, 24px))');
  });
});

describe('what hides until hover is shown to the keyboard too', () => {
  it('the actions of a list row show whenever focus is inside them, whatever the row around them is', () => {
    const css = stripComments(read(`${APERTURE}list.css`));
    const reveal = /([^{}]*)\{\s*opacity:\s*1;\s*\}/g;
    const selectors = [...css.matchAll(reveal)].map((m) => m[1] ?? '').join(',');
    expect(selectors).toContain('.ap-row:focus-within .ap-row__actions');
    expect(selectors).toContain('.ap-row__actions:focus-within');
  });
});

describe('a spinner and a cut line', () => {
  it('the turning spinner has room for its corners, so it never spills left of its row', () => {
    const spin = rule(read(`${STYLES}claudecode.css`), '.cc-spin');
    expect(Number.parseFloat(prop(spin, 'margin') ?? '0')).toBeGreaterThanOrEqual(3);
    expect(prop(spin, 'flex')).toBe('none');
  });

  it("a flow card's model list, cut with an ellipsis, says all of itself in a title", () => {
    const source = readFileSync(here('../src/flows/FlowsPage.tsx'), 'utf8');
    expect(source).toMatch(/className="fcard__models" title=\{/);
  });
});
