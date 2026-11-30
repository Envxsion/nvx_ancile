/**
 * 30 Nov: the bell's "9+" badge was cut at the top at every size, in a real browser. A 32 px icon button sits in the
 * 44 px title bar with 6 px above it, and the badge hung 5 px above its button: the button's own cut-corner clip
 * (clip-path cuts what lies outside the box) took the top of it, and the bar group's clip (3 px) took more. On a touch
 * screen the button is the bar's whole height, so the badge hung over the window's edge.
 *
 * jsdom has no layout, so this holds the arithmetic the stylesheets now promise: at any button height the badge
 * lies inside the bar, the button's clip is wide enough to let it through, and so is the group's.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..', '..', '..');
const button = readFileSync(join(root, 'packages', 'aperture', 'src', 'button.css'), 'utf8');
const shell = readFileSync(join(root, 'apps', 'cockpit', 'src', 'styles', 'shell.css'), 'utf8');

const num = (s: string | undefined) => Number(s);
const BADGE_RING = 2; // box-shadow: 0 0 0 2px var(--chrome)
const WIDEST_BADGE = 22; // "9+", measured at 21.4 px

/** `top: calc(var(--btn-h, 32px) / 2 - Npx)`: N. */
const hangOffset = num(
  /\.ap-btn__badge\s*\{[^}]*?top:\s*calc\(var\(--btn-h,\s*32px\)\s*\/\s*2\s*-\s*(\d+)px\)/.exec(button)?.[1],
);
const barHeight = num(/grid-template-rows:\s*(\d+)px/.exec(shell)?.[1]);
const clipMargin = num(
  /\.titlebar__actions \.ap-bar__flex\s*\{[^}]*?overflow-clip-margin:\s*(\d+)px/.exec(shell)?.[1],
);
const notch =
  /calc\(100% - (\d+)px\) 0,\s*calc\(100% - \1px\) -(\d+)px,\s*calc\(100% \+ (\d+)px\) -\2px/.exec(button);
const notchWidth = num(notch?.[1]);
const notchUp = num(notch?.[2]);
const notchRight = num(notch?.[3]);

/** The button's height: an icon button is 32 px at the least, and --ctl (44 on touch, 48 for large targets) when more. */
const heights = [32, 36, 40, 44, 48];

describe('the bell badge stays inside the bar', () => {
  it('the stylesheets say what this test reads', () => {
    expect(hangOffset).toBeGreaterThan(0);
    expect(barHeight).toBe(44);
    expect(clipMargin).toBeGreaterThan(0);
    expect(notchWidth).toBeGreaterThan(0);
  });

  for (const h of heights) {
    it(`over a ${h} px button: its top is inside the bar, and nothing cuts it`, () => {
      const top = h / 2 - hangOffset;
      const hang = Math.max(0, -top);
      const roomAbove = Math.max(0, (barHeight - h) / 2);
      // Hangs no further than the bar leaves above the button: never past the window's edge.
      expect(hang).toBeLessThanOrEqual(roomAbove);
      expect(roomAbove - hang + Math.max(0, top)).toBeGreaterThanOrEqual(0);
      // A button as tall as the bar has nothing above it: the badge is then inside the button.
      if (roomAbove === 0) expect(top).toBeGreaterThanOrEqual(0);
      // The button's own clip reaches high enough, and the group's too, counting the ring.
      expect(notchUp).toBeGreaterThanOrEqual(hang + BADGE_RING);
      expect(clipMargin).toBeGreaterThanOrEqual(hang + BADGE_RING);
    });
  }

  it("the button's clip reaches over the badge's width and the ring's edge on the right", () => {
    expect(notchWidth).toBeGreaterThanOrEqual(WIDEST_BADGE);
    expect(notchRight).toBeGreaterThanOrEqual(BADGE_RING);
  });

  it('the icon still steps in, so the number never sits on the drawing', () => {
    expect(button).toMatch(/\.ap-btn:has\(> \.ap-btn__badge\) > svg\s*\{\s*translate:\s*-2px 2px/);
  });

  it('only a button that carries a badge has the wider clip', () => {
    expect(button).toMatch(/\.ap-btn:has\(> \.ap-btn__badge\)\s*\{\s*--btn-h:[^}]*clip-path:\s*polygon/);
  });
});
