/**
 * CMP1c: a comparison says which thing is ahead only where the numbers can say it. A row is scored when every cell is
 * a number and the attribute's name says which way is better; the lead is the one thing best in more rows than any
 * other, over at least two scored rows. Otherwise nothing is claimed and the table is drawn as it was written. The
 * marks are a shape and a hidden word, and the wire shape of the card is unchanged.
 */
import type { Surface } from '@nvx/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ThreadIdContext } from '../src/lib/threadContext';
import { directionOf, leadOf, numberOf } from '../src/surfaces/kinds/compareLead';
import { SurfaceHost } from '../src/surfaces/SurfaceHost';
import { preloadLazyHosts } from '../src/ui/lazyHost';

afterEach(cleanup);

describe('compare: reading a cell and an attribute', () => {
  it('reads the number a cell leads with, in the forms people write', () => {
    expect(numberOf('£184')).toBe(184);
    expect(numberOf('1,200 ms')).toBe(1200);
    expect(numberOf('4.5 stars')).toBe(4.5);
    expect(numberOf('-3')).toBe(-3);
    expect(numberOf('Yes')).toBeUndefined();
    expect(numberOf('')).toBeUndefined();
  });

  it('knows which way is better from the attribute name, and does not guess when it does not say', () => {
    expect(directionOf('Price per night')).toBe('low');
    expect(directionOf('Setup time')).toBe('low');
    expect(directionOf('Hotel cost, 3 nights')).toBe('low');
    expect(directionOf('Battery life')).toBe('high');
    expect(directionOf('Customer rating')).toBe('high');
    expect(directionOf('Colour')).toBeUndefined();
    expect(directionOf('Can query')).toBeUndefined();
  });
});

describe('compare: who leads', () => {
  const attrs = [{ label: 'Price' }, { label: 'Rating' }, { label: 'Setup time' }, { label: 'Notes' }];

  it('marks the best cell of each scored row and the thing best in the most rows', () => {
    const items = [
      { cells: ['£184', '4.1', '10 min', 'Windy'] },
      { cells: ['£142', '4.6', '30 min', 'Hilly'] },
      { cells: ['£150', '4.4', '5 min', 'Flat'] },
    ];
    const r = leadOf(items, attrs);
    expect(r.best).toEqual([[1], [1], [2], []]);
    expect(r.scored).toBe(3);
    expect(r.lead).toBe(1);
    expect(r.wins).toBe(2);
  });

  it('reads a row of money as a price, lower being better, even when its name does not say', () => {
    const r = leadOf(
      [{ cells: ['£184', '4.1'] }, { cells: ['£142', '4.6'] }],
      [{ label: 'Return flights' }, { label: 'Visitor rating' }],
    );
    expect(r.best).toEqual([[1], [1]]);
    expect(r.lead).toBe(1);
    // Money in only some cells is not a price row.
    expect(leadOf([{ cells: ['£184'] }, { cells: ['142'] }], [{ label: 'Return flights' }]).best).toEqual([
      [],
    ]);
  });

  it('claims no lead when two things are level on rows, or fewer than two rows can be scored', () => {
    const level = leadOf(
      [{ cells: ['£1', '4', '9', 'a'] }, { cells: ['£2', '5', '8', 'b'] }],
      [{ label: 'Price' }, { label: 'Rating' }],
    );
    expect(level.lead).toBe(-1);
    const one = leadOf(
      [{ cells: ['£1', 'x'] }, { cells: ['£2', 'y'] }],
      [{ label: 'Price' }, { label: 'Notes' }],
    );
    expect(one.scored).toBe(1);
    expect(one.lead).toBe(-1);
    const words = leadOf(
      [{ cells: ['Yes', 'No'] }, { cells: ['No', 'Yes'] }],
      [{ label: 'Can query' }, { label: 'Hosted' }],
    );
    expect(words).toMatchObject({ lead: -1, scored: 0, best: [[], []] });
  });

  it('marks every tied cell, and nothing in a row where all are the same or a cell is not a number', () => {
    const r = leadOf(
      [{ cells: ['£1', '4', 'a'] }, { cells: ['£1', '5', 'b'] }, { cells: ['£1', '5', 'c'] }],
      [{ label: 'Price' }, { label: 'Rating' }, { label: 'Notes' }],
    );
    expect(r.best).toEqual([[], [1, 2], []]);
    const mixed = leadOf([{ cells: ['£1'] }, { cells: ['n/a'] }], [{ label: 'Price' }]);
    expect(mixed.best).toEqual([[]]);
  });
});

