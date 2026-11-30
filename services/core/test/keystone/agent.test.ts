/**
 * ------------------------------------------------------------------
 *  Title    |  Adaptive bar: the model decides with tools (Core)
 *  Ref      |  design note: adaptive bar · scripts/fixtures/keystone-eval.json
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Enter on Answer asks the model, which has the weather,
 *           |  stock prices (any company, any exchange), the guide, the
 *           |  workspace and the web as tools; the free preview row is the
 *           |  only route that asks no model. Each fixture prompt is played
 *           |  by a scripted model that calls what a good model would:
 *           |  the right tools are offered, each goes through the gate on
 *           |  its real arguments, a private notebook and the setting
 *           |  `lookups.online` stop the ones that leave the computer, and
 *           |  what a tool found reaches the cards and the sources.
 *  How      |  The real route, gateway, gate stub and tool registry; the
 *           |  weather and prices are recorded-shape replies through the
 *           |  lookups' own fetch seam, the web is a fake layer. Nothing
 *           |  touches the network and no real model is asked.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import type { KeystoneAnswerEvent } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import type { ModelRequest, StreamChunk } from '../../src/gateway/types';
import { GuideStore } from '../../src/keystone/guide';
import { KeystoneToolbox } from '../../src/keystone/toolbox';
import type { WebLayer } from '../../src/keystone/web';
import { StockLookup } from '../../src/lookups/stockSource';
import { lookupTools, rangeDays } from '../../src/lookups/tools';
import { WeatherLookup } from '../../src/lookups/weather';
import type { GateRequest } from '../../src/permissions/gate';
import { ToolRegistry, type ToolSpec } from '../../src/tools/registry';
import { ask, emit, model, post, words, world } from './surfaceWorld';

interface Prompt {
  id: string;
  group: string;
  q: string;
  answerFirst: boolean;
  expect: {
    tools: string[];
    args?: Record<string, unknown>;
    view?: string;
    card?: string;
    guide?: boolean;
    approximate?: boolean;
  };
}
const SET = JSON.parse(
  readFileSync(new URL('../../../../scripts/fixtures/keystone-eval.json', import.meta.url), 'utf8'),
) as { prompts: Prompt[] };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const FORECAST = {
  current: {
    time: '2026-11-25T14:00',
    temperature_2m: 19.4,
    apparent_temperature: 17.1,
    weather_code: 2,
    wind_speed_10m: 14.2,
    wind_direction_10m: 225,
  },
  hourly: {
    time: Array.from(
      { length: 48 },
      (_, i) => `2026-11-${i < 24 ? 25 : 26}T${String(i % 24).padStart(2, '0')}:00`,
    ),
    temperature_2m: Array.from({ length: 48 }, (_, i) => 15 + Math.round(5 * Math.sin(i / 4))),
  },
  daily: {
    time: ['2026-11-25', '2026-11-26'],
    temperature_2m_max: [22.3, 24],
    temperature_2m_min: [11.2, 12],
    precipitation_probability_max: [20, 40],
  },
};

/** Any place the geocoder is asked for exists (it is the place's name that is read back). */
const openMeteo = (async (u: string | URL | Request) => {
  const url = new URL(String(u));
  if (url.hostname.startsWith('geocoding'))
    return json({
      results: [
        {
          name: url.searchParams.get('name'),
          latitude: -42.9,
          longitude: 147.3,
          country: 'Testland',
          country_code: 'TL',
          admin1: 'Tasmania',
        },
      ],
    });
  return json(FORECAST);
}) as typeof fetch;

/** What the symbol search says a name is listed as (anything else is its own capitals). */
const LISTED: Record<string, string> = {
  nvidia: 'NVDA',
  amd: 'AMD',
  toyota: '7203.T',
  'samsung electronics': '005930.KS',
  apple: 'AAPL',
  'reliance industries': 'RELIANCE.NS',
  tesla: 'TSLA',
  sony: '6758.T',
  nintendo: '7974.T',
  'commonwealth bank of australia': 'CBA.AX',
  asml: 'ASML',
  tsmc: 'TSM',
};
const currencyOf = (sym: string) =>
  sym.endsWith('.AX')
    ? 'AUD'
    : sym.endsWith('.T')
      ? 'JPY'
      : sym.endsWith('.KS')
        ? 'KRW'
        : sym.endsWith('.NS')
          ? 'INR'
          : 'USD';

