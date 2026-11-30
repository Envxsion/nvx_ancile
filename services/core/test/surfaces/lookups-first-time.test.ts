/**
 * ------------------------------------------------------------------
 *  Title    |  Stock and weather cards, drawn first time
 *  Ref      |  roadmap DI1, GU3 (K5, K5b)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Sonnet wrote `kind: "lookup.stocks_prices"` (a view id
 *           |  as a kind) in a real thread and took two tries. Through
 *           |  the real conductor, gate and registry, that call and the
 *           |  other first tries now draw with no second call: the
 *           |  kind that draws the view is read from its id, the
 *           |  params are kept (a window was dropped before) and the
 *           |  answer says what was read differently.
 * ------------------------------------------------------------------
 */

import { type Message, type Part, STOCK_DEFS, type ViewData, WEATHER_DEFS } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SurfaceService } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { surfaceTool } from '../../src/surfaces/tool';
import { ViewRegistry } from '../../src/surfaces/views/registry';
import { ViewService } from '../../src/surfaces/views/service';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 20_000 });

let h: Harness;
afterEach(async () => h?.close());

/** No database: what a view saved is not counted here. */
class QuietViews extends ViewService {
  override async saved() {}
}

async function setup() {
  const store = new MemorySurfaceStore();
  const registry = new ViewRegistry();
  // The lookups as wiring/k5.ts registers them, each answering with its own sample (no network).
  for (const def of [...WEATHER_DEFS, ...STOCK_DEFS])
    registry.register(def as never, async () => def.sample as ViewData);
  const views = new QuietViews({
    registry,
    sql: {} as never,
    workspaceId: 'ws_1',
    keepsLocal: async () => false,
  });
  const svc = new SurfaceService({
    store,
    workspaceId: 'ws_1',
    keepsLocal: async () => false,
    tier: async () => 'balanced',
    tainted: async () => false,
    openApproval: async () => false,
    resume: (id) => h.worker.resume(id),
    views,
  });
  h = await harness({ extraTools: [surfaceTool(svc)] });
  return { store };
}

const emit = async (call: unknown) => {
  const t = await h.newThread();
  const sent = await h.send(t, `/seq surface_emit ${JSON.stringify(call)}`);
  await h.settle(sent.run_id);
  const parts = ((await h.repo.getMessage(sent.assistant_message_id)) as Message).parts.filter(
    (p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result',
  );
  return parts[0]?.result as { ok: boolean; read_as?: string[]; problems?: { message: string }[] };
};

describe('stock and weather cards draw on the first call', () => {
  it('a view id written as the kind: the chart is kept with that view and the window it asked for', async () => {
    const { store } = await setup();
    const out = await emit({ kind: 'lookup.stocks_prices', spec: { tickers: ['AAPL'], range: 90 } });
    expect(out.ok, JSON.stringify(out.problems)).toBe(true);
    expect(out.read_as?.join(' ')).toMatch(/is a view: read as kind chart with view lookup\.stocks_prices/);
    const [kept] = [...store.rows.values()];
    expect(kept).toMatchObject({ kind: 'chart', source: 'model' });
    expect(kept?.spec).toEqual({ view: 'lookup.stocks_prices', params: { tickers: ['AAPL'], range: 90 } });
  });

  it('the weather, as figures, from the place a model names', async () => {
    const { store } = await setup();
    const out = await emit({ kind: 'lookup.weather', spec: { city: 'Melbourne' } });
    expect(out.ok, JSON.stringify(out.problems)).toBe(true);
    const [kept] = [...store.rows.values()];
    expect(kept).toMatchObject({ kind: 'figures' });
    expect(kept?.spec).toEqual({ view: 'lookup.weather', params: { place: 'Melbourne' } });
  });

  it('the call the description shows (the right kind, view and params) is kept as written', async () => {
    const { store } = await setup();
    const out = await emit({
      kind: 'figures',
      spec: { view: 'lookup.stocks', params: { tickers: ['AAPL', 'MSFT'], range: 30 } },
    });
    expect(out.ok, JSON.stringify(out.problems)).toBe(true);
    expect(out.read_as ?? []).toEqual([]);
    const [kept] = [...store.rows.values()];
    expect(kept?.spec).toEqual({ view: 'lookup.stocks', params: { tickers: ['AAPL', 'MSFT'], range: 30 } });
  });
});
