/**
 * VB1: the surfaces' motion stylesheet keeps the family's rules: tokens only, nothing animates by itself (every
 * movement is played by surfaces/motion.ts), colour changes ride the Respond intent's time, the press dip is
 * travel and so is off in Reduced motion, Still and Performance, and those forms key on Ancile's own setting and
 * never on the operating system's media query.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '../src/styles/surfaces-motion.css'), 'utf8');
const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');

describe('surfaces-motion.css', () => {
  it('has no literal colour, size, radius or time: tokens and the intent variables only', () => {
    expect(bare).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(bare).not.toMatch(/\b(?:rgba?|hsla?)\(/);
    expect(bare).not.toMatch(/font-size:\s*\d|border-radius:\s*\d/);
    for (const m of bare.matchAll(/(\d+)ms/g)) {
      const at = bare.slice(Math.max(0, (m.index ?? 0) - 24), m.index);
      expect(at, `a time that is not a fallback: ${m[0]}`).toMatch(/var\(--mi-[a-z-]+,\s*$/);
    }
  });

  it('animates nothing by itself and casts no shadow', () => {
    expect(bare).not.toMatch(/@keyframes|animation:|box-shadow|drop-shadow/);
  });

  it('never keys on the operating system: Reduced motion is Ancile’s own setting', () => {
    expect(bare).not.toMatch(/prefers-reduced-motion/);
    // data-motion resolves to 'reduced' or 'full' only (motion.ts); the 'still' value was never set (25 Nov).
    expect(bare).toMatch(/\[data-motion='reduced'\]/);
    expect(bare).not.toMatch(/\[data-motion='still'\]/);
  });

  it('gives the press dip only to full motion outside Performance', () => {
    const dip = [...bare.matchAll(/([^{}]+)\{([^{}]*scale\([^{}]*)\}/g)];
    expect(dip.length).toBeGreaterThan(0);
    for (const [, sel] of dip) {
      expect(sel).toContain(":not([data-motion='reduced'])");
      expect(sel).toContain(":not([data-fid='performance'])");
    }
  });

  it('transitions only colour and opacity, plus the dip’s transform', () => {
    for (const m of bare.matchAll(/transition:([^;]*);/g)) {
      // Commas inside var(...) belong to the variable's fallback, not to the list of properties.
      const props = (m[1] ?? '')
        .replace(/var\([^)]*\)/g, 'var')
        .split(',')
        .map((p) => p.trim().split(/\s+/)[0])
        .filter((p) => p && p !== 'none');
      for (const p of props)
        expect(['background-color', 'border-color', 'opacity', 'transform']).toContain(p);
    }
  });

  it('says where a mark grows from', () => {
    expect(bare).toMatch(/\.sf-hbars__bar\s*\{[^}]*transform-origin: 0 50%/);
    expect(bare).toMatch(/\.sf-vbar\s*\{[^}]*transform-origin: 50% 100%/);
  });
});
