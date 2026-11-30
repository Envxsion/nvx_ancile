/**
 * ------------------------------------------------------------------
 *  Title    |  How reliable each source has been for you
 *  Ref      |  WB2 §3 (Reliability) · IL1 · research search-layer.md §4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Rank by what held up, not only by position: a result
 *           |  that was cited and kept, or passed a fact check, counts
 *           |  for its engines and its site; one that was contradicted
 *           |  counts against them. No model is called for any of it.
 *  How      |  Counts per (engine, kind) and per (site, kind), kept in
 *           |  core.search_reliability, halved every 60 days so old
 *           |  news fades. The score is the lower bound of a Wilson
 *           |  interval (Evan Miller, "How not to sort by average
 *           |  rating"), so a few lucky outcomes do not outrank a long
 *           |  record. A kept result's credit is split among the
 *           |  engines that returned it. A few per cent of routine
 *           |  queries explore: an engine's factor is drawn from its
 *           |  Beta record instead (Thompson sampling), so a new or
 *           |  unlucky source still gets a fair chance. A trial (a
 *           |  test notebook, a live test, a Flow lab run) counts a
 *           |  tenth. Each change is published as
 *           |  search.reliability.changed (numbers only) for IL1.
 *  Note     |  Only the site is stored, never the address or a query.
 * ------------------------------------------------------------------
 */

import type { WebEngineId, WebOutcome, WebSearchKind } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { siteOf } from './merge';

export interface Counts {
  kept: number;
  contradicted: number;
  cited: number;
  updated_at: number;
}

export interface ReliabilityStore {
  all(): Promise<{ subject: string; kind: WebSearchKind; counts: Counts }[]>;
  put(subject: string, kind: WebSearchKind, counts: Counts): Promise<void>;
}

export class MemoryReliabilityStore implements ReliabilityStore {
  rows = new Map<string, { subject: string; kind: WebSearchKind; counts: Counts }>();
  async all() {
    return [...this.rows.values()];
  }
  async put(subject: string, kind: WebSearchKind, counts: Counts) {
    this.rows.set(`${subject}|${kind}`, { subject, kind, counts: { ...counts } });
  }
}

export class PgReliabilityStore implements ReliabilityStore {
  constructor(private readonly sql: Sql) {}
  async all() {
    const rows = await this.sql<
      {
        subject: string;
        kind: WebSearchKind;
        kept: number;
        contradicted: number;
        cited: number;
        updated_at: Date;
      }[]
    >`select subject, kind, kept, contradicted, cited, updated_at from core.search_reliability`;
    return rows.map((r) => ({
      subject: r.subject,
      kind: r.kind,
      counts: {
        kept: Number(r.kept),
        contradicted: Number(r.contradicted),
        cited: Number(r.cited),
        updated_at: new Date(r.updated_at).getTime(),
      },
    }));
  }
  async put(subject: string, kind: WebSearchKind, c: Counts) {
    await this.sql`
      insert into core.search_reliability (subject, kind, kept, contradicted, cited, updated_at)
      values (${subject}, ${kind}, ${c.kept}, ${c.contradicted}, ${c.cited}, ${new Date(c.updated_at)})
      on conflict (subject, kind) do update set kept = excluded.kept, contradicted = excluded.contradicted,
        cited = excluded.cited, updated_at = excluded.updated_at`;
  }
}

