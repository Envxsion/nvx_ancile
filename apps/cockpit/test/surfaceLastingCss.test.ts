/**
 * DI3f: the stylesheet of the schedule and memory cards keeps the family's rules where a test can hold it to them:
 * tokens only, no violet (the primary button is Aperture's), no shadow, nothing animates, higher contrast draws the
 * boxes stronger, a touch screen and the large-targets setting get finger-sized inputs, two lines that disagree stack
 * in a narrow tile, and long words never push the frame out.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '../src/styles/surfaces-lasting.css'), 'utf8');
const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map(
  (m) => [(m[1] as string).trim().replace(/\s+/g, ' '), (m[2] as string).trim()] as const,
);

describe('surfaces-lasting.css', () => {
  it('has no literal colour, font size or radius: tokens only', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?|oklch|color-mix)\(/);
    expect(css).not.toMatch(/font-size:\s*\d/);
    expect(css).not.toMatch(/border-radius:\s*\d/);
  });

  it('uses no violet, casts no shadow and animates nothing', () => {
    expect(css).not.toContain('var(--signal)');
    expect(rules.filter(([, body]) => /box-shadow|drop-shadow/.test(body))).toEqual([]);
    expect(css).not.toMatch(/@keyframes|animation:|transition:/);
  });

  it('draws the boxes in a stronger ink under higher contrast', () => {
    const joined = rules
      .filter(([s]) => s.includes(":root[data-contrast='high']"))
      .map(([s, b]) => `${s} { ${b} }`)
      .join('\n');
    expect(joined).toContain('.sf-lasting__line');
    expect(joined).toContain('.sf-lasting__try');
    expect(joined).toContain('var(--ink-2)');
  });

  it('gives a touch screen and the large-targets setting finger-sized inputs', () => {
    expect(css).toMatch(/@media \(pointer: coarse\) \{[^}]*\.sf-lasting \.sf-input[^}]*min-height: 44px/);
    expect(rules.find(([s]) => s === ":root[data-targets='large'] .sf-lasting .sf-input")?.[1]).toContain(
      'min-height: 44px',
    );
  });

  it('stacks two lines that disagree, and the facts, in a narrow tile', () => {
    expect(css).toMatch(/@container \(max-width: 420px\)/);
    expect(css).toMatch(/\.sf-diff \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  });

  it('never lets long words push the frame out', () => {
    for (const sel of ['.sf-lasting__line', '.sf-facts dd', '.sf-lasting__steps'])
      expect(rules.find(([s]) => s === sel)?.[1], sel).toMatch(/overflow-wrap: anywhere/);
    expect(rules.find(([s]) => s === '.sf-lasting')?.[1]).toContain('min-width: 0');
  });
});