const yahoo = (async (u: string | URL | Request) => {
  const url = new URL(String(u));
  if (url.pathname.includes('/v1/finance/search')) {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const symbol = LISTED[q] ?? q.toUpperCase().slice(0, 5);
    return json({
      quotes: [{ symbol, longname: url.searchParams.get('q'), quoteType: 'EQUITY', exchDisp: 'Test' }],
    });
  }
  const symbol = decodeURIComponent(url.pathname.split('/chart/')[1] ?? '');
  const t0 = Date.UTC(2025, 10, 25) / 1000;
  const closes = Array.from({ length: 260 }, (_, i) => 100 + i * 0.3 + (i % 7));
  return json({
    chart: {
      result: [
        {
          meta: { symbol, currency: currencyOf(symbol), longName: `${symbol} Ltd`, gmtoffset: 0 },
          timestamp: closes.map((_, i) => t0 + i * 86_400),
          indicators: { quote: [{ close: closes, volume: closes.map(() => 1_000_000) }] },
        },
      ],
    },
  });
}) as typeof fetch;

const stub = (name: string, action: string, resource: (a: unknown) => string): ToolSpec => ({
  name,
  description: `${name} (the layer is used, not this)`,
  inputSchema: { type: 'object', properties: {}, additionalProperties: true },
  action,
  tier: 'gated',
  destructive: false,
  readOnly: true,
  source: { kind: 'builtin' },
  resource,
  execute: async () => {
    throw new Error('the bar runs the web through the seam, not the chat tool');
  },
});

const GUIDE = [
  {
    title: 'Panes and floating windows',
    section: 'Float a pane',
    text: 'Press Ctrl Alt F with a pane in focus to float it.',
  },
  { title: 'Private notebooks', text: 'A private notebook keeps everything on this computer.' },
  {
    title: 'Threads',
    section: 'Where a chat is saved',
    text: 'Every chat is saved as a thread on this computer.',
  },
  {
    title: 'The search bar',
    section: 'Choose the search bar model',
    text: 'Settings, Models, Background jobs, Search bar answers sets the model the search bar uses.',
  },
  { title: 'Compute nodes', section: 'Start a compute node', text: 'Open Compute and press Start node.' },
];

function kit(o: { online?: boolean; allow?: boolean } = {}) {
  const gated: GateRequest[] = [];
  const registry = new ToolRegistry();
  const guide = new GuideStore();
  guide.replace('v1', GUIDE);
  const weather = new WeatherLookup({ fetchImpl: openMeteo, now: () => Date.UTC(2026, 10, 25) });
  const stocks = new StockLookup({ fetchImpl: yahoo, now: () => Date.UTC(2026, 10, 25) });
  const online = o.online ?? true;
  const lookups = { searched: 0, read: 0 };
  const lookupGate = async (s: { notebookId: string | null }) =>
    s.notebookId === 'nb_secret' ? 'private' : online ? 'ok' : 'off';
  for (const t of lookupTools({ weather, stocks, gate: lookupGate as never, guide })) registry.register(t);
  registry.register(
    stub('web_search', 'web.search', (a) => `web:search/${(a as { query?: string }).query ?? ''}`),
  );
  registry.register(stub('read_page', 'web.fetch', (a) => `http:${(a as { url?: string }).url ?? ''}`));
  const web: WebLayer = {
    async search(q) {
      lookups.searched += 1;
      return {
        ok: true,
        note: null,
        costUsd: 0,
        results: [
          {
            title: `About ${q}`,
            url: 'https://example.com/a',
            snippet: 'A snippet.',
            text: 'Page text about it.',
          },
          { title: 'Another page', url: 'https://example.org/b', snippet: 'More.' },
        ],
      };
    },
    async read(url) {
      lookups.read += 1;
      return { ok: true, source: { title: 'Read page', url, snippet: '', text: 'Full page.' } };
    },
  };
  const toolbox = new KeystoneToolbox();
  toolbox.bind({
    tools: registry,
    gate: () => ({
      check: async (req: GateRequest) => {
        gated.push(req);
        return (o.allow === false ? { outcome: 'deny', reason: 'test' } : { outcome: 'allow' }) as never;
      },
    }),
    online: async () => online,
    web,
    guide,
  });
  return { toolbox, gated, lookups, registry };
}