/** The lower bound of the Wilson score interval for `pos` good of `n`, at 95%. */
export function wilsonLower(pos: number, n: number, z = 1.96): number {
  if (n <= 0) return 0;
  const p = pos / n;
  const z2 = z * z;
  return Math.max(0, (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / (1 + z2 / n));
}

/** A draw from Beta(a, b) for a, b ≥ 1 (two Gamma draws, Marsaglia and Tsang). */
export function betaSample(a: number, b: number, random: () => number): number {
  const gamma = (k: number): number => {
    if (k < 1) return gamma(k + 1) * random() ** (1 / k);
    const d = k - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x: number;
      let v: number;
      do {
        const u1 = random() || 1e-12;
        const u2 = random();
        x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      const u = random();
      if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  };
  const x = gamma(a);
  const y = gamma(b);
  return x / (x + y);
}

export const HALF_LIFE_DAYS = 60;
/** The share of routine queries that explore (IL1's exploration share). */
export const EXPLORE_SHARE = 0.05;
const TRIAL_WEIGHT = 0.1;

const engineKey = (e: WebEngineId) => `engine:${e}`;
const siteKey = (s: string) => `site:${s}`;

export interface ReliabilityDeps {
  now?: () => number;
  random?: () => number;
  publish?: (payload: {
    engine: WebEngineId;
    kind: WebSearchKind;
    kept: number;
    contradicted: number;
    score: number;
  }) => void;
}

export class Reliability {
  private rows = new Map<string, Counts>();
  private loaded: Promise<void> | null = null;
  private readonly now: () => number;
  private readonly random: () => number;

  constructor(
    private readonly store: ReliabilityStore,
    private readonly deps: ReliabilityDeps = {},
  ) {
    this.now = deps.now ?? Date.now;
    this.random = deps.random ?? Math.random;
  }

  load(): Promise<void> {
    this.loaded ??= this.store
      .all()
      .then((rows) => {
        for (const r of rows) this.rows.set(`${r.subject}|${r.kind}`, r.counts);
      })
      .catch(() => undefined);
    return this.loaded;
  }

  private decayed(c: Counts | undefined): Counts {
    if (!c) return { kept: 0, contradicted: 0, cited: 0, updated_at: this.now() };
    const days = Math.max(0, (this.now() - c.updated_at) / 86_400_000);
    const f = 0.5 ** (days / HALF_LIFE_DAYS);
    return { kept: c.kept * f, contradicted: c.contradicted * f, cited: c.cited * f, updated_at: this.now() };
  }

  counts(subject: string, kind: WebSearchKind): Counts {
    return this.decayed(this.rows.get(`${subject}|${kind}`));
  }

  /** The Wilson lower bound of kept over kept and contradicted; null with no outcome yet. */
  score(subject: string, kind: WebSearchKind): number | null {
    const c = this.counts(subject, kind);
    const n = c.kept + c.contradicted;
    return n < 0.5 ? null : wilsonLower(c.kept, n);
  }

  engineScore(engine: WebEngineId, kind: WebSearchKind): number | null {
    return this.score(engineKey(engine), kind);
  }

  /** Should this query explore? (A few per cent of routine queries; never a critical one.) */
  explores(critical = false): boolean {
    return !critical && this.random() < EXPLORE_SHARE;
  }

  /**
   * An engine's factor in ranking, 0.5 to 1.5: 1 with no record, else 0.5 plus its score's share of 1 (a
   * Wilson bound of 0.5 is neutral, so a good long record lifts and a poor one sinks). Exploring, the
   * factor is drawn from its Beta record instead.
   */
  engineFactor(engine: WebEngineId, kind: WebSearchKind, explore: boolean): number {
    const c = this.counts(engineKey(engine), kind);
    if (explore) return 0.5 + betaSample(c.kept + 1, c.contradicted + 1, this.random);
    const s = this.score(engineKey(engine), kind);
    return s === null ? 1 : 0.5 + s;
  }

  /** A site's nudge, 0.85 to 1.15: neutral with no record. */
  siteFactor(site: string, kind: WebSearchKind): number {
    const s = this.score(siteKey(site), kind);
    return s === null ? 1 : 0.85 + 0.3 * s;
  }

  /** Count what happened to one result. */
  async record(o: WebOutcome): Promise<void> {
    await this.load();
    const w = o.trial ? TRIAL_WEIGHT : 1;
    const site = siteOf(o.url);
    const bump = async (subject: string, share: number) => {
      const c = this.counts(subject, o.kind);
      if (o.outcome === 'kept') c.kept += w * share;
      else if (o.outcome === 'contradicted') c.contradicted += w * share;
      else if (o.outcome === 'dead') c.contradicted += 0.5 * w * share;
      else c.cited += w * share;
      this.rows.set(`${subject}|${o.kind}`, c);
      await this.store.put(subject, o.kind, c).catch(() => undefined);
      return c;
    };
    if (site) await bump(siteKey(site), 1);
    // A dead link says something about the site, not about the engines that found it.
    if (o.outcome === 'dead') return;
    const share = 1 / o.engines.length;
    for (const e of new Set(o.engines)) {
      const c = await bump(engineKey(e), share);
      this.deps.publish?.({
        engine: e,
        kind: o.kind,
        kept: Math.round(c.kept * 100) / 100,
        contradicted: Math.round(c.contradicted * 100) / 100,
        score: Math.round((this.engineScore(e, o.kind) ?? 0) * 1000) / 1000,
      });
    }
  }
}
