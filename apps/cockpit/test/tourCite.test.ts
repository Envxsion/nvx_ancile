/**
 * The "Check a citation" tour (PX3 item 5): hovering any citation number
 * counts, the card sits beside the number and never over it, and a step
 * that waits for you leaves the screen sharp.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Box, placeCard } from '../src/help/tourBox';
import { cite } from '../src/help/tours/cite';

const css = readFileSync(resolve(process.cwd(), 'src/styles/kit.css'), 'utf8');
const overlay = readFileSync(resolve(process.cwd(), 'src/help/TourOverlay.tsx'), 'utf8');
const citations = readFileSync(resolve(process.cwd(), 'src/thread/Citations.tsx'), 'utf8');

describe('Check a citation', () => {
  it('counts a hover over any citation number, and a click too', () => {
    expect(cite.steps[0]?.waitFor).toBe('citation-seen');
    // The hover card and the click both say a citation was seen.
    expect(citations).toMatch(/onOpenChange=\{\(o\) => o && tourEvent\('citation-seen'\)\}/);
    expect(citations.match(/tourEvent\('citation-seen'\)/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('puts its card beside the number, never over it, whatever the room', () => {
    const num: Box = { x: 400, y: 300, w: 22, h: 20 };
    for (const vh of [900, 420, 330]) {
      const pos = placeCard({ targets: [num], side: cite.steps[0]?.placement, w: 320, h: 170, vw: 1200, vh });
      const card = { x: pos.left, y: pos.top, w: 320, h: 170 };
      const hit =
        Math.min(card.x + card.w, num.x + num.w) > Math.max(card.x, num.x) &&
        Math.min(card.y + card.h, num.y + num.h) > Math.max(card.y, num.y);
      expect(hit).toBe(false);
    }
  });

  it('does not open its card above the number, where the passage opens', () => {
    expect(cite.steps[0]?.placement).not.toBe('top');
  });

  it('leaves the screen sharp while it waits for you to act', () => {
    expect(overlay).toMatch(/data-open=\{step\.waitFor \|\| step\.until \? '' : undefined\}/);
    expect(css).toMatch(/\.tour__spot\[data-open\] \{\s*box-shadow:\s*0 0 0 2px/);
    expect(css.match(/\.tour__spot\[data-open\] \{[^}]*9999px/)).toBeNull();
  });
});
