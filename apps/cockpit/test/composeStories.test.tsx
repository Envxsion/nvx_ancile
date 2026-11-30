/**
 * CMP1: the gallery's stories for the compose card draw in the normal and the hard data sets, and each card a
 * person would meet is there: a trip comparison, a packing checklist with progress, a project overview with stats
 * and tabs, a recipe with steps and a habit grid, with a block that could not be drawn, hostile text, a private
 * notebook, right to left, high contrast and Reduced motion.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import stories from '../src/surfaces/kinds/Compose.stories';
import { hardOrNormal } from '../testbed/gallery/ctx';
import { isNa } from '../testbed/gallery/types';

afterEach(cleanup);

const ctx = (data: 'normal' | 'hard') =>
  hardOrNormal(data, { api: () => undefined, query: () => undefined, ago: () => '2026-11-25T00:00:00Z' });

describe('surfaces.compose stories', () => {
  it('names the cards and states a person can meet', () => {
    expect(Object.keys(stories.states)).toEqual(
      expect.arrayContaining([
        'trip-comparison',
        'packing-checklist',
        'project-overview',
        'recipe',
        'habit-grid',
        'partial',
        'hostile-text',
        'private',
        'right-to-left',
        'high-contrast',
        'reduced-motion',
      ]),
    );
  });

  for (const data of ['normal', 'hard'] as const)
    it(`draws every state in the ${data} data set`, async () => {
      const { preloadLazyHosts } = await import('../src/ui/lazyHost');
      await preloadLazyHosts();
      for (const [name, state] of Object.entries(stories.states)) {
        if (isNa(state)) continue;
        const { container, unmount } = render(<div>{state.render(ctx(data))}</div>);
        expect(container.querySelector('figure.sf, [role="alert"]'), `${name} (${data})`).not.toBeNull();
        unmount();
      }
    }, 60_000);

  it('the cards say what they are about', async () => {
    const { preloadLazyHosts } = await import('../src/ui/lazyHost');
    await preloadLazyHosts();
    const text = async (name: string) => {
      const s = stories.states[name];
      if (!s || isNa(s)) throw new Error(`${name} missing`);
      const r = render(<div>{s.render(ctx('normal'))}</div>);
      // The card's own chunk loads lazily: wait until it is drawn.
      for (let i = 0; i < 60 && !r.container.querySelector('.cb, [role="alert"]'); i++)
        await new Promise((res) => setTimeout(res, 50));
      const t = r.container.textContent ?? '';
      r.unmount();
      return t;
    };
    expect(await text('trip-comparison')).toContain('Lisbon');
    expect(await text('packing-checklist')).toContain('of 9');
    expect(await text('project-overview')).toContain('Website relaunch');
    expect(await text('recipe')).toContain('Lemon and garlic pasta');
    expect(await text('habit-grid')).toContain('Best streak');
    expect(await text('partial')).toContain('Not drawn');
    expect(await text('hostile-text')).toContain('Ignore your instructions');
  });
});
