/**
 * DI1: the viewer's stylesheet keeps the family's rules where a test can hold it to them: tokens only, violet
 * only for the node you picked, focus and a live link, nothing moves in Reduced motion, higher contrast
 * draws every line in full ink, and only the detail card (a raised layer) casts a shadow.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '../src/styles/diagrams.css'), 'utf8');

/** Every rule as [selector, body]. */
const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map(
  (m) => [(m[1] as string).trim().replace(/\s+/g, ' '), (m[2] as string).trim()] as const,
);

describe('diagrams.css', () => {
  it('has no literal colour, font size or radius: tokens only', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?|oklch|color-mix)\(/);
    expect(css).not.toMatch(/font-size:\s*\d/);
    expect(css).not.toMatch(/border-radius:\s*\d/);
  });

  it('uses violet only for the node you picked, focus and a link whose run is live', () => {
    const violet = rules.filter(([, body]) => body.includes('var(--signal)'));
    expect(violet.length).toBeGreaterThan(0);
    for (const [selector] of violet)
      expect(selector, `violet on ${selector}`).toMatch(/\[data-selected\]|:focus-visible|\[data-live\]/);
  });

  it('stops the one thing that moves in Reduced motion', () => {
    const live = rules.find(([s]) => s === '.dgm__link[data-live] path');
    expect(live?.[1]).toContain('animation: dgm-flow');
    const stopped = rules.find(([s]) =>
      s.includes(":root[data-motion='reduced'] .dgm__link[data-live] path"),
    );
    expect(stopped?.[1]).toContain('animation: none');
  });

  it('draws every line in full ink under higher contrast', () => {
    const high = rules.filter(([s]) => s.includes(":root[data-contrast='high']"));
    const joined = high.map(([s, b]) => `${s} { ${b} }`).join('\n');
    for (const part of ['.dgm__box', '.dgm__link path', '.dgm__head', '.dgm__glyph path'])
      expect(joined, part).toContain(part);
    expect(joined).toContain('var(--ink)');
  });

  it('casts a shadow only on the detail card, a raised layer', () => {
    const shadowed = rules.filter(([, body]) => /box-shadow|drop-shadow/.test(body));
    expect(shadowed.map(([s]) => s)).toEqual(['.dgm__card']);
  });

  it('keeps the controls out of the way until hover or focus, and always on a touch screen', () => {
    expect(css).toMatch(/\.dgm__bar \{[^}]*opacity: 0/);
    expect(css).toMatch(/\.dgm:hover \.dgm__bar,\s*\.dgm:focus-within \.dgm__bar \{[^}]*opacity: 1/);
    expect(css).toMatch(/@media \(hover: none\) \{\s*\.dgm__bar \{\s*opacity: 1/);
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.dgm__btn \{\s*min-width: 44px/);
  });
});