const CARD = {
  kind: 'compare',
  spec: {
    title: 'A picture',
    attributes: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    items: [
      { id: 'x', label: 'X', cells: ['1', '2'] },
      { id: 'y', label: 'Y', cells: ['3', '4'] },
    ],
  },
};

/** A scripted model that plays one fixture prompt: the calls a good model makes, then its words (and a card). */
const player =
  (p: Prompt) =>
  (req: ModelRequest): StreamChunk[] => {
    const back = req.messages.some((m) => m.parts?.some((x) => x.type === 'tool_result'));
    if (!back && p.expect.tools.length)
      return p.expect.tools.map((tool, i) => ({
        type: 'tool_call' as const,
        callId: `call_${i}`,
        tool,
        args: p.expect.args?.[tool] ?? { query: p.q },
      }));
    return [words(`Answer for ${p.id}.`), ...(p.expect.card ? [emit(CARD, 'call_card')] : [])];
  };

const stepsOf = (evs: KeystoneAnswerEvent[]) => evs.filter((e) => e.type === 'step');

describe('the fixture set (what a good model would call), through the real route', () => {
  it('has at least 40 varied prompts, none a copy of another', () => {
    expect(SET.prompts.length).toBeGreaterThanOrEqual(40);
    expect(new Set(SET.prompts.map((p) => p.q)).size).toBe(SET.prompts.length);
    expect(new Set(SET.prompts.map((p) => p.group)).size).toBeGreaterThanOrEqual(7);
  });

  for (const p of SET.prompts.filter((x) => x.answerFirst)) {
    it(`${p.id}: "${p.q}" is asked of the model with the tools offered, and what the tools found reaches the cards`, async () => {
      const k = kit();
      const w = await world({ toolbox: k.toolbox, script: player(p), views: { ids: [] }, passages: true });
      const evs = await ask(w, p.q, { guide: GUIDE });
      // Enter on Answer asked a model (never a view chosen by the words) and offered every tool.
      const first = w.client.calls[0] as ModelRequest;
      expect(first).toBeDefined();
      const offered = (first.tools ?? []).map((t) => t.name);
      for (const t of [
        'lookup_weather',
        'lookup_stocks',
        'guide_search',
        'workspace_search',
        'web_search',
        'web_fetch',
      ])
        expect(offered).toContain(t);
      expect(offered).toContain('surface_emit');
      // The scripted model's calls ran, in order, each as a step that ended well.
      const done = stepsOf(evs).filter((e) => e.type === 'step' && e.state === 'done');
      expect(done.map((e) => e.type === 'step' && e.tool)).toEqual(
        expect.arrayContaining(p.expect.tools.filter((t) => t !== 'web_fetch')),
      );
      // Every call went through the gate, on its real arguments.
      for (const t of p.expect.tools) {
        const g = k.gated.find((r) => r.tool === t);
        expect(g?.args).toEqual(p.expect.args?.[t] ?? { query: p.q });
      }
      // The result went back to the model: one more request, with the tool results in it.
      if (p.expect.tools.length) {
        expect(w.client.calls.length).toBe(2);
        const results = (w.client.calls[1] as ModelRequest).messages
          .flatMap((m) => m.parts ?? [])
          .filter((x) => x.type === 'tool_result');
        expect(results).toHaveLength(p.expect.tools.length);
      } else expect(w.client.calls.length).toBe(1);
      // A lookup drew its own cards from the tool's own result (the symbol it resolved, not the words).
      if (p.expect.view) {
        const v = w.opened.find((o) => o.view === p.expect.view);
        expect(v).toBeDefined();
        expect(v?.byModel).toBe(true);
        expect(evs.filter((e) => e.type === 'surface_open').length).toBeGreaterThanOrEqual(1);
        const line = evs.find((e) => e.type === 'surface_open');
        expect(JSON.stringify(line)).not.toContain('No model');
      }
      // The model's own card, when it drew one, is checked and shown beside the rest.
      if (p.expect.card)
        expect(evs.filter((e) => e.type === 'surface_open').length).toBeGreaterThanOrEqual(1);
      // The sources the tools found are numbered citations, and the answer ends well.
      if (p.expect.tools.includes('web_search')) {
        const add = evs.flatMap((e) => (e.type === 'citations' ? e.add : []));
        expect(add.map((c) => c.kind)).toEqual(['web', 'web']);
        expect(add[0]?.url).toBe('https://example.com/a');
        expect(add[0]?.n).toBe(1); // numbered after the sources the answer began with (none here: a hosted model, no notebook)
      }
      if (p.expect.guide) {
        const add = evs.flatMap((e) => (e.type === 'citations' ? e.add : []));
        expect(add.some((c) => c.kind === 'guide')).toBe(true);
        expect(
          evs
            .filter((e) => e.type === 'delta')
            .map((e) => e.type === 'delta' && e.text)
            .join(''),
        ).toContain('From the guide:');
      }
      expect(evs.at(-1)).toMatchObject({ type: 'done' });
    });
  }
});

