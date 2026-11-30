/**
 * ------------------------------------------------------------------
 *  Title    |  Size memory and morph to fit
 *  Ref      |  UR1 · runtime/sizeMemory.ts · runtime/fit.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A component's last real size survives a reload and is
 *           |  the shape of its skeleton, per display setup and per
 *           |  size class; a bad stored copy is an empty memory. Text
 *           |  narrows, then wraps, then truncates with a title;
 *           |  motion scales with the pane.
 *  How      |  reloadSizeMemory() drops what is in memory, so the next
 *           |  read comes from localStorage, as after a reload. The
 *           |  fit rule runs over a fake measure.
 * ------------------------------------------------------------------
 */

import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIT_RULES, type MotionSpec, paneMotion, planFit, scaleMotion } from '../src/runtime/fit';
import {
  forgetSizes,
  MAX_ENTRIES,
  recall,
  reloadSizeMemory,
  remember,
  SIZE_MEMORY_KEY,
  saveSizeMemory,
  useSizeMemory,
} from '../src/runtime/sizeMemory';

const LAPTOP_A = '2560x1600@2';
const PAIR = '2560x1600@2+3440x1440@1';

beforeEach(() => {
  localStorage.clear();
  forgetSizes();
  reloadSizeMemory();
});
afterEach(() => vi.useRealTimers());

describe('size memory', () => {
  it('survives a reload, per display setup and per size class', () => {
    remember('runs.list', 'medium', { w: 600, h: 412.4, rows: 12 }, LAPTOP_A);
    remember('runs.list', 'slim', { w: 300, h: 820, rows: 12 }, LAPTOP_A);
    remember('runs.list', 'wide', { w: 1000, h: 300, rows: 12 }, PAIR);
    saveSizeMemory();
    reloadSizeMemory();
    expect(recall('runs.list', 'medium', LAPTOP_A)).toMatchObject({ w: 600, h: 412, rows: 12 });
    expect(recall('runs.list', 'slim', LAPTOP_A)?.h).toBe(820);
    expect(recall('runs.list', 'wide', PAIR)?.h).toBe(300);
    // The other setup has its own memory.
    expect(recall('runs.list', 'medium', PAIR)?.h).toBe(300);
    expect(recall('memory.panel', 'medium', LAPTOP_A)).toBeUndefined();
  });

  it('falls back to the most recent class when this one was never drawn', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    remember('tile', 'narrow', { w: 400, h: 200 }, LAPTOP_A);
    vi.setSystemTime(2_000);
    remember('tile', 'wide', { w: 1000, h: 150 }, LAPTOP_A);
    expect(recall('tile', 'vast', LAPTOP_A)?.h).toBe(150);
  });

  it('writes a second after the last change, keeps no empty box, and drops the oldest past the cap', () => {
    vi.useFakeTimers();
    vi.setSystemTime(5_000);
    remember('a', 'medium', { w: 0, h: 100 }, LAPTOP_A);
    remember('b', 'medium', { w: 10, h: 10 }, LAPTOP_A);
    expect(localStorage.getItem(SIZE_MEMORY_KEY)).toBeNull();
    vi.advanceTimersByTime(1_000);
    const kept = JSON.parse(localStorage.getItem(SIZE_MEMORY_KEY) ?? '{}');
    expect(Object.keys(kept)).toEqual([`${LAPTOP_A}|b`]);

    for (let i = 0; i < MAX_ENTRIES + 5; i++) {
      vi.setSystemTime(10_000 + i);
      remember(`c${i}`, 'medium', { w: 10, h: 10 }, LAPTOP_A);
    }
    saveSizeMemory();
    const all = Object.keys(JSON.parse(localStorage.getItem(SIZE_MEMORY_KEY) ?? '{}'));
    expect(all).toHaveLength(MAX_ENTRIES);
    expect(all).not.toContain(`${LAPTOP_A}|b`);
    expect(all).toContain(`${LAPTOP_A}|c${MAX_ENTRIES + 4}`);
  });

  it('reads a damaged copy as an empty memory, keeping what is sound', () => {
    localStorage.setItem(
      SIZE_MEMORY_KEY,
      JSON.stringify({
        [`${LAPTOP_A}|good`]: { medium: { w: 100, h: 50, at: 1 }, huge: { w: 1, h: 1, at: 1 } },
        [`${LAPTOP_A}|bad`]: { medium: { w: 'x', h: 50, at: 1 } },
        [`${LAPTOP_A}|neg`]: { slim: { w: -4, h: 50, at: 1 } },
      }),
    );
    reloadSizeMemory();
    expect(recall('good', 'medium', LAPTOP_A)?.h).toBe(50);
    expect(recall('bad', 'medium', LAPTOP_A)).toBeUndefined();
    expect(recall('neg', 'slim', LAPTOP_A)).toBeUndefined();
    localStorage.setItem(SIZE_MEMORY_KEY, '{not json');
    reloadSizeMemory();
    expect(recall('good', 'medium', LAPTOP_A)).toBeUndefined();
  });

  it('gives a skeleton the last real size of its component', () => {
    const rect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = () => ({ width: 640, height: 388 }) as DOMRect;
    function Panel({ real }: { real: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      const m = useSizeMemory('notes.panel', ref, { real, fallback: { h: 120 } });
      return real ? (
        <div ref={ref} data-testid="real">
          Notes
        </div>
      ) : (
        <div ref={ref} data-testid="skeleton" style={m.style} aria-busy="true" />
      );
    }
    try {
      // First time: nothing remembered, the fallback.
      const first = render(<Panel real={false} />);
      expect(first.getByTestId('skeleton').style.minHeight).toBe('120px');
      first.rerender(<Panel real />);
      act(() => undefined);
      saveSizeMemory();
      first.unmount();
      // After a reload, the skeleton is the size the panel last had.
      reloadSizeMemory();
      const again = render(<Panel real={false} />);
      expect(again.getByTestId('skeleton').style.minHeight).toBe('388px');
    } finally {
      HTMLElement.prototype.getBoundingClientRect = rect;
    }
  });
});