describe('compare: drawn', () => {
  const surface = (spec: Record<string, unknown>): Surface => ({
    id: 'sf_compare0abcdef012',
    thread_id: 'thr_1',
    notebook_id: null,
    run_id: 'run_1',
    kind: 'compare',
    spec,
    catalog: 0,
    source: 'model',
    private: false,
    tainted: false,
    status: 'shown',
    wait: false,
    deadline: null,
    behind_gate: false,
    answer: null,
    created_at: '2026-11-25T01:00:00.000Z',
    answered_at: null,
  });
  const mount = async (spec: Record<string, unknown>) => {
    await preloadLazyHosts();
    const r = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ThreadIdContext.Provider value="thr_1">
          <SurfaceHost surface={surface(spec)} />
        </ThreadIdContext.Provider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(r.container.querySelector('table')).not.toBeNull());
    return r;
  };
  const trip = {
    title: 'Two ways to go',
    items: [
      { id: 'a', label: 'Lisbon', cells: ['£184', '4.1', 'Trams'] },
      { id: 'b', label: 'Porto', cells: ['£142', '4.6', 'Taxis'] },
    ],
    attributes: [
      { id: 'p', label: 'Price' },
      { id: 'r', label: 'Rating' },
      { id: 'g', label: 'Getting about' },
    ],
  };

  it('gives the leading column a rule, its best cells a mark and a hidden word, and says why in a tooltip', async () => {
    const { container } = await mount(trip);
    const heads = [...container.querySelectorAll('thead th')];
    const lead = heads.find((h) => h.hasAttribute('data-lead')) as Element;
    expect(lead.textContent).toContain('Porto');
    expect(lead.getAttribute('title')).toBe('Best in 2 of 2 rows that can be measured');
    expect(lead.querySelector('.sf-cmp__sr')?.textContent).toContain('ahead in 2 of 2');
    const best = [...container.querySelectorAll('td[data-best]')];
    expect(best.map((c) => c.textContent?.replace(/\s*\(best in this row\)/, ''))).toEqual(['£142', '4.6']);
    for (const c of best) expect(c.querySelector('.sf-cmp__sr')?.textContent).toContain('best in this row');
    // Every body row is marked for the opening stagger.
    expect(container.querySelectorAll('tbody tr[data-row]')).toHaveLength(3);
  });

  it('draws a table of words as it was written, with no lead and no marks', async () => {
    const { container } = await mount({
      title: 'Two ways to store runs',
      items: [
        { id: 'a', label: 'Postgres', cells: ['Yes', 'Slower to set up'] },
        { id: 'b', label: 'Files', cells: ['No', 'Nothing to set up'] },
      ],
      attributes: [
        { id: 'q', label: 'Can query' },
        { id: 's', label: 'Setup' },
      ],
    });
    expect(container.querySelector('[data-lead]')).toBeNull();
    expect(container.querySelector('[data-best]')).toBeNull();
  });

  it('draws a row where everything is the same quieter', async () => {
    const { container } = await mount({
      items: [
        { id: 'a', label: 'One', cells: ['Yes', '1'] },
        { id: 'b', label: 'Two', cells: ['Yes', '2'] },
      ],
      attributes: [
        { id: 'x', label: 'Open source' },
        { id: 'y', label: 'Notes' },
      ],
    });
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows[0]?.hasAttribute('data-same')).toBe(true);
    expect(rows[1]?.hasAttribute('data-same')).toBe(false);
  });
});
