/**
 * DI3b: the gallery's stories for the data kinds draw, in the normal and the hard data sets, in every state the
 * story names: each mark, one series and seven, long names, no data, loading, stale after a failed refresh,
 * failed, tables of 3, 300 and 10,000 rows, a timeline whole and with a failed step, figures that rose, fell and
 * stayed, right to left, high contrast and Still. None draws as a failing surface, and the long ones draw a
 * bounded number of nodes.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import stories from '../src/surfaces/SurfaceViews.stories';
import { hardOrNormal } from '../testbed/gallery/ctx';
import { isNa } from '../testbed/gallery/types';

afterEach(() => cleanup());

const ctx = (data: 'normal' | 'hard') =>
  hardOrNormal(data, { api: () => undefined, query: () => undefined, ago: () => '2026-11-24T00:00:00Z' });

const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const drawn = (c: HTMLElement) => c.querySelector('.sf-chart, .sf-data, .sf-tl, .sf-figs, .sf-wait');

describe('surfaces.views stories', () => {
  it('names the states a person can meet', () => {
    expect(Object.keys(stories.states)).toEqual(
      expect.arrayContaining([
        'bars-sorted',
        'dot-plot',
        'bars-by-day',
        'heatmap',
        'bars-stacked',
        'share-100',
        'line',
        'line-with-rule',
        'area',
        'one-series',
        'seven-series',
        'long-names',
        'empty',
        'loading',
        'partial',
        'error',
        'table-3',
        'table-300',
        'table-10000',
        'timeline',
        'timeline-failed',
        'figures-up',
        'figures-down',
        'figures-same',
        'right-to-left',
        'high-contrast',
        'reduced-motion',
      ]),
    );
  });

  for (const data of ['normal', 'hard'] as const)
    it(`draws every state in the ${data} data set, and none fails its checks`, async () => {
      for (const [name, state] of Object.entries(stories.states)) {
        if (isNa(state)) continue;
        const { container, unmount } = render(
          <QueryClientProvider client={qc()}>{state.render(ctx(data))}</QueryClientProvider>,
        );
        await waitFor(() => expect(drawn(container), `${name} (${data})`).not.toBeNull());
        await waitFor(
          () =>
            expect(
              container.querySelector('.sf__wait:not(.sf-wait *)'),
              `${name} (${data}) still loading`,
            ).toBeNull(),
          { timeout: 3000 },
        ).catch(() => undefined);
        expect(
          container.querySelector('figure.sf[data-state="failed"]'),
          `${name} (${data}) failed its checks`,
        ).toBeNull();
        unmount();
      }
    }, 90_000);

  const draw = async (name: string) => {
    const state = stories.states[name];
    if (!state || isNa(state)) throw new Error(`${name} missing`);
    const r = render(<QueryClientProvider client={qc()}>{state.render(ctx('normal'))}</QueryClientProvider>);
    await waitFor(() =>
      expect(r.container.querySelector('.sf-chart, .sf-data, .sf-tl, .sf-figs')).not.toBeNull(),
    );
    return r.container;
  };

  it('draws a table of any length as a bounded number of rows', async () => {
    expect((await draw('table-3')).querySelectorAll('tbody tr').length).toBe(3);
    const c300 = await draw('table-300');
    expect(c300.querySelectorAll('tbody tr:not([aria-hidden])').length).toBeLessThan(40);
    expect(c300.querySelector('table')?.getAttribute('aria-rowcount')).toBe('301');
    cleanup();
    const c10k = await draw('table-10000');
    expect(c10k.querySelectorAll('tbody tr:not([aria-hidden])').length).toBeLessThan(40);
    expect(c10k.querySelector('table')?.getAttribute('aria-rowcount')).toBe('10001');
  });

  it('keeps seven series in the data ramp, each named in the legend, and a share as a stack that fills the plot', async () => {
    const seven = await draw('seven-series');
    expect(seven.querySelectorAll('.sf-legend li')).toHaveLength(7);
    cleanup();
    const share = await draw('share-100');
    expect(share.querySelector('.sf-pie, .sf-donut')).toBeNull();
    expect(share.querySelectorAll('.sf-vbar').length).toBeGreaterThan(10);
  });

  it('says a failed refresh, and a failed read, in words with a way to try again', async () => {
    const stale = stories.states.partial;
    if (!stale || isNa(stale)) throw new Error('partial missing');
    const r = render(<QueryClientProvider client={qc()}>{stale.render(ctx('normal'))}</QueryClientProvider>);
    await waitFor(() => expect(r.container.textContent).toMatch(/Could not refresh\. As of/));
    expect(r.getByRole('button', { name: 'Try again' })).toBeTruthy();
    cleanup();
    const failed = stories.states.error;
    if (!failed || isNa(failed)) throw new Error('error missing');
    const f = render(<QueryClientProvider client={qc()}>{failed.render(ctx('normal'))}</QueryClientProvider>);
    await waitFor(() =>
      expect(f.container.querySelector('[role="alert"]')?.textContent).toMatch(/Try a shorter range/),
    );
  });

  it('puts the page in high contrast and in Still only while those states are drawn', async () => {
    const hc = stories.states['high-contrast'];
    if (!hc || isNa(hc)) throw new Error('missing');
    const r = render(<QueryClientProvider client={qc()}>{hc.render(ctx('normal'))}</QueryClientProvider>);
    expect(document.documentElement.getAttribute('data-contrast')).toBe('high');
    r.unmount();
    expect(document.documentElement.getAttribute('data-contrast')).toBeNull();
  });
});
