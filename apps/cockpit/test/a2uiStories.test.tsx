/**
 * XP7a: the gallery's stories for A2UI from outside draw in the normal and the hard data sets, and each state the
 * story names is there: a card list with images, a booking form, a part not drawn, a field held back, hostile text,
 * a surface over a cap as text, from a file, an MCP server and an agent, high contrast and Still.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import stories from '../src/surfaces/a2ui/A2uiSurface.stories';
import { hardOrNormal } from '../testbed/gallery/ctx';
import { isNa } from '../testbed/gallery/types';

afterEach(cleanup);

const ctx = (data: 'normal' | 'hard') =>
  hardOrNormal(data, { api: () => undefined, query: () => undefined, ago: () => '2026-11-24T00:00:00Z' });

describe('surfaces.a2ui stories', () => {
  it('names the states a person can meet', () => {
    expect(Object.keys(stories.states)).toEqual(
      expect.arrayContaining([
        'card-list',
        'booking-form',
        'text-and-layout',
        'not-drawn',
        'secret-held-back',
        'hostile-text',
        'over-a-cap',
        'from-an-mcp-server',
        'from-an-agent',
        'high-contrast',
        'reduced-motion',
      ]),
    );
  });

  for (const data of ['normal', 'hard'] as const)
    it(`draws every state in the ${data} data set`, () => {
      for (const [name, state] of Object.entries(stories.states)) {
        if (isNa(state)) continue;
        const { container, unmount } = render(<div>{state.render(ctx(data))}</div>);
        expect(container.querySelector('figure.sf'), `${name} (${data})`).not.toBeNull();
        unmount();
      }
    }, 60_000);

  it('the states say what they are about', () => {
    const text = (name: string) => {
      const s = stories.states[name];
      if (!s || isNa(s)) throw new Error(`${name} missing`);
      const r = render(<div>{s.render(ctx('normal'))}</div>);
      const t = r.container.textContent ?? '';
      r.unmount();
      return t;
    };
    expect(text('not-drawn')).toContain('Part of this came in a form NVX Ancile does not draw yet.');
    expect(text('secret-held-back')).toContain('never draws a field that asks for a password');
    expect(text('hostile-text')).toContain('<script>alert(1)</script>');
    expect(text('over-a-cap')).toMatch(/larger than NVX Ancile draws/);
    expect(text('from-an-mcp-server')).toContain('From Bookings');
    expect(text('from-an-agent')).toContain('From Travel planner');
    expect(text('card-list')).toContain('From a file you opened');
  });
});