describe('the bar asks the model; only the free preview row asks none', () => {
  it('"spend by model this week" goes to the model when the tools are bound, and is drawn with no model only as a preview', async () => {
    const k = kit();
    const asked = await world({ toolbox: k.toolbox, views: { ids: ['usage.spend'] } });
    await ask(asked, 'spend by model this week');
    expect(asked.client.calls).toHaveLength(1);
    expect(asked.opened).toHaveLength(0);

    const previewed = await world({ toolbox: kit().toolbox, views: { ids: ['usage.spend'] } });
    const evs = await ask(previewed, 'spend by model this week', { preview: true });
    expect(previewed.client.calls).toHaveLength(0);
    expect(evs[0]).toMatchObject({ type: 'surface_open', rung: 1, view: 'usage.spend' });
  });

  it('a lookup the words never named is found by the model (a Vancouver weather question in no phrasing the matcher knows)', async () => {
    const p = SET.prompts.find((x) => x.id === 'weather-polish') as Prompt;
    const { w, evs } = await play2(p);
    expect(w.opened[0]?.params).toMatchObject({ place: 'Kraków' });
    expect(stepsOf(evs).map((e) => e.type === 'step' && e.label)).toContain(
      'Looked up the weather in Kraków, Tasmania, Testland',
    );
  });
});

const play2 = async (p: Prompt, k = kit()) => {
  const w = await world({ toolbox: k.toolbox, script: player(p), views: { ids: [] } });
  return { w, k, evs: await ask(w, p.q, { guide: GUIDE }) };
};

describe('any company, on any exchange, priced in its own currency', () => {
  it('finds Toyota and BHP.AX through the source’s own search, in yen and Australian dollars, with the numbers worked by Core', async () => {
    const k = kit();
    const registry = k.registry.get('lookup_stocks') as ToolSpec;
    const run = (args: unknown) =>
      registry.execute(args, { idempotencyKey: 'k', signal: new AbortController().signal, scope: {} });
    const toyota = (await run({ tickers: ['Toyota'], range: '3m' })) as Record<string, unknown>;
    expect(toyota).toMatchObject({ ok: true, range_days: 90 });
    expect((toyota.rows as Record<string, unknown>[])[0]).toMatchObject({
      symbol: '7203.T',
      currency: 'JPY',
    });
    const bhp = (await run({ tickers: ['BHP.AX'] })) as Record<string, unknown>;
    expect((bhp.rows as Record<string, unknown>[])[0]).toMatchObject({ symbol: 'BHP.AX', currency: 'AUD' });
    expect(bhp.draw).toMatchObject({ view: 'lookup.stocks', params: { tickers: ['BHP.AX'], range: 365 } });
    const two = (await run({ tickers: ['Nvidia', 'AMD'] })) as Record<string, unknown>;
    expect(two.difference_points).toBeTypeOf('number');
  });

  it('reads a range in words, and says when a year is the most it can show', () => {
    expect(rangeDays('3m').range).toBe(90);
    expect(rangeDays('6 months').range).toBe(180);
    expect(rangeDays('1y').range).toBe(365);
    expect(rangeDays(45).range).toBe(90);
    expect(rangeDays('5y').note).toContain('year');
    expect(rangeDays(undefined).range).toBe(365);
  });
});