describe('text that fits: narrow, then wrap, then truncate', () => {
  /** Text that needs `need` width-axis units on one line at a given width; wraps into `lines` lines at `perLine`. */
  const measure = (need: number, perLine: number) => (wdth: number, lines: number) =>
    lines === 1 ? wdth <= need : Math.ceil((need * 1.8) / perLine) <= lines;

  it('narrows first, down to its floor, before it wraps', () => {
    expect(planFit('label', 100, () => true)).toEqual({ wdth: 100, lines: 1, stage: 'fits' });
    expect(planFit('label', 100, measure(93, 100))).toEqual({ wdth: 92, lines: 1, stage: 'narrowed' });
    expect(planFit('label', 100, measure(85, 100))).toEqual({ wdth: 85, lines: 1, stage: 'narrowed' });
    // Body text stops at 92.
    expect(planFit('body', 100, measure(88, 100)).stage).toBe('wrapped');
  });

  it('then wraps (two lines for a label, three for a title), then truncates with a title', () => {
    expect(planFit('label', 100, measure(70, 100))).toEqual({ wdth: 100, lines: 2, stage: 'wrapped' });
    expect(planFit('title', 100, measure(40, 30))).toEqual({ wdth: 100, lines: 3, stage: 'wrapped' });
    expect(planFit('label', 100, () => false)).toEqual({ wdth: 100, lines: 2, stage: 'truncated' });
    expect(planFit('title', 100, () => false)).toEqual({ wdth: 100, lines: 3, stage: 'truncated' });
    expect(FIT_RULES.body.lines).toBe(Number.POSITIVE_INFINITY);
    // One line only (a tab, a folded head): narrow, then truncate, never wrap.
    expect(planFit('line', 100, measure(90, 100))).toEqual({ wdth: 88, lines: 1, stage: 'narrowed' });
    expect(planFit('line', 100, measure(40, 100))).toEqual({ wdth: 100, lines: 1, stage: 'truncated' });
  });

  it('never sets text wider than the person chose, nor below the floor', () => {
    const tried: number[] = [];
    planFit('label', 80, (w, lines) => {
      if (lines === 1) tried.push(w);
      return false;
    });
    expect(tried).toEqual([80]);
  });
});

describe('motion scales with the pane', () => {
  const base = (): MotionSpec => ({ distance: 8, duration: 200 });

  it('travels 4 px when slim and 16 when vast, and takes a little longer in a big pane', () => {
    expect(scaleMotion(base(), 'slim')).toEqual({ distance: 4, duration: 170 });
    expect(scaleMotion(base(), 'medium')).toEqual({ distance: 8, duration: 200 });
    expect(scaleMotion(base(), 'vast')).toEqual({ distance: 16, duration: 230 });
  });

  it('scales only the time of an intent that does not travel', () => {
    expect(paneMotion('arrive', 'wide', base)).toEqual({ distance: 12, duration: 216 });
    expect(paneMotion('think', 'wide', () => ({ duration: 1000 }))).toEqual({ duration: 1080 });
  });
});
