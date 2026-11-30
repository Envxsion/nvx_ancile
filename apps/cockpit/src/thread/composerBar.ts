/**
 * ------------------------------------------------------------------
 *  Title    |  Composer bar fit
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Decide how the composer's toolbar fits its width: chips
 *           |  with their whole label, a short label, or the icon
 *           |  alone; whether the Attach, Image and Compare keys have
 *           |  room for their word; and whether the key hint does.
 *  How      |  A ResizeObserver on the composer measures its width;
 *           |  composerBar() turns width and chip count into a fit,
 *           |  and the component only re-renders when the fit changes.
 *           |  CSS shows the matching label (composer.css, data-bar and
 *           |  data-words).
 *  Note     |  Labels never truncate mid-word: a chip that does not
 *           |  fit drops to the next step instead. What is left after
 *           |  the chips at their whole size goes first to the words
 *           |  on the tool keys (a bare icon is a guess), then to the
 *           |  hint; each is read from that one number, so neither can
 *           |  come back as the bar narrows. With no room for the word
 *           |  an icon keeps its name in a tooltip and for a screen
 *           |  reader. The hint moves into the Send button's tooltip
 *           |  when it is hidden.
 * ------------------------------------------------------------------
 */

import { type RefObject, useLayoutEffect, useState } from 'react';

export type BarFit = 'full' | 'short' | 'icon';
export interface BarLayout {
  fit: BarFit;
  /** Attach, Image and Compare say what they do in a word beside the icon. */
  words: boolean;
  /** The "Enter to send" line has room beside the chips. */
  hint: boolean;
}

/** Send, three 32 px tool keys (attach, image, compare), the bar's gaps and the composer's padding. */
const FIXED = 36 + 3 * 34 + 40;
/** A chip's width at each step, generous so a long model name still fits. */
const CHIP: Record<BarFit, number> = { full: 172, short: 108, icon: 44 };
/** What the three words add to the three bare keys: "Attach", "Image" and "Compare", with their padding. */
const WORDS = 170;
const HINT = 230;

/** How the bar fits `width` CSS pixels with `chips` chips on it. 0 means not measured yet. */
export function composerBar(width: number, chips: number): BarLayout {
  if (width <= 0) return { fit: 'full', words: true, hint: true };
  const room = width - FIXED;
  const n = Math.max(0, chips);
  const fit: BarFit = room >= n * CHIP.full ? 'full' : room >= n * CHIP.short ? 'short' : 'icon';
  // Read from the room the whole-size chips leave, so a step down in the chips never gives it back.
  const spare = room - n * CHIP.full;
  return { fit, words: spare >= WORDS, hint: spare - WORDS >= HINT };
}

/**
 * A model's name, short: no vendor in front ("anthropic/", "Claude "),
 * no release date at the end, at most two words. Whole words only.
 */
export function shortModelName(name: string): string {
  let s = name.trim();
  if (/^default model$/i.test(s)) return 'Default';
  s = s.slice(s.lastIndexOf('/') + 1);
  s = s.replace(/[-@_ ]?\d{8}$/, '').replace(/^claude[- ]/i, '');
  const words = s.split(/\s+/).filter(Boolean);
  return (words.length > 2 ? words.slice(0, 2).join(' ') : words.join(' ')) || name;
}

/** The bar's fit for the element in `ref`, updated as it resizes. */
export function useComposerBar(ref: RefObject<HTMLElement | null>, chips: number): BarLayout {
  const [layout, setLayout] = useState<BarLayout>(() => composerBar(0, chips));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = (width: number) =>
      setLayout((was) => {
        const next = composerBar(width, chips);
        return next.fit === was.fit && next.hint === was.hint && next.words === was.words ? was : next;
      });
    apply(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box) apply(box.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, chips]);
  return layout;
}