describe('privacy and consent gate each tool', () => {
  it('a private notebook looks nothing up and searches no web, and says so to the model', async () => {
    const p = SET.prompts.find((x) => x.id === 'fiction-vice-beach') as Prompt;
    const k = kit();
    const w = await world({
      toolbox: k.toolbox,
      script: player(p),
      models: [
        model({
          id: 'ollama/home',
          provider: 'ollama',
          base_url: 'http://127.0.0.1:11434',
          provider_model: 'scripted',
        }),
      ],
      privateNotebooks: ['nb_secret'],
      views: { ids: [] },
    });
    const evs = await ask(w, p.q, { notebook_id: 'nb_secret' });
    expect(k.lookups.searched).toBe(0);
    expect(k.gated.filter((r) => r.tool === 'web_search')).toHaveLength(0);
    const step = stepsOf(evs).find((e) => e.type === 'step' && e.state !== 'running');
    expect(step).toMatchObject({ state: 'failed' });
    expect(evs.at(-1)).toMatchObject({ type: 'done' });
  });

  it('the setting `lookups.online` off stops the weather and the web before any call', async () => {
    const k = kit({ online: false });
    for (const id of ['weather-city', 'fiction-mordor']) {
      const p = SET.prompts.find((x) => x.id === id) as Prompt;
      const { evs, w } = await play2(p, k);
      expect(stepsOf(evs).at(-1)).toMatchObject({ state: 'failed' });
      expect(w.opened).toHaveLength(0);
    }
    expect(k.lookups.searched).toBe(0);
    expect(k.gated).toHaveLength(0);
  });

  it('a call the permission gate refuses is not run, and the model is told', async () => {
    const k = kit({ allow: false });
    const p = SET.prompts.find((x) => x.id === 'stocks-compare-us') as Prompt;
    const { evs, w } = await play2(p, k);
    expect(k.gated.length).toBeGreaterThan(0);
    expect(stepsOf(evs).at(-1)).toMatchObject({ state: 'failed' });
    expect(w.opened).toHaveLength(0);
  });

  it('web_fetch opens only an address a search returned in this answer, or one the person typed', async () => {
    const k = kit();
    const p: Prompt = {
      id: 'fetch',
      group: 'uncertain',
      q: 'read https://typed.example/page for me',
      answerFirst: true,
      expect: { tools: ['web_fetch'], args: { web_fetch: { url: 'https://typed.example/page' } } },
    };
    await play2(p, k);
    expect(k.lookups.read).toBe(1);
    const other = {
      ...p,
      q: 'read that page',
      expect: { ...p.expect, args: { web_fetch: { url: 'https://elsewhere.example/x' } } },
    };
    const { evs } = await play2(other as Prompt, k);
    expect(k.lookups.read).toBe(1); // not opened again
    expect(stepsOf(evs).at(-1)).toMatchObject({ state: 'failed' });
  });
});

