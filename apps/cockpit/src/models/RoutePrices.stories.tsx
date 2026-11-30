/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: routes and prices
 *  Ref      |  LI1 · roadmap W4, GW2, PV5 · docs/testing.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Three routes, a pin, a name no longer listed, a price from your list.
 *  How      |  A story over the pure view, so it needs no Core. The
 *           |  hard data brings long names and ids to measure.
 * ------------------------------------------------------------------
 */

import type { RouteTable } from '@nvx/contracts/gateways';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { RouteTableView } from './RoutePrices';

const noop = () => undefined;

/* ---- routes and prices ---------------------------------------------------- */

const route = (
  o: Partial<RouteTable['models'][number]['routes'][number]> & { via: string; slug: string },
) => ({
  model_id: `${o.via}/${o.slug.replace('/', '__')}`,
  via_name: o.via === 'openrouter' ? 'OpenRouter' : o.via === 'hopscotch' ? 'Hopscotch' : 'OpenAI',
  gateway: o.via !== 'openai',
  price: { input_per_mtok: 0.15, output_per_mtok: 0.6 },
  origin: 'gateway' as const,
  fee_pct: 0,
  effective: { input_per_mtok: 0.15, output_per_mtok: 0.6 },
  check: 'live' as const,
  checked_at: '2026-11-02T00:00:00.000Z',
  failing: false,
  new_route: false,
  ready: true,
  ...o,
});

function table(
  c: StoryCtx,
  o: { pinned?: boolean; missing?: boolean; yours?: boolean; failing?: boolean; one?: boolean } = {},
): RouteTable {
  const name = c.hard ? c.str.model : 'GPT OSS 120B';
  const routes = [
    route({
      via: 'hopscotch',
      slug: 'groq/gpt-oss-120b',
      check: o.missing ? 'missing' : 'live',
      ...(o.yours && { origin: 'your_list' as const }),
    }),
    route({ via: 'openrouter', slug: 'openai/gpt-oss-120b', ...(o.failing && { failing: true }) }),
    route({
      via: 'openai',
      slug: 'gpt-oss-120b',
      check: 'unchecked',
      checked_at: null,
      price: { input_per_mtok: 0.2, output_per_mtok: 0.8 },
      effective: { input_per_mtok: 0.2, output_per_mtok: 0.8 },
      origin: 'provider',
      fee_pct: 0,
    }),
  ];
  const kept = o.one ? routes.slice(2) : routes;
  return {
    at: '2026-11-02T00:00:00.000Z',
    gateways: [
      {
        id: 'hopscotch',
        name: 'Hopscotch',
        fee_pct: 0,
        fee_note: 'Provider list prices with no markup.',
        fee_confirmed: true,
        fee_basis: 'none' as const,
        fee_help:
          "Hopscotch charges each provider's list price. A platform fee is added when you buy credit, and it is 0% today.",
        fee_checked: '2026-11-02',
        has_key: true,
        checked_at: '2026-11-02T00:00:00.000Z',
      },
      {
        id: 'openrouter',
        name: 'OpenRouter',
        fee_pct: 5.5,
        fee_note: 'A fee on buying credits.',
        fee_confirmed: true,
        fee_basis: 'credits' as const,
        fee_help:
          'On the Standard plan, buying credits costs 5.5%, with a $0.80 minimum. It is not added to each call.',
        fee_checked: '2026-11-02',
        has_key: true,
        checked_at: '2026-11-02T00:00:00.000Z',
      },
    ],
    models: [
      {
        canonical: 'openai/gpt-oss-120b',
        name,
        routes: kept,
        chosen: o.failing ? (kept[2]?.model_id ?? null) : (kept[0]?.model_id ?? null),
        pinned: o.pinned ? (kept[2]?.model_id ?? null) : null,
      },
    ],
  };
}

const routes = (t: RouteTable) => (
  <div style={{ padding: 8, maxWidth: 760 }}>
    <RouteTableView table={t} onPin={noop} />
  </div>
);

export default defineStories({
  id: 'models.route-prices',
  title: 'Routes and prices',
  minTile: [360, 700],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'medium' },
  states: {
    loading: na('The fold draws a skeleton while Core answers; the table itself is drawn from data.'),
    empty: (c) => routes({ at: '2026-11-02T00:00:00.000Z', gateways: [], models: [] }),
    error: na('A failed read is the shared load-failed block, drawn by the fold, not by the table.'),
    partial: (c) => routes(table(c, { missing: true })),
    cancelled: na('Pinning a route applies at once; there is nothing in flight to cancel.'),
    offline: na('Offline shows the last table with the connection banner above it, not a different table.'),
    private: na(
      'Gateways count as cloud for a private notebook; the table shows prices, not notebook rules.',
    ),
    noKey: (c) =>
      routes({
        ...table(c),
        gateways: table(c).gateways.map((g) => ({ ...g, has_key: false, checked_at: null })),
        models: table(c).models.map((m) => ({
          ...m,
          routes: m.routes.map((r) => ({
            ...r,
            ready: false,
            check: 'unchecked' as const,
            checked_at: null,
          })),
          chosen: null,
        })),
      }),
    overBudget: na('Prices are shown the same whatever the budget; limits are set elsewhere.'),
    modelUnavailable: (c) => routes(table(c, { failing: true })),

    threeRoutes: (c) => routes(table(c)),
    pinned: (c) => routes(table(c, { pinned: true })),
    nameNoLongerListed: (c) => routes(table(c, { missing: true })),
    fromYourList: (c) => routes(table(c, { yours: true })),
    singleRoute: (c) => routes(table(c, { one: true })),
  },
});
