/**
 * ------------------------------------------------------------------
 *  Title    |  The search rotation: quality first, free engines taken
 *           |  in turn
 *  Ref      |  ROADMAP WB3 · docs/search.md (The rotation) · modelled
 *           |  on services/core/src/free (allowances, catalogue, rest)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  For a general or news question, which engines to ask
 *           |  and in what order, so the best engines go first and no
 *           |  free engine is leaned on until it throttles.
 *  How      |  Three lanes. Quality: engines on a key the person added
 *           |  (Brave, Exa, Tavily, Parallel, then, when paid engines
 *           |  are allowed, Kagi and Mojeek), a free allowance before a
 *           |  paid one. Free: no key or the person's own address
 *           |  (DuckDuckGo and others through DDGS, SearXNG, Marginalia,
 *           |  the Guardian for news). Niche: Wikipedia and Hacker
 *           |  News, kept for the kinds they suit and asked only last.
 *           |  Within a lane the engine asked longest ago goes first, an
 *           |  engine past 80% of its allowance goes after the others,
 *           |  and one that is resting is not in the order at all (the
 *           |  layer's health and allowance rules decide that). What
 *           |  held up for the person still weights the merged list
 *           |  (reliability.ts); this file only orders the asking.
 *  Note     |  State is engine ids, times and counts, never a query. It
 *           |  survives a restart (core.settings `search.rotation`).
 * ------------------------------------------------------------------
 */

import type {
  WebEngineId,
  WebEngineInfo,
  WebRotationEntry,
  WebRotationLane,
  WebRotationView,
  WebSearchKind,
  WebSearchSettings,
} from '@nvx/contracts';
import type { SettingsStore } from '../settings';
import { DAY, type Engine } from './engine';
import { DEFAULTS_BY_KIND } from './engines';

export const ROTATION_SETTING = 'search.rotation';

/** An engine past this much of its allowance goes after the others in its lane. */
export const LEAN_AT = 0.8;

/** The free lane, in the order a tie is broken (never asked yet). */
const FREE_LANE: readonly WebEngineId[] = ['ddgs', 'searxng', 'marginalia', 'guardian'];

interface EngineState {
  askedAt: number;
  answeredAt: number;
  answered: number;
}

interface Saved {
  engines: Partial<Record<WebEngineId, EngineState>>;
  last: { engine: WebEngineId; at: number; kind: WebSearchKind } | null;
}

export class SearchRotation {
  private engines = new Map<WebEngineId, EngineState>();
  private lastAnswer: Saved['last'] = null;
  private loaded: Promise<void> | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: { now?: () => number; settings?: SettingsStore } = {}) {
    this.now = deps.now ?? Date.now;
  }

  load(): Promise<void> {
    this.loaded ??= (async () => {
      const saved = await this.deps.settings?.get<Saved>(ROTATION_SETTING).catch(() => undefined);
      for (const [id, s] of Object.entries(saved?.engines ?? {}))
        if (s) this.engines.set(id as WebEngineId, { ...s });
      if (saved?.last) this.lastAnswer = saved.last;
    })();
    return this.loaded;
  }

  private save(): void {
    if (!this.deps.settings) return;
    const value: Saved = { engines: Object.fromEntries(this.engines), last: this.lastAnswer };
    void this.deps.settings.set(ROTATION_SETTING, value).catch(() => undefined);
  }

  private of(id: WebEngineId): EngineState {
    let s = this.engines.get(id);
    if (!s) {
      s = { askedAt: 0, answeredAt: 0, answered: 0 };
      this.engines.set(id, s);
    }
    return s;
  }

  /** The engine was asked (it answered or not): it goes to the back of its lane. */
  asked(id: WebEngineId): void {
    this.of(id).askedAt = this.now();
  }

  /** The engine gave results for a question of this kind. */
  answered(id: WebEngineId, kind: WebSearchKind): void {
    const s = this.of(id);
    s.answeredAt = this.now();
    s.answered += 1;
    this.lastAnswer = { engine: id, at: s.answeredAt, kind };
    this.save();
  }

  askedAt(id: WebEngineId): number {
    return this.engines.get(id)?.askedAt ?? 0;
  }

  stateOf(id: WebEngineId): EngineState {
    return this.engines.get(id) ?? { askedAt: 0, answeredAt: 0, answered: 0 };
  }

  last(): Saved['last'] {
    return this.lastAnswer;
  }
}

/** An engine that is ready to be asked now, with the key it will use and how much of its allowance is gone. */
export interface Candidate {
  e: Engine;
  key: string | undefined;
  /** 0 to 1; 0 when it has no allowance. */
  used: number;
}