describe('the loop', () => {
  it('is bounded: a model that keeps calling tools is stopped after four rounds and asked for its words', async () => {
    const k = kit();
    const loop = (req: ModelRequest): StreamChunk[] =>
      (req.tools ?? []).some((t) => t.name === 'lookup_weather')
        ? [
            {
              type: 'tool_call',
              callId: `c${req.messages.length}`,
              tool: 'lookup_weather',
              args: { place: `P${req.messages.length}` },
            },
          ]
        : [words('Enough looking.')];
    const w = await world({ toolbox: k.toolbox, script: loop, views: { ids: [] } });
    const evs = await ask(w, 'what is the weather everywhere');
    expect(w.client.calls.length).toBeLessThanOrEqual(5);
    expect(evs.at(-1)).toMatchObject({ type: 'done' });
    expect(evs.filter((e) => e.type === 'delta').length).toBeGreaterThan(0);
  });

  it('keeps words before a call out of the answer, and a repeated call is answered from the first', async () => {
    const k = kit();
    const loop = (req: ModelRequest): StreamChunk[] =>
      req.messages.some((m) => m.parts?.some((x) => x.type === 'tool_result'))
        ? [words('It is mild.')]
        : [
            words('Let me check.'),
            { type: 'tool_call', callId: 'a', tool: 'lookup_weather', args: { place: 'Hobart' } },
            { type: 'tool_call', callId: 'b', tool: 'lookup_weather', args: { place: 'Hobart' } },
          ];
    const w = await world({ toolbox: k.toolbox, script: loop, views: { ids: [] } });
    const evs = await ask(w, 'weather in Hobart please');
    const text = evs.flatMap((e) => (e.type === 'delta' ? [e.text] : [])).join('');
    expect(text).toBe('It is mild.');
    expect(k.gated.filter((g) => g.tool === 'lookup_weather')).toHaveLength(1);
  });

  it('shows the model why its card was refused, and draws the one it sends again, without more words (26 Nov: Westeros)', async () => {
    const k = kit();
    let rounds = 0;
    const refusedBefore = (req: ModelRequest) =>
      req.messages.some((m) => m.parts?.some((x) => x.type === 'tool_result' && x.ok === false));
    const loop = (req: ModelRequest): StreamChunk[] => {
      rounds += 1;
      return refusedBefore(req)
        ? [words('Words the second time.'), emit(CARD, 'call_fixed')]
        : [words('Westeros, roughly.'), emit({ kind: 'compare', spec: { title: 'Nothing' } }, 'call_bad')];
    };
    const w = await world({ toolbox: k.toolbox, script: loop, views: { ids: [] } });
    const evs = await ask(w, 'sketch the main kingdoms of Westeros on a map');
    const text = evs.flatMap((e) => (e.type === 'delta' ? [e.text] : [])).join('');
    expect(text).toBe('Westeros, roughly.');
    expect(evs.filter((e) => e.type === 'surface_open')).toHaveLength(1);
    expect(rounds).toBe(2);
  });

  it('mends a refused card once at most', async () => {
    const k = kit();
    let rounds = 0;
    const loop = (): StreamChunk[] => {
      rounds += 1;
      return [
        words('Still broken.'),
        emit({ kind: 'compare', spec: { title: 'Nothing' } }, `call_${rounds}`),
      ];
    };
    const w = await world({ toolbox: k.toolbox, script: loop, views: { ids: [] } });
    const evs = await ask(w, 'draw it');
    expect(evs.filter((e) => e.type === 'surface_open')).toHaveLength(0);
    expect(rounds).toBe(2);
    expect(evs.at(-1)?.type).toBe('done');
  });

  // ---- a refused card, and a repair round that fails ----
  it('sends a refused card back with the provider metadata its call arrived with (Gemini thought signature)', async () => {
    const k = kit();
    const refusedBefore = (req: ModelRequest) =>
      req.messages.some((m) => m.parts?.some((x) => x.type === 'tool_result' && x.ok === false));
    const loop = (req: ModelRequest): StreamChunk[] =>
      refusedBefore(req)
        ? [emit(CARD, 'call_fixed')]
        : [
            words('Westeros, roughly.'),
            {
              type: 'tool_call',
              callId: 'call_bad',
              tool: 'surface_emit',
              args: { kind: 'compare', spec: { title: 'Nothing' } },
              meta: { google: { thoughtSignature: 'sig-1' } },
            },
          ];
    const w = await world({ toolbox: k.toolbox, script: loop, views: { ids: [] } });
    await ask(w, 'sketch the main kingdoms of Westeros on a map');
    const replayed = w.client.calls[1]?.messages
      .flatMap((m) => m.parts ?? [])
      .find((x) => x.type === 'tool_call' && x.call_id === 'call_bad');
    // The ordinary tool round keeps it (loop.ts:290); the repair round (loop.ts:265) must too, or Gemini 3 answers 400.
    expect(replayed).toMatchObject({ provider_meta: { google: { thoughtSignature: 'sig-1' } } });
  });

  it('a repair round that fails leaves the words as the answer, not an error', async () => {
    const k = kit();
    let rounds = 0;
    const loop = (): StreamChunk[] => {
      rounds += 1;
      if (rounds > 1) throw new Error('503 from the provider on the second request');
      return [words('Westeros, roughly.'), emit({ kind: 'compare', spec: { title: 'Nothing' } }, 'call_bad')];
    };
    const w = await world({ toolbox: k.toolbox, script: loop, views: { ids: [] } });
    const evs = await ask(w, 'sketch the main kingdoms of Westeros on a map');
    const text = evs.flatMap((e) => (e.type === 'delta' ? [e.text] : [])).join('');
    expect(text).toBe('Westeros, roughly.');
    // Before 26 Nov a refused card ended the answer with its words. The mend is optional: its failure must not
    // turn a written answer into an error.
    expect(evs.filter((e) => e.type === 'error')).toHaveLength(0);
    expect(evs.at(-1)?.type).toBe('done');
  });

  it('says what the answer cost when the provider does not: the model’s price, as the ledger counts it', async () => {
    // 26 Nov, the live eval: every Claude answer in the bar said $0.0000 (only OpenRouter reports a charge).
    const k = kit();
    const loop = (req: ModelRequest): StreamChunk[] =>
      req.messages.some((m) => m.parts?.some((x) => x.type === 'tool_result'))
        ? [words('It is mild.')]
        : [{ type: 'tool_call', callId: 'a', tool: 'lookup_weather', args: { place: 'Hobart' } }];
    const w = await world({ toolbox: k.toolbox, script: loop, views: { ids: [] } });
    const done = (await ask(w, 'weather in Hobart please')).at(-1);
    if (done?.type !== 'done') throw new Error('no done');
    // Two rounds of 100 in and 20 out at $0.20 and $0.60 a million.
    expect(done.cost_usd).toBeCloseTo((2 * (100 * 0.2 + 20 * 0.6)) / 1e6, 10);
  });

  it('carries what the tools found into the thread when the answer is opened as one', async () => {
    const p = SET.prompts.find((x) => x.id === 'weather-city') as Prompt;
    const { w, evs } = await play2(p);
    const done = evs.at(-1);
    if (done?.type !== 'done' || !done.answer_id) throw new Error('no answer id');
    const open = evs.find((e) => e.type === 'surface_open');
    const res = await post(w.app, '/keystone/answer/thread', {
      question: p.q,
      answer: 'Answer for weather-city.',
      answer_id: done.answer_id,
      surface_id: open?.type === 'surface_open' ? open.surface.id : undefined,
    });
    expect(res.status).toBe(201);
    const { thread_id } = (await res.json()) as { thread_id: string };
    const msgs = await w.threads.messages(thread_id);
    const parts = msgs.find((m) => m.role === 'assistant')?.parts ?? [];
    expect(parts.map((x) => x.type)).toEqual(['tool_call', 'tool_result', 'text']);
  });
});

