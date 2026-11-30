/**
 * DI3a: the surfaces' stylesheet keeps the family's rules where a test can hold it to them: tokens only, violet
 * only for focus and the option you picked, no shadow (a surface is not a raised layer), nothing animates in CSS
 * (a preview plays through the Web Animations API and not at all in Reduced motion), higher contrast draws every
 * line in a stronger ink, and a touch screen gets finger-sized rows.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '../src/styles/surfaces.css'), 'utf8');

/** Every rule as [selector, body]. */
const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map(
  (m) => [(m[1] as string).trim().replace(/\s+/g, ' '), (m[2] as string).trim()] as const,
);

describe('surfaces.css', () => {
  it('has no literal colour, font size or radius: tokens only', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?|oklch|color-mix)\(/);
    expect(css).not.toMatch(/font-size:\s*\d/);
    expect(css).not.toMatch(/border-radius:\s*\d/);
  });

  it('uses violet only for focus and the option you picked', () => {
    const violet = rules.filter(([, body]) => body.includes('var(--signal)'));
    expect(violet.length).toBeGreaterThan(0);
    for (const [selector] of violet)
      expect(selector, `violet on ${selector}`).toMatch(/\[data-picked\]|:focus-visible/);
  });

  it('casts no shadow: a surface is not a raised layer', () => {
    expect(rules.filter(([, body]) => /box-shadow|drop-shadow/.test(body))).toEqual([]);
  });

  it('animates nothing in CSS: the one motion is a preview, played by hand and never under Reduced motion', () => {
    expect(css).not.toMatch(/@keyframes|animation:|transition:/);
  });

  it('draws every line in a stronger ink under higher contrast', () => {
    const joined = rules
      .filter(([s]) => s.includes(":root[data-contrast='high']"))
      .map(([s, b]) => `${s} { ${b} }`)
      .join('\n');
    for (const part of ['.sf', '.sf-option', '.sf-input', '.sf-pv', '.sf-table th'])
      expect(joined, part).toContain(part);
    expect(joined).toContain('var(--ink-2)');
  });

  it('gives a touch screen finger-sized rows, and drops previews under their option in a narrow tile', () => {
    expect(css).toMatch(/@media \(pointer: coarse\) \{[^}]*\.sf-option[^}]*min-height: 44px/);
    expect(css).toMatch(/@container \(max-width: 420px\)/);
  });

  it('never lets long words push the frame out', () => {
    for (const sel of ['.sf__ask', '.sf-option__label', '.sf-option__note', '.sf-table th, .sf-table td'])
      expect(rules.find(([s]) => s === sel)?.[1], sel).toMatch(/overflow-wrap: anywhere/);
    expect(rules.find(([s]) => s === '.sf')?.[1]).toContain('min-width: 0');
  });
});
