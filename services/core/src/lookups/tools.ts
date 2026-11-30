/**
 * ------------------------------------------------------------------
 *  Title    |  Lookups as tools: weather, stock prices and the guide
 *  Ref      |  K5 · K5b · design note: adaptive bar
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let a model ask for a place's weather, a company's or a
 *           |  ticker's prices, or NVX Ancile's own guide, instead of a
 *           |  word rule deciding in advance that a question is about
 *           |  one of them. The bar's model and a thread's model get the
 *           |  same three tools.
 *  How      |  Real built-in tools in the tool registry, so the permission
 *           |  gate decides each call on its real arguments before it
 *           |  runs (`lookup.weather`, `lookup.stocks`, `guide.search`;
 *           |  tier auto, read only). Inside, the one lookup gate holds
 *           |  as it always did: a private notebook or thread looks
 *           |  nothing up, and `lookups.online` off looks nothing up;
 *           |  either is a result that says so, so the model answers
 *           |  without it. The place or company is resolved by the
 *           |  data source itself (Open-Meteo's geocoder, Yahoo's symbol
 *           |  search): no list of places or companies is kept here.
 *           |  Every number is worked by Core; a result carries `draw`,
 *           |  the views that show it, which the bar draws by itself.
 *  Note     |  Only the place, or the ticker or company words, leave the
 *           |  computer, through resilience (weather.ts, stockSource.ts).
 *           |  A refusal or a miss is a result with `ok: false` and a
 *           |  plain `say`, never a thrown error, so a model reads it
 *           |  like any answer. TODO(phase-5): a tool that turns the
 *           |  stored views (usage, runs) into data for a thread.
 * ------------------------------------------------------------------
 */

import { STOCKS, STOCKS_PRICES, WEATHER, WEATHER_HOURS } from '@nvx/contracts';
import { z } from 'zod';
import type { GuidePassage } from '../keystone/guide';
import type { ToolSpec } from '../tools/registry';
import { RANGES, type StockLookup } from './stockSource';
import { LookupError, type WeatherLookup } from './weather';
import type { LookupGate } from './weatherViews';

/** What a lookup tool hands back. `draw` is for the bar, which shows the cards itself. */
export type LookupOutcome =
  | {
      ok: true;
      [k: string]: unknown;
      draw?: { view: string; also: string; params: Record<string, unknown> };
    }
  | { ok: false; kind: 'not_found' | 'down' | 'off' | 'private' | 'empty'; say: string };

const SAY = {
  off: 'Online lookups are off, so nothing was looked up. Say so, and answer without it.',
  private:
    'This notebook is private, so nothing was looked up and nothing left this computer. Say so, and answer without it.',
} as const;

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

const bad = (name: string, err: z.ZodError): LookupOutcome => ({
  ok: false,
  kind: 'not_found',
  say: `That ${name} call was not valid (${err.issues[0]?.path.join('.') || 'arguments'}: ${err.issues[0]?.message ?? 'check them'}). Try again with the arguments as described.`,
});

const WeatherArgs = z.object({ place: z.string().trim().min(1).max(80) });

/**
 * "3m", "3 months", "90", "1y", "ytd", "6 weeks" as days, then the smallest window the source holds that covers it.
 * Anything else is the default year.
 */
export function rangeDays(raw: unknown, now = new Date()): { range: number; note: string | null } {
  const snap = (days: number): { range: number; note: string | null } => {
    const hit = (RANGES as readonly number[]).find((r) => r >= days);
    return hit
      ? { range: hit, note: null }
      : { range: 365, note: 'The longest window shown is a year, so that is what was used.' };
  };
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return snap(raw);
  const s =
    typeof raw === 'string'
      ? raw
          .trim()
          .toLowerCase()
          .replace(/^(last|past)\s+/, '')
      : '';
  if (!s) return { range: 365, note: null };
  if (/^(ytd|year to date)$/.test(s)) {
    const start = Date.UTC(now.getUTCFullYear(), 0, 1);
    return snap(Math.max(1, Math.ceil((now.getTime() - start) / 86_400_000)));
  }
  if (/^(max|all|ever)$/.test(s)) return snap(10_000);
  const m = /^(\d+)?\s*(d|day|days|w|wk|week|weeks|m|mo|month|months|y|yr|year|years)$/.exec(s);
  if (m) {
    const n = Number(m[1] ?? 1);
    const unit = (m[2] ?? 'd').charAt(0);
    return snap(n * (unit === 'd' ? 1 : unit === 'w' ? 7 : unit === 'm' ? 30 : 365));
  }
  const bare = Number(s);
  return Number.isFinite(bare) && bare > 0 ? snap(bare) : { range: 365, note: null };
}

