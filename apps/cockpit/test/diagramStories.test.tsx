/**
 * DI1: the gallery's stories for the diagram viewer draw, in the normal and the hard data sets, and each state
 * the story names is there: a small diagram, one folded by group, every kind, a live link, right to left, a
 * failing check, one that could not be read, high contrast and reduced motion.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import stories from '../src/diagrams/DiagramView.stories';
import { hardOrNormal } from '../testbed/gallery/ctx';
import { isNa } from '../testbed/gallery/types';

const ctx = (data: 'normal' | 'hard') =>
  hardOrNormal(data, { api: () => undefined, query: () => undefined, ago: () => '2026-11-22T00:00:00Z' });

describe('diagrams.view stories', () => {
  it('names the states a person can meet', () => {
    expect(Object.keys(stories.states)).toEqual(
      expect.arrayContaining([
        'small',
        'large-folded',
        'kinds',
        'live-link',
        'right-to-left',
        'nudged',
        'high-contrast',
        'reduced-motion',
        'error',
        'offline',
      ]),
    );
  });

  for (const data of ['normal', 'hard'] as const)
    it(`draws every state in the ${data} data set`, async () => {
      for (const [name, state] of Object.entries(stories.states)) {
        if (isNa(state)) continue;
        const { container, unmount } = render(<div>{state.render(ctx(data))}</div>);
        await screen.findAllByRole('figure').catch(() => undefined);
        expect(container.querySelector('figure.dgm'), `${name} (${data})`).not.toBeNull();
        unmount();
      }
    }, 60_000);

  it('shows the exact problems for the failing check', () => {
    const state = stories.states.error;
    if (!state || isNa(state)) throw new Error('error state missing');
    render(<div>{state.render(ctx('normal'))}</div>);
    expect(screen.getByRole('alert')).toHaveTextContent('did not pass its checks');
    expect(screen.getByText(/no node has that id/)).toBeInTheDocument();
    expect(screen.getByText(/60 character label/)).toBeInTheDocument();
  });

  it('puts the page in high contrast and in reduced motion only while those states are drawn', async () => {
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
