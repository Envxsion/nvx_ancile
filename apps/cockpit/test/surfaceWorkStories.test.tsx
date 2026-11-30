/**
 * DI3e: the gallery's stories for the plan and changes surfaces draw, in the normal and the hard data sets, with each
 * state a person can meet: a plan not started, in progress with files, with a step skipped by you or failed, folded
 * when finished, stopped, left by the run, replaced; the changes still writing, ready in their own folder, with files
 * also changed in the project, with a branch to choose, with Merge waiting, ready in place, merged, kept, discarded,
 * undone, nothing, gone; high contrast and Still. Nothing is read from Core, and none of them fails its checks.
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import changes from '../src/surfaces/kinds/Changes.stories';
import plan from '../src/surfaces/kinds/Plan.stories';
import { hardOrNormal } from '../testbed/gallery/ctx';
import { isNa } from '../testbed/gallery/types';

afterEach(() => cleanup());

const ctx = (data: 'normal' | 'hard') =>
  hardOrNormal(data, { api: () => undefined, query: () => undefined, ago: () => '2026-11-24T00:00:00Z' });

const kinds = [
  {
    name: 'plan',
    stories: plan,
    body: '.sf-plan',
    own: [
      'working',
      'many-files',
      'skipped-by-you',
      'failed-step',
      'finished',
      'stopped',
      'abandoned',
      'replaced',
      'twelve-steps',
    ],
  },
  {
    name: 'changes',
    stories: changes,
    body: '.sf-chg',
    own: [
      'working',
      'ready-own-folder',
      'ready-overlap',
      'choose-branch',
      'merge-waits',
      'ready-in-place',
      'merged',
      'kept',
      'discarded',
      'undone',
      'many-files',
    ],
  },
] as const;

for (const k of kinds)
  describe(`surfaces.${k.name} stories`, () => {
    it('names the states a person can meet, and the ten standard ones', () => {
      expect(Object.keys(k.stories.states)).toEqual(
        expect.arrayContaining([
          ...k.own,
          'loading',
          'empty',
          'error',
          'partial',
          'cancelled',
          'offline',
          'private',
          'high-contrast',
          'reduced-motion',
          'right-to-left',
        ]),
      );
    });

    for (const data of ['normal', 'hard'] as const)
      it(`draws every state in the ${data} data set, none failing its checks and none reading Core`, async () => {
        for (const [name, state] of Object.entries(k.stories.states)) {
          if (isNa(state)) continue;
          const { container, unmount } = render(<div>{state.render(ctx(data))}</div>);
          await waitFor(() => expect(container.querySelector(k.body), `${name} (${data})`).not.toBeNull(), {
            timeout: 4000,
          });
          expect(
            container.querySelector('figure.sf[data-state="failed"]'),
            `${name} (${data}) failed its checks`,
          ).toBeNull();
          unmount();
        }
      }, 60_000);

    it('puts the page in high contrast and in reduced motion only while those states are drawn', () => {
      for (const [state, attr, value] of [
        ['high-contrast', 'data-contrast', 'high'],
        ['reduced-motion', 'data-motion', 'reduced'],
      ] as const) {
        const s = k.stories.states[state];
        if (!s || isNa(s)) throw new Error(`${state} missing`);
        const { unmount } = render(<div>{s.render(ctx('normal'))}</div>);
        expect(document.documentElement.getAttribute(attr)).toBe(value);
        unmount();
        expect(document.documentElement.getAttribute(attr)).toBeNull();
      }
    });
  });