describe('what the model is given', () => {
  it('describes the six data tools briefly: the tool block stays within a fixed token budget', async () => {
    const k = kit();
    const defs = k.toolbox.defs();
    expect(defs.map((d) => d.name)).toEqual([
      'lookup_weather',
      'lookup_stocks',
      'guide_search',
      'workspace_search',
      'web_search',
      'web_fetch',
    ]);
    const tokens = Math.ceil(JSON.stringify(defs).length / 4);
    // About 700 tokens for six tools; the surface_emit card tool is the existing budget and is not counted here.
    expect(tokens).toBeLessThan(800);
  });

  it('offers a web tool only while the registry still holds it (a tool the person disabled is not offered)', () => {
    const k = kit();
    const bare = new KeystoneToolbox();
    bare.bind({
      tools: new ToolRegistry(),
      gate: () => undefined,
      online: async () => true,
      web: null,
      guide: new GuideStore(),
    });
    expect(bare.defs().map((d) => d.name)).toEqual(['workspace_search']);
    expect(k.toolbox.defs().length).toBe(6);
  });

  it('serves the guide to a thread’s model too, from the passages the app pushed (the same registered tool)', async () => {
    const k = kit();
    const spec = k.registry.get('guide_search') as ToolSpec;
    const out = (await spec.execute(
      { query: 'float a window' },
      { idempotencyKey: 'k', signal: new AbortController().signal, scope: {} },
    )) as { ok: boolean; passages: { title: string }[] };
    expect(out.ok).toBe(true);
    expect(out.passages[0]?.title).toBe('Panes and floating windows');
    const none = (await spec.execute(
      { query: 'quantum chromodynamics' },
      { idempotencyKey: 'k', signal: new AbortController().signal, scope: {} },
    )) as { ok: boolean };
    expect(none.ok).toBe(false);
  });
});
