/**
 * DI3e: the stylesheet of the plan and changes surfaces keeps the family's rules where a test can hold it to them:
 * tokens only, violet only for the step in progress (live state) and focus, no shadow, nothing animates in CSS (a
 * marker changes colour and nothing moves at rest), higher contrast and forced colours draw every mark, a touch
 * screen gets finger-sized rows, a narrow tile reflows, and long words never push the frame out.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '../src/styles/surfaces-work.css'), 'utf8');

const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map(
  (m) => [(m[1] as string).trim().replace(/\s+/g, ' '), (m[2] as string).trim()] as const,
);

describe('surfaces-work.css', () => {
  it('has no literal colour, font size or radius: tokens only', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?|oklch)\(/);
    expect(css).not.toMatch(/font-size:\s*\d/);
    expect(css).not.toMatch(/border-radius:\s*\d+(?:px|rem|em)/); // a circle (50%) is a shape, not a radius
  });

  it('uses violet only for the step in progress (live state) and for focus', () => {
    const violet = rules.filter(([, body]) => body.includes('var(--signal)'));
    expect(violet.length).toBeGreaterThan(0);
    for (const [selector] of violet)
      expect(selector, `violet on ${selector}`).toMatch(/\[data-state='doing'\]|:focus-visible/);
  });

  it('casts no shadow and animates nothing in CSS', () => {
    expect(rules.filter(([, body]) => /box-shadow|drop-shadow/.test(body))).toEqual([]);
    expect(css).not.toMatch(/@keyframes|animation:|transition:/);
  });

  it('shows Skip on hover and focus and always where there is no hover', () => {
    expect(rules.find(([s]) => s === '.sf-plan__skip')?.[1]).toContain('opacity: 0');
    expect(css).toMatch(/\.sf-plan__step:focus-within \.sf-plan__skip/);
    expect(css).toMatch(/@media \(hover: none\) \{\s*\.sf-plan__skip \{\s*opacity: 1/);
  });

  it('draws every line stronger under higher contrast and every mark under forced colours', () => {
    const joined = rules
      .filter(([s]) => s.includes(":root[data-contrast='high']"))
      .map(([s, b]) => `${s} { ${b} }`)
      .join('\n');
    for (const part of ['.sf-chg__files', '.sf-chg__file', '.sf-chg__ask', '.sf-plan__mark'])
      expect(joined, part).toContain(part);
    expect(css).toMatch(/@media \(forced-colors: active\)/);
    expect(css).toContain('CanvasText');
  });

  it('gives a touch screen finger-sized rows and reflows in a narrow tile', () => {
    expect(css).toMatch(/@media \(pointer: coarse\) \{[^}]*\.sf-chg__row[^}]*min-height: 44px/);
    expect(css).toMatch(/:root\[data-targets='large'\] \.sf-chg__row/);
    expect(css.match(/@container \(max-width: 360px\)/g)?.length).toBe(2);
  });

  it('never lets long words push the frame out', () => {
    for (const sel of [
      '.sf-plan__title',
      '.sf-plan__note, .sf-plan__said',
      '.sf-plan__files li',
      '.sf-chg__path',
      '.sf-chg__ask',
    ])
      expect(rules.find(([s]) => s === sel)?.[1], sel).toMatch(/overflow-wrap: anywhere/);
    expect(rules.find(([s]) => s === '.sf-plan')?.[1]).toContain('min-width: 0');
    expect(rules.find(([s]) => s === '.sf-chg')?.[1]).toContain('min-width: 0');
  });

  it('keeps text at 13px or more except meta: nothing here sets a smaller size than the tokens', () => {
    for (const [selector, body] of rules) {
      const m = /font-size:\s*(var\(--[a-z-]+\))/.exec(body);
      if (m) expect(['var(--t-ui)', 'var(--t-meta)'], selector).toContain(m[1]);
    }
  });
});
