/**
 * ------------------------------------------------------------------
 *  Title    |  Your own model lists, and every route priced
 *  Ref      |  roadmap GW2, PV5 · src/gateways.ts
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Each edge case the rows name: bad JSON (with where),
 *           |  duplicate ids, prices missing, plus the route order:
 *           |  cheapest effective price with each gateway's fee, a
 *           |  pinned route, a failing route skipped, a down route's
 *           |  failover said once, and a new route explored at a
 *           |  small share.
 *  How      |  Pure functions on literal inputs.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import {
  effectivePrice,
  isTrustedOrigin,
  ModelListReport,
  type ModelRoute,
  NEW_ROUTE_SHARE,
  nextRoute,
  parseModelList,
  pickRoute,
  rankRoutes,
} from '../src/gateways';

const list = (data: unknown[]) => JSON.stringify({ data });

describe('parseModelList (GW2)', () => {
  it('reads an OpenRouter-style list, converting per-token prices to per million', () => {
    const r = parseModelList(
      list([
        {
          id: 'acme/fast-1',
          name: 'Fast 1',
          context_length: 131072,
          pricing: { prompt: '0.00000015', completion: '0.0000006' },
          supported_parameters: ['tools', 'response_format'],
          architecture: { input_modalities: ['text', 'image'] },
        },
      ]),
    );
    expect(ModelListReport.parse(r)).toEqual(r);
    expect(r.fatal).toBeNull();
    expect(r.entries[0]).toMatchObject({
      index: 1,
      id: 'acme/fast-1',
      name: 'Fast 1',
      status: 'ready',
      price: { input_per_mtok: 0.15, output_per_mtok: 0.6 },
      context_window: 131072,
      capabilities: ['tools', 'json', 'vision'],
    });
  });

  it('takes a bare array too', () => {
    expect(parseModelList(JSON.stringify([{ id: 'a' }])).entries).toHaveLength(1);
  });

  it('finds the place of an error the engine names without a position', () => {
    // "Unexpected token ','" carries no position in this engine; the second comma is character 25.
    const r = parseModelList('{"data": [ {"id": "a"} ,, ]}');
    expect(r.fatal).toMatchObject({ code: 'model_list.bad_json', line: 1, column: 25 });
    // A list cut off part way is reported as incomplete, still with a place.
    expect(parseModelList('{"data": [ {"id": "a"').fatal?.code).toBe('model_list.bad_json');
  });

  it('bad JSON is one fatal problem with its line and column', () => {
    const text = '{\n  "data": [\n    { "id": "a" }\n    { "id": "b" }\n  ]\n}';
    const r = parseModelList(text);
    expect(r.fatal?.code).toBe('model_list.bad_json');
    expect(r.fatal?.line).toBe(4);
    expect(r.fatal?.column).toBeGreaterThan(0);
    expect(r.fatal?.title).toContain('line 4');
    expect(r.entries).toEqual([]);
  });

  it('the wrong shape, an empty list and a list that is too big each say so', () => {
    expect(parseModelList('{"models": []}').fatal?.code).toBe('model_list.bad_shape');
    expect(parseModelList('{"data": []}').fatal?.code).toBe('model_list.empty');
    expect(parseModelList('   ').fatal?.code).toBe('model_list.empty');
    expect(parseModelList('x'.repeat(2_000_001)).fatal?.code).toBe('model_list.too_big');
    expect(parseModelList(list(Array.from({ length: 2001 }, (_, i) => ({ id: `m${i}` })))).fatal?.code).toBe(
      'model_list.too_big',
    );
  });

  it('a duplicate id keeps the first and marks the rest', () => {
    const r = parseModelList(
      list([
        { id: 'a', pricing: { prompt: '0.000001', completion: '0.000002' } },
        { id: 'b', pricing: { prompt: '0', completion: '0' } },
        { id: 'a', pricing: { prompt: '0.5', completion: '0.5' } },
      ]),
    );
    expect(r.entries.map((e) => e.status)).toEqual(['ready', 'ready', 'duplicate']);
    expect(r.entries[2]?.problems[0]).toContain('listed earlier');
    expect(r.counts.duplicate).toBe(1);
  });

  it('a missing price can be added, and is said as missing (never as free)', () => {
    const r = parseModelList(
      list([
        { id: 'no-pricing' },
        { id: 'half', pricing: { prompt: '0.000001' } },
        { id: 'varies', pricing: { prompt: '-1', completion: '-1' } },
      ]),
    );
    expect(r.entries.map((e) => e.status)).toEqual(['missing_price', 'missing_price', 'missing_price']);
    expect(r.entries.every((e) => e.price === null)).toBe(true);
    expect(r.counts.missing_price).toBe(3);
  });

  it('errors are listed per entry, and never hide the good ones', () => {
    const r = parseModelList(
      list([
        'just a string',
        { name: 'no id' },
        { id: 'has space' },
        { id: 'neg', pricing: { prompt: '-0.5', completion: 'abc' } },
        { id: 'ctx', context_length: -3 },
        { id: 'fine', pricing: { prompt: 0, completion: 0 } },
      ]),
    );
    expect(r.entries.map((e) => e.status)).toEqual(['error', 'error', 'error', 'error', 'error', 'ready']);
    expect(r.entries[1]?.problems).toEqual(['The entry has no id.']);
    expect(r.entries[2]?.problems.join(' ')).toContain('space');
    expect(r.entries[3]?.problems).toHaveLength(2);
    expect(r.counts).toMatchObject({ error: 5, ready: 1 });
  });

  it('a model you already added for this gateway is marked, not added twice', () => {
    const r = parseModelList(list([{ id: 'a' }, { id: 'b' }]), new Set(['a']));
    expect(r.entries[0]?.status).toBe('added_already');
  });
});

const route = (over: Partial<ModelRoute>): ModelRoute => ({
  model_id: 'x/y',
  via: 'x',
  via_name: 'X',
  gateway: true,
  slug: 'y',
  price: { input_per_mtok: 3, output_per_mtok: 15 },
  origin: 'gateway',
  fee_pct: 0,
  effective: { input_per_mtok: 3, output_per_mtok: 15 },
  check: 'live',
  checked_at: null,
  failing: false,
  new_route: false,
  ready: true,
  ...over,
});

describe('routes (PV5)', () => {
  it('a fee goes on top of the price', () => {
    expect(effectivePrice({ input_per_mtok: 3, output_per_mtok: 15 }, 5.5)).toEqual({
      input_per_mtok: 3.165,
      output_per_mtok: 15.825,
    });
    expect(effectivePrice(null, 5)).toBeNull();
  });

  const direct = route({
    model_id: 'anthropic/sonnet',
    via: 'anthropic',
    via_name: 'Anthropic',
    gateway: false,
    origin: 'provider',
  });
  const or = route({
    model_id: 'openrouter/anthropic__sonnet',
    via: 'openrouter',
    via_name: 'OpenRouter',
    fee_pct: 5.5,
    effective: effectivePrice({ input_per_mtok: 3, output_per_mtok: 15 }, 5.5),
  });
  const hop = route({ model_id: 'hopscotch/anthropic__sonnet', via: 'hopscotch', via_name: 'Hopscotch' });

  it('cheapest effective price first; a tie puts the direct route first', () => {
    expect(rankRoutes([or, hop, direct]).map((r) => r.via)).toEqual(['anthropic', 'hopscotch', 'openrouter']);
  });

  it('a fee change re-orders the routes', () => {
    const dearHop = { ...hop, fee_pct: 10, effective: effectivePrice(hop.price, 10) };
    expect(rankRoutes([or, dearHop]).map((r) => r.via)).toEqual(['openrouter', 'hopscotch']);
  });

  it('a pinned route goes first, unless it is failing', () => {
    expect(rankRoutes([direct, or, hop], or.model_id)[0]?.via).toBe('openrouter');
    expect(rankRoutes([direct, { ...or, failing: true }, hop], or.model_id)[0]?.via).toBe('anthropic');
  });

  it('failing routes go last; a name the gateway no longer lists, and an unready route, are never tried', () => {
    const order = rankRoutes([
      { ...direct, failing: true },
      { ...hop, check: 'missing' },
      { ...or, ready: false },
    ]);
    expect(order.map((r) => r.via)).toEqual(['anthropic']);
  });

  it('a price from your list never wins on price', () => {
    const cheapMine = route({
      model_id: 'endpoint-x/sonnet',
      origin: 'your_list',
      effective: { input_per_mtok: 0.1, output_per_mtok: 0.1 },
    });
    expect(rankRoutes([cheapMine, or]).map((r) => r.model_id)).toEqual([or.model_id, cheapMine.model_id]);
    expect(isTrustedOrigin('your_list')).toBe(false);
    expect(isTrustedOrigin('none')).toBe(false);
    expect(isTrustedOrigin(undefined)).toBe(true);
  });

  it('a route down mid-run fails over to the next cheapest, said once', () => {
    const first = nextRoute([direct, or, hop], null, ['anthropic/sonnet'], false);
    expect(first.route?.via).toBe('hopscotch');
    expect(first.note).toContain('Anthropic stopped answering');
    expect(first.note).toContain('Hopscotch');
    const second = nextRoute([direct, or, hop], null, ['anthropic/sonnet', hop.model_id], true);
    expect(second.route?.via).toBe('openrouter');
    expect(second.note).toBeNull();
    expect(nextRoute([direct], null, ['anthropic/sonnet'], false).route).toBeNull();
  });

  it('a new gateway with no track record is explored at a small share', () => {
    const fresh = { ...hop, new_route: true, effective: { input_per_mtok: 4, output_per_mtok: 20 } };
    expect(pickRoute([direct, fresh], null, NEW_ROUTE_SHARE / 2)).toMatchObject({ exploring: true });
    expect(pickRoute([direct, fresh], null, NEW_ROUTE_SHARE + 0.01).route?.via).toBe('anthropic');
    // A pin is a pin: no exploring.
    expect(pickRoute([direct, fresh], direct.model_id, 0).exploring).toBe(false);
  });
});
