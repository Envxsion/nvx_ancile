/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: lookups in the bar (K5)
 *  Ref      |  K5 · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Register the lookup views (`lookup.weather`, K5b's
 *           |  `lookup.stocks`), give
 *           |  Keystone the words that name them, and hold the one
 *           |  gate every lookup passes: the setting `lookups.online`
 *           |  and the notebook's privacy.
 *  How      |  registerLookups(registry) and lookupHost(...) are the
 *           |  two calls wiring/di3.ts makes beside DI3c's own.
 *           |  bindLookupGate(...) is called by wiring/k4.ts, which has
 *           |  the preferences and the privacy check. Until it is
 *           |  called every lookup says no (a closed gate, never an
 *           |  open one).
 *  Note     |  The setting is read at each question by its name,
 *           |  `lookups.online`, and is on when it has no value. A
 *           |  private notebook never looks anything up, whatever the
 *           |  setting says.
 * ------------------------------------------------------------------
 */

import { checkSurface } from '@nvx/contracts';
import type { ViewHost } from '../keystone/views';
import { StockLookup } from '../lookups/stockSource';
import { openStocks, STOCK_DEFS, STOCKS, STOCKS_DECL, stockRunners } from '../lookups/stockViews';
import { WeatherLookup } from '../lookups/weather';
import {
  type LookupGate,
  openWeather,
  WEATHER,
  WEATHER_DECL,
  WEATHER_DEFS,
  weatherRunners,
} from '../lookups/weatherViews';
import { registryActions, type SurfaceService } from '../surfaces/ask';
import type { ViewRegistry } from '../surfaces/views/registry';

export const weather = new WeatherLookup();
export const stocks = new StockLookup();

interface GateDeps {
  online: () => Promise<boolean>;
  isPrivate: (scope: { notebookId: string | null; threadId: string | null }) => Promise<boolean>;
}
let deps: GateDeps | null = null;

export const bindLookupGate = (d: GateDeps): void => {
  deps = d;
};

/** The setting by its name; on when it has no value. */
export const onlineFrom =
  (prefs: { get(scope: 'everywhere'): Promise<{ values: Record<string, unknown> }> }) => async () =>
    (await prefs.get('everywhere')).values['lookups.online'] !== false;

export const lookupGate: LookupGate = async (scope) => {
  if (!deps) return 'private';
  if (await deps.isPrivate(scope).catch(() => true)) return 'private';
  return (await deps.online().catch(() => false)) ? 'ok' : 'off';
};

/** The lookup views join the registry, so a surface can name them and the checker knows them. */
export function registerLookups(registry: ViewRegistry): void {
  const runners = weatherRunners(weather, lookupGate);
  for (const def of WEATHER_DEFS) registry.register(def, runners[def.id] as never);
  const priced = stockRunners(stocks, lookupGate);
  for (const def of STOCK_DEFS) registry.register(def, priced[def.id] as never);
}

/** The view host with the lookups beside Ancile's own views. */
export function lookupHost(inner: ViewHost, registry: ViewRegistry, service: SurfaceService): ViewHost {
  const d = {
    weather,
    gate: lookupGate,
    check: (call: unknown) =>
      checkSurface(call, { actions: registryActions, earlier: [], views: registry.lookup }),
    store: (call: Parameters<SurfaceService['store']>[0], scope: Parameters<SurfaceService['store']>[1]) =>
      service.store(call, scope, {}, null, 'ancile'),
  };
  const { weather: _weather, ...shared } = d;
  return {
    list: () => [...inner.list(), WEATHER_DECL, STOCKS_DECL],
    open: (req) =>
      req.view === WEATHER
        ? openWeather(d, req)
        : req.view === STOCKS
          ? openStocks({ ...shared, stocks }, req)
          : inner.open(req),
  };
}
