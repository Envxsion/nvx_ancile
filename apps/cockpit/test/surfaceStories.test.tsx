/**
 * DI3a: the gallery's stories for the surface host draw, in the normal and the hard data sets, and each state the
 * story names is there: a question that waits, with previews, a slider, many picks, right to left, answered, timed
 * out, dismissed, behind an approval, a form, a comparison, an action card, a failing check, one that is gone, high
 * contrast and Still. Only the failing-check story is allowed to say "did not pass".
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import stories from '../src/surfaces/SurfaceHost.stories';
import { hardOrNormal } from '../testbed/gallery/ctx';
import { isNa } from '../testbed/gallery/types';

afterEach(() => cleanup());

const ctx = (data: 'normal' | 'hard') =>
  hardOrNormal(data, { api: () => undefined, query: () => undefined, ago: () => '2026-11-23T00:00:00Z' });

describe('surfaces.host stories', () => {
  it('names the states a person can meet', () => {
    expect(Object.keys(stories.states)).toEqual(
      expect.arrayContaining([
        'waiting',
        'with-slider',
        'pick-many',
        'every-preview',
        'right-to-left',
        'answered',
        'timed-out',
        'dismissed',
        'behind-approval',
        'form',
        'compare',
        'action',
        'high-contrast',
        'reduced-motion',
        'error',
        'offline',
        'loading',
      ]),
    );
  });

  for (const data of ['normal', 'hard'] as const)
    it(`draws every state in the ${data} data set, and only the failing one fails its checks`, () => {
      for (const [name, state] of Object.entries(stories.states)) {
        if (isNa(state)) continue;
        const { container, unmount } = render(<div>{state.render(ctx(data))}</div>);
        expect(container.querySelector('figure.sf'), `${name} (${data})`).not.toBeNull();
        const failed = container.querySelector('figure.sf[data-state="failed"]') !== null;
        expect(failed, `${name} (${data}) failed its checks`).toBe(name === 'error');
        unmount();
      }
    }, 60_000);

  it('shows the exact problem for the failing check', () => {
    const state = stories.states.error;
    if (!state || isNa(state)) throw new Error('error state missing');
    render(<div>{state.render(ctx('normal'))}</div>);
    expect(screen.getByRole('alert')).toHaveTextContent('did not pass its checks');
    expect(screen.getByText(/needs 2 to \d+/)).toBeInTheDocument();
  });

  it('puts the page in high contrast and in reduced motion only while those states are drawn', () => {
    for (const [state, attr, value] of [
      ['high-contrast', 'data-contrast', 'high'],
      ['reduced-motion', 'data-motion', 'reduced'],
    ] as const) {
      const s = stories.states[state];
      if (!s || isNa(s)) throw new Error(`${state} missing`);
      const { unmount } = render(<div>{s.render(ctx('normal'))}</div>);
      expect(document.documentElement.getAttribute(attr)).toBe(value);
      unmount();
      expect(document.documentElement.getAttribute(attr)).toBeNull();
    }
  });
});
