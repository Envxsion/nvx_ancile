/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Settings › Search the web
 *  Ref      |  UR3 · WB2a · contracts/searchLook.ts (searchSettings)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the panel's contract declares: the sources,
 *           |  a resting source, a key needed, SearXNG set by the
 *           |  environment, loading, an error, Core away and a private
 *           |  notebook open.
 *  How      |  Fixtures only: SearchSettingsView is drawn from plain
 *           |  data, so no story calls Core.
 * ------------------------------------------------------------------
 */

import type { WebEngineInfo, WebRotationView, WebSearchSettingsView } from '@nvx/contracts';
import type { ComponentProps, ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { searchSettings } from '../contracts/searchLook';
import { SearchSettingsView } from './SearchSettings';

// The tile scrolls on purpose: the panel is read by scrolling, as it is in Settings.
const wrap = (node: ReactNode) => (
  <div style={{ padding: 12, minWidth: 0, height: '100%', boxSizing: 'border-box', overflow: 'auto' }}>
    {node}
  </div>
);

/* ---- Settings › Search the web ------------------------------------------------- */

const engine = (over: Partial<WebEngineInfo>): WebEngineInfo => ({
  id: 'wikipedia',
  name: 'Wikipedia',
  kinds: ['reference'],
  tier: 'free',
  key: 'none',
  credential: null,
  key_set: false,
  enabled: true,
  state: 'ready',
  rested_until: null,
  rest_reason: null,
  note: null,
  terms: 'Text under CC BY-SA; name the article and link it.',
  terms_url: 'https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use',
  rate: 'one every 1 s, one at a time',
  quota: null,
  cost_per_query_usd: null,
  reliability: null,
  ...over,
});

const engines = (c: StoryCtx): WebEngineInfo[] => [
  engine({ reliability: 0.82 }),
  engine({ id: 'crossref', name: 'Crossref', kinds: ['academic'] }),
  engine({ id: 'arxiv', name: c.hard ? c.str.german : 'arXiv', kinds: ['academic'] }),
  engine({ id: 'searxng', name: 'Your SearXNG', state: 'no_address' }),
  engine({
    id: 'brave',
    name: 'Brave Search',
    tier: 'free_tier',
    key: 'required',
    credential: 'brave',
    state: 'no_key',
    quota: { period: 'month', used: 0, limit: 1000 },
    cost_per_query_usd: 0.005,
  }),
  engine({
    id: 'kagi',
    name: 'Kagi',
    tier: 'paid',
    key: 'required',
    credential: 'kagi',
    key_set: true,
    cost_per_query_usd: 0.012,
  }),
];

const settingsView = (over: Partial<WebSearchSettingsView> = {}): WebSearchSettingsView => ({
  settings: {
    off: [],
    searxng_url: null,
    proxy_url: null,
    contact: null,
    show_queries: 'private',
    model_search: true,
    free_web: true,
    paid: true,
  },
  searxng: { url: null, from_environment: false },
  ...over,
});

const entry = (c: StoryCtx, over: Partial<WebRotationView['entries'][number]>) => ({
  engine: 'ddgs' as const,
  name: 'Free web search',
  lane: 'free' as const,
  position: 1,
  state: 'ready' as const,
  rested_until: null,
  quota: { period: 'day' as const, used: 42, limit: 500 },
  last_asked_at: c.ago(2 * 60_000),
  last_answered_at: c.ago(2 * 60_000),
  answered: 31,
  ...over,
});

const rotation = (c: StoryCtx): WebRotationView => ({
  free_web: true,
  last: { engine: 'ddgs', name: 'Free web search', at: c.ago(2 * 60_000), kind: 'general' },
  entries: [
    entry(c, {}),
    entry(c, {
      engine: 'wikipedia',
      name: 'Wikipedia',
      lane: 'niche',
      position: 2,
      quota: null,
      answered: 4,
    }),
    entry(c, {
      engine: 'searxng',
      name: 'Your SearXNG',
      position: null,
      state: 'no_address',
      quota: null,
      last_asked_at: null,
      last_answered_at: null,
      answered: 0,
    }),
  ],
  add: [
    {
      engine: 'tavily',
      name: 'Tavily',
      done: false,
      how: 'Open Tavily under Sources, choose Details and paste your key. Its 1,000 free searches a month are counted and used before any paid source.',
    },
    {
      engine: 'searxng',
      name: 'Your SearXNG',
      done: false,
      how: 'Enter its address under Your SearXNG, and turn on JSON output in its settings.yml (search, formats, json).',
    },
  ],
});

const panel = (c: StoryCtx, over: Partial<ComponentProps<typeof SearchSettingsView>> = {}) =>
  wrap(
    <SearchSettingsView
      state="ready"
      engines={engines(c)}
      rotation={rotation(c)}
      view={settingsView()}
      userAgent="NVXAncile/0.2.0 (+https://ancile.nvx.sh; self-hosted; bot)"
      onToggle={() => undefined}
      onSave={() => undefined}
      onKey={() => undefined}
      {...over}
    />,
  );

const settingsStories = defineStories({
  id: 'search.settings',
  title: 'Search the web (Settings)',
  minTile: [340, 900],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'low' },
  contract: searchSettings,
  states: {
    loading: (c) => panel(c, { state: 'loading' }),
    empty: na('Every install has the built-in sources, so the list is never empty.'),
    error: (c) => panel(c, { state: 'error', error: new Error('The search settings could not be read') }),
    partial: na('The list comes whole from Core, or not at all (the error state).'),
    cancelled: na('Each change saves at once and can be switched back; there is nothing to cancel.'),
    offline: (c) => panel(c, { state: 'offline' }),
    private: (c) => panel(c, { privateOpen: true }),
    noKey: (c) => panel(c),
    overBudget: na('Spend is shown per source in its details; there is no budget state here.'),
    modelUnavailable: na('No model is used by this panel.'),
    sources: (c) => panel(c),
    restedSource: (c) =>
      panel(c, {
        engines: [
          engine({ state: 'rested', rest_reason: 'rate', rested_until: c.ago(-20 * 60_000) }),
          engine({
            id: 'crossref',
            name: 'Crossref',
            state: 'rested',
            rest_reason: 'parse',
            rested_until: c.ago(-30 * 60_000),
            note: 'Crossref’s replies changed shape.',
          }),
        ],
      }),
    keyNeeded: (c) => panel(c, { engines: engines(c).filter((e) => e.key !== 'none') }),
    fromEnvironment: (c) =>
      panel(c, { view: settingsView({ searxng: { url: 'http://localhost:8080', from_environment: true } }) }),
  },
});

export default settingsStories;
