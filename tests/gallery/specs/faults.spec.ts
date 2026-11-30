/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: the checker can fail
 *  Ref      |  LI1 · docs/testing.md (States gallery, Self-test)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  A layout check that finds nothing must not pass by
 *           |  being blind. testbed/gallery/faults/ holds one
 *           |  deliberately broken component for each rule, a clean
 *           |  one, and a reasoned opt-out. Each is measured, and the
 *           |  rule it is built to break must be reported; the clean
 *           |  one must report nothing; the opt-out must be counted
 *           |  and not reported.
 *  How      |  These tests fail the Playwright run themselves (they
 *           |  are not judged against the baseline). Fault stories
 *           |  are left out of every other spec.
 * ------------------------------------------------------------------
 */

import { expect, test } from '@playwright/test';
import { WINDOW_HEIGHT } from '../../../apps/cockpit/testbed/gallery/dims';
import type { CellSpec } from '../../../apps/cockpit/testbed/gallery/harness';
import { isFault, loadManifest } from '../lib/manifest';
import { cellKey, measure, openGallery, play, show } from '../lib/pass';

// The self-test runs with the whole matrix, or when `--only faults` asks for it.
const wanted = !process.env.GALLERY_ONLY || process.env.GALLERY_ONLY.split(',').includes('faults');
// GALLERY_SELFTEST_BLIND=spill,tap makes the checker blind to those rules, to show the self-test fails without them.
const blind = (process.env.GALLERY_SELFTEST_BLIND ?? '').split(',').filter(Boolean);
const ALL = [
  'spill',
  'clip',
  'overlap',
  'hscroll',
  'onscreen',
  'text-size',
  'focus',
  'tap',
  'backdrop',
  'truncated',
  'hover-only',
  'scroll-chain',
  'cursor',
  'voice',
  'voice-case',
];
// Rules measured across two states or two worlds are proved by checklist.spec.ts, not by one cell.
const ACROSS = ['theme-flash', 'shift'];
const stories = wanted ? loadManifest({ all: true }).filter((s) => isFault(s.id)) : [];

if (wanted)
  test('there are fault stories to run', () => {
    expect(stories.length, 'testbed/gallery/faults/*.stories.tsx').toBeGreaterThanOrEqual(10);
  });

for (const story of stories)
  for (const st of story.states) {
    if (st.na || st.expect?.rules?.some((r) => ACROSS.includes(r))) continue;
    test(`${story.id} / ${st.name}`, async ({ page }, info) => {
      await page.setViewportSize({ width: 1400, height: WINDOW_HEIGHT });
      await openGallery(page);
      const cell: CellSpec = st.stage
        ? { kind: 'stage', at: st.stage.at[0] ?? 'tl', width: st.stage.width, fill: st.stage.fill }
        : { kind: 'tile', w: 240 };
      await show(page, { id: story.id, state: st.name, data: 'normal', world: 'night', cells: [cell] });
      if (st.play.length) await play(page, page.locator(`[data-cell="${cellKey(cell)}"]`), st.play);
      const [res] = await measure(page, {
        info: { ...st, storyId: story.id },
        data: 'normal',
        variant: 'selftest',
        worlds: ['night'],
        cells: [cell],
        windowWidth: 1400,
        engine: info.project.name,
        shots: false,
        walk: !blind.includes('focus'),
        ...(blind.length ? { only: ALL.filter((r) => !blind.includes(r)) } : {}),
      });
      const rules = new Set(res?.faults.map((f) => f.rule));
      const want = st.expect?.rules ?? [];
      const list = [...rules].join(', ') || 'nothing';
      for (const rule of want)
        expect(
          rules.has(rule),
          `${story.id} / ${st.name} should be reported under "${rule}"; it reported ${list}`,
        ).toBe(true);
      if (want.length === 0)
        expect(
          res?.faults ?? [],
          `${story.id} / ${st.name} is meant to be clean; it reported ${list}: ${res?.faults.map((f) => f.message).join(' | ')}`,
        ).toEqual([]);
      if (st.expect?.optedOut) expect(res?.optOuts.length ?? 0, 'the opt-out is counted').toBeGreaterThan(0);
      expect(res?.harness ?? [], 'a fault story should not trip the harness').toEqual([]);
    });
  }