const StockArgs = z.object({
  tickers: z.union([z.string(), z.array(z.string())]).optional(),
  query: z.string().optional(),
  range: z.union([z.string(), z.number()]).optional(),
});

const round = (n: number, places: number) => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

interface LookupToolDeps {
  weather: WeatherLookup;
  stocks: StockLookup;
  gate: LookupGate;
  /** The guide as the Cockpit last pushed it; empty until it has. */
  guide: { search(query: string, limit?: number): GuidePassage[]; readonly size: number };
}

/** A lookup that was refused by the one gate, as a result; null when it may go on. */
async function closed(
  gate: LookupGate,
  scope: { notebookId?: string | null; threadId?: string | null } | undefined,
) {
  const g = await gate({ notebookId: scope?.notebookId ?? null, threadId: scope?.threadId ?? null }).catch(
    () => 'private' as const,
  );
  return g === 'ok' ? null : ({ ok: false, kind: g, say: SAY[g] } as const);
}

export function lookupTools(d: LookupToolDeps): ToolSpec[] {
  const weather: ToolSpec = {
    name: 'lookup_weather',
    description:
      'Live weather for any place on Earth: now, today’s high, low and rain chance, and the next hours. Give the place as people say it, with the region or country when it could be confused (“Springfield, Illinois”, “Zürich”, “東京”). Metric. In the search bar it draws its own card.',
    inputSchema: {
      type: 'object',
      properties: { place: { type: 'string', description: 'A city, town or region, as written.' } },
      required: ['place'],
      additionalProperties: false,
    },
    action: 'lookup.weather',
    tier: 'auto',
    destructive: false,
    readOnly: true,
    timeoutMs: 15_000,
    source: { kind: 'builtin' },
    resource: (args) => `lookup:weather/${String(rec(args).place ?? '').trim()}`,
    async execute(raw, ctx): Promise<LookupOutcome> {
      const a = WeatherArgs.safeParse(raw);
      if (!a.success) return bad('lookup_weather', a.error);
      const shut = await closed(d.gate, ctx.scope);
      if (shut) return shut;
      try {
        const w = await d.weather.lookup(a.data.place, ctx.signal);
        return {
          ok: true,
          place: w.place,
          as_of: w.asOf,
          now: {
            temp_c: w.now.temp,
            feels_like_c: w.now.feelsLike,
            conditions: w.now.conditions,
            wind_kmh: w.now.windKmh,
            wind_from: w.now.windFrom,
          },
          today: {
            high_c: w.today.high,
            low_c: w.today.low,
            rain_chance_percent: Math.round(w.today.rainChance * 100),
          },
          next_hours: w.hours.slice(0, 6).map((h) => ({ at: h.at, temp_c: h.temp })),
          draw: { view: WEATHER, also: WEATHER_HOURS, params: { place: a.data.place } },
          source: 'Open-Meteo',
        };
      } catch (err) {
        if (err instanceof LookupError) return { ok: false, kind: err.kind, say: err.say };
        throw err;
      }
    },
  };

  const stocks: ToolSpec = {
    name: 'lookup_stocks',
    description:
      'Live prices and how a stock, fund or index has done, for any listed company or ticker on any exchange. `tickers` takes one or two companies or tickers as the person said them (“Toyota”, “BHP.AX”, “Nvidia”): the symbol is found for you. `range`: 1m, 3m, 6m or 1y (default 1y). The numbers (change, volatility, volume, currency) are worked by NVX Ancile: never work them yourself. Not financial advice. In the search bar it draws its own cards.',
    inputSchema: {
      type: 'object',
      properties: {
        tickers: {
          type: 'array',
          items: { type: 'string' },
          description: 'One or two company names or tickers.',
        },
        range: { type: 'string', description: '1m, 3m, 6m or 1y.' },
      },
      required: ['tickers'],
      additionalProperties: false,
    },
    action: 'lookup.stocks',
    tier: 'auto',
    destructive: false,
    readOnly: true,
    timeoutMs: 25_000,
    source: { kind: 'builtin' },
    resource: (args) => {
      const a = rec(args);
      const t = Array.isArray(a.tickers) ? a.tickers.join(',') : String(a.tickers ?? a.query ?? '');
      return `lookup:stocks/${t.trim()}`;
    },
    async execute(raw, ctx): Promise<LookupOutcome> {
      const a = StockArgs.safeParse(raw);
      if (!a.success) return bad('lookup_stocks', a.error);
      const asked = [
        ...(Array.isArray(a.data.tickers) ? a.data.tickers : a.data.tickers ? [a.data.tickers] : []),
        ...(a.data.query ? [a.data.query] : []),
      ]
        .map((t) => t.trim())
        .filter(Boolean);
      if (!asked.length)
        return {
          ok: false,
          kind: 'not_found',
          say: 'Say which company or ticker, like “Toyota” or “BHP.AX”.',
        };
      if (asked.length > 2)
        return {
          ok: false,
          kind: 'not_found',
          say: 'Two stocks at a time. Ask for two, then call again for the others.',
        };
      const shut = await closed(d.gate, ctx.scope);
      if (shut) return shut;
      const { range, note } = rangeDays(a.data.range);
      try {
        const found = await Promise.all(asked.map((t) => d.stocks.resolve(t, ctx.signal)));
        const symbols = [...new Set(found.map((f) => f.symbol))];
        const set = await d.stocks.compare(symbols, range, ctx.signal);
        const rows = set.rows.map((r) => {
          const f = r.figures;
          return {
            symbol: f.symbol,
            name: r.name ?? found.find((x) => x.symbol === f.symbol)?.name ?? null,
            currency: r.currency || null,
            last_close: round(f.last, 2),
            first_close: round(f.first, 2),
            since: f.since,
            change_percent: round(f.change * 100, 1),
            daily_volatility_percent: round(f.dailyVol * 100, 2),
            yearly_volatility_percent: round(f.yearlyVol * 100, 1),
            average_daily_volume: Math.round(f.avgVolume),
            as_of: f.asOf,
          };
        });
        const other = found.flatMap((f) => f.others.map((o) => `${o.symbol} (${o.name}, ${o.exchange})`));
        return {
          ok: true,
          range_days: range,
          rows,
          ...(rows.length === 2 && rows[0] && rows[1]
            ? {
                difference_points: round(rows[0].change_percent - rows[1].change_percent, 1),
                difference_note: `${rows[0].symbol} minus ${rows[1].symbol}, in percentage points of change over the range`,
              }
            : {}),
          ...(note ? { note } : {}),
          ...(other.length ? { other_listings: other.slice(0, 3) } : {}),
          source: set.sources.join(' and '),
          draw: { view: STOCKS, also: STOCKS_PRICES, params: { tickers: symbols, range } },
        };
      } catch (err) {
        if (err instanceof LookupError) return { ok: false, kind: err.kind, say: err.say };
        throw err;
      }
    },
  };

  const guide: ToolSpec = {
    name: 'guide_search',
    description:
      'Search NVX Ancile’s own help guide. Call it when the question is about using NVX Ancile itself (a setting, a shortcut, a feature, where something is); answer only from what it returns, and say so when it has nothing. Not for anything else.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'The topic in a few words.' } },
      required: ['query'],
      additionalProperties: false,
    },
    action: 'guide.search',
    tier: 'auto',
    destructive: false,
    readOnly: true,
    timeoutMs: 5_000,
    source: { kind: 'builtin' },
    resource: (args) => `guide:${String(rec(args).query ?? '').trim()}`,
    async execute(raw): Promise<LookupOutcome> {
      const q = String(rec(raw).query ?? '').trim();
      if (!q) return { ok: false, kind: 'not_found', say: 'Say what to look for in the guide.' };
      if (!d.guide.size)
        return {
          ok: false,
          kind: 'empty',
          say: 'The guide has not reached Core yet. Open the search bar once (Ctrl+K), then ask again.',
        };
      const hits = d.guide.search(q, 3);
      if (!hits.length)
        return {
          ok: false,
          kind: 'not_found',
          say: 'The guide has nothing on that. Do not guess a feature, key or menu.',
        };
      return {
        ok: true,
        passages: hits.map((p, i) => ({
          n: i + 1,
          title: p.title,
          section: p.section ?? null,
          text: p.text,
        })),
        source: 'NVX Ancile guide',
      };
    },
  };

  return [weather, stocks, guide];
}