export interface Lanes {
  quality: Candidate[];
  free: Candidate[];
  niche: Candidate[];
}

/** Which lane an engine is in for a general or news question. */
export function laneOf(e: Pick<Engine, 'id' | 'tier' | 'key'>): WebRotationLane {
  if (FREE_LANE.includes(e.id)) return 'free';
  if (e.key === 'required' && (e.tier === 'free_tier' || e.tier === 'paid')) return 'quality';
  return 'niche';
}

/** The lanes for a kind, each in the order to ask: longest since asked first, a leaned-on engine after. */
export function plan(kind: WebSearchKind, ready: readonly Candidate[], rot: SearchRotation): Lanes {
  const members = new Set<WebEngineId>(DEFAULTS_BY_KIND[kind]);
  const lanes: Lanes = { quality: [], free: [], niche: [] };
  for (const c of ready) {
    const lane = laneOf(c.e);
    // Quality engines are named by their kinds, not by the kind's default list; the others by the list.
    if (lane === 'quality' ? c.e.kinds.includes(kind) : members.has(c.e.id)) lanes[lane].push(c);
  }
  const turn = (c: Candidate) => rot.askedAt(c.e.id) + (c.used >= LEAN_AT ? DAY : 0);
  const tier = (c: Candidate) => (c.e.tier === 'paid' ? 1 : 0);
  // Paid engines go by price (an unknown price last); a free allowance is spent first, in turn.
  const price = (c: Candidate) =>
    c.e.tier === 'paid' ? (c.e.costPerQueryUsd ?? Number.POSITIVE_INFINITY) : 0;
  const fixed = (c: Candidate) => Math.max(0, FREE_LANE.indexOf(c.e.id));
  lanes.quality.sort((a, b) => tier(a) - tier(b) || cmp(price(a), price(b)) || turn(a) - turn(b));
  lanes.free.sort((a, b) => turn(a) - turn(b) || fixed(a) - fixed(b));
  const order = DEFAULTS_BY_KIND[kind];
  lanes.niche.sort((a, b) => order.indexOf(a.e.id) - order.indexOf(b.e.id));
  return lanes;
}

/** A comparison that is 0 for two infinities (Infinity - Infinity is NaN). */
const cmp = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);

const iso = (ms: number) => (ms > 0 ? new Date(ms).toISOString() : null);

/** What Settings draws: the order the next general question asks, and which engine answered last. */
export function rotationView(a: {
  infos: readonly WebEngineInfo[];
  lanes: Lanes;
  rot: SearchRotation;
  settings: WebSearchSettings;
  searxngUrl: string | null;
}): WebRotationView {
  const order = [...a.lanes.quality, ...a.lanes.free, ...a.lanes.niche].map((c) => c.e.id);
  const kindGeneral = new Set<WebEngineId>(DEFAULTS_BY_KIND.general);
  const entries: WebRotationEntry[] = [];
  for (const info of a.infos) {
    const lane = laneOf({ id: info.id as Engine['id'], tier: info.tier, key: info.key });
    // Quiet: a quality engine with no key is not part of the rotation; the "add" list says how to join it.
    if (lane === 'quality' ? !(info.key_set && info.kinds.includes('general')) : !kindGeneral.has(info.id))
      continue;
    const s = a.rot.stateOf(info.id);
    const at = order.indexOf(info.id);
    entries.push({
      engine: info.id,
      name: info.name,
      lane,
      position: at >= 0 ? at + 1 : null,
      state: info.state,
      rested_until: info.rested_until,
      quota: info.quota,
      last_asked_at: iso(s.askedAt),
      last_answered_at: iso(s.answeredAt),
      answered: s.answered,
    });
  }
  entries.sort((x, y) => (x.position ?? 99) - (y.position ?? 99));
  const last = a.rot.last();
  const name = (id: WebEngineId) => a.infos.find((i) => i.id === id)?.name ?? id;
  const has = (id: WebEngineId) => a.infos.find((i) => i.id === id)?.key_set === true;
  return {
    free_web: a.settings.free_web,
    last: last
      ? { engine: last.engine, name: name(last.engine), at: new Date(last.at).toISOString(), kind: last.kind }
      : null,
    entries,
    add: [
      {
        engine: 'tavily',
        name: 'Tavily',
        done: has('tavily'),
        how: 'Open Tavily under Sources, choose Details and paste your key. Its 1,000 free searches a month are counted and used before any paid source.',
      },
      {
        engine: 'searxng',
        name: 'Your SearXNG',
        done: !!a.searxngUrl,
        how: 'Enter its address under Your SearXNG, and turn on JSON output in its settings.yml (search, formats, json).',
      },
    ],
  };
}
