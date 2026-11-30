/**
 * ------------------------------------------------------------------
 *  Title    |  The view registry
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.3, §9.2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A view is a named, typed query a feature registers. The
 *           |  surface stores its name and params (a few bytes); Core
 *           |  fills the data when the surface is drawn, so it is
 *           |  current and the model never sees it.
 *  How      |  registerView(def, run) takes the declarative def from
 *           |  contracts (surface-views.ts) and the feature's query,
 *           |  and refuses a def with no params schema, row cap,
 *           |  private rule, sample, phrases or text form. run(id,
 *           |  params, scope) parses the params with the view's own
 *           |  strict schema, answers from a 30 second cache by view
 *           |  and params, runs the query under a deadline, caps rows
 *           |  and downsamples series to the width a chart is drawn at,
 *           |  and returns the data with the sentence Core wrote from
 *           |  it (findings.ts) and the time it is as of.
 *  Note     |  The registry is the checker's lookup too, so an
 *           |  extension's view joins by registering here. A view's
 *           |  failure is an AncileError the route shows; the query's
 *           |  own error text is logged, never shown.
 * ------------------------------------------------------------------
 */

import {
  VIEW_LIMITS,
  type ViewData,
  ViewData as ViewDataSchema,
  type ViewDef,
  type ViewFinding,
  type ViewLookup,
  type ViewResult,
  viewDataText,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import { capSeries } from './downsample';
import { surfaceViewFailed, surfaceViewParams, surfaceViewSlow, surfaceViewUnknown } from './errors';
import { headlineFor } from './findings';

/** What a view's query may read: the database, who it is for, and where the question is asked. */
export interface ViewRunContext {
  sql: Sql;
  workspaceId: string;
  /** The person's time zone, so a day is their day. */
  tz: string;
  threadId: string | null;
  notebookId: string | null;
  now: () => number;
  signal: AbortSignal;
  /** PX4: the run that is asking (a model's call), so "the last run" is never the run asking. */
  runId?: string | null;
}

/** The question around a run that is not a param: how a chart splits, and what leads. */
export interface ViewAsk {
  split?: string | undefined;
  lead?: ViewFinding | undefined;
}

export type ViewRunner = (
  params: Record<string, unknown>,
  ctx: ViewRunContext,
  ask: ViewAsk,
) => Promise<ViewData>;

export interface ViewScope {
  tz: string;
  threadId: string | null;
  notebookId: string | null;
  /** The notebook keeps its data on this computer. */
  private: boolean;
  /** PX4: the run that is asking, when a model is (a route that draws a stored surface has none). */
  runId?: string | null;
}

interface Entry {
  def: ViewDef;
  run: ViewRunner;
}

interface Cached {
  at: number;
  data: ViewData;
}

const MAX_CACHED = 200;

/** A def is complete or it is a bug in the build, found at start-up and by the contract test. */
export function assertComplete(def: ViewDef): void {
  const bad = (what: string) => {
    throw new Error(`view ${def.id} has no ${what}`);
  };
  if (!def.params || typeof def.params.safeParse !== 'function') bad('params schema');
  if (!(def.rowCap > 0)) bad('row cap');
  if (def.privateRule !== 'digest_local_only' && def.privateRule !== 'never') bad('private rule');
  if (!def.phrases?.length) bad('phrases');
  if (!def.sample || !ViewDataSchema.safeParse(def.sample).success) bad('gallery sample');
  if (typeof def.describe !== 'function' || !def.describe({}).trim()) bad('text form');
  if (def.sample.shape !== def.shape) bad('sample of its own shape');
}

export class ViewRegistry {
  private readonly views = new Map<string, Entry>();
  private readonly cache = new Map<string, Cached>();
  private readonly now: () => number;
  private readonly cacheMs: number;
  private readonly deadlineMs: number;

  constructor(o: { now?: () => number; cacheMs?: number; deadlineMs?: number } = {}) {
    this.now = o.now ?? Date.now;
    this.cacheMs = o.cacheMs ?? VIEW_LIMITS.cacheMs;
    this.deadlineMs = o.deadlineMs ?? VIEW_LIMITS.deadlineMs;
  }

  register(def: ViewDef, run: ViewRunner): void {
    assertComplete(def);
    if (this.views.has(def.id)) throw new Error(`view ${def.id} is registered twice`);
    this.views.set(def.id, { def, run });
  }

  /** The lookup the checker uses (Core and the tool), so a spec names only a view that is here. */
  readonly lookup: ViewLookup = {
    get: (id) => this.views.get(id)?.def,
    list: () => [...this.views.values()].map((e) => e.def),
  };

  list(): ViewDef[] {
    return [...this.views.values()].map((e) => e.def);
  }

  /** Forget cached answers (a feature that knows its data changed may call this). */
  invalidate(id?: string): void {
    for (const k of [...this.cache.keys()]) if (!id || k.includes(`|${id}|`)) this.cache.delete(k);
  }

  /** Run a view: the data, the sentence Core wrote from it, and when it is as of. */
  async run(
    id: string,
    raw: Record<string, unknown> | undefined,
    scope: ViewScope,
    workspaceId: string,
    sql: Sql,
    ask: ViewAsk = {},
  ): Promise<ViewResult> {
    const e = this.views.get(id);
    if (!e) throw surfaceViewUnknown(id);
    const parsed = e.def.params.safeParse(raw ?? {});
    if (!parsed.success)
      throw surfaceViewParams(
        id,
        parsed.error.issues.map((i) => `${['params', ...i.path].join('.')}: ${i.message}.`),
      );
    const params = parsed.data;
    const key = [
      workspaceId,
      '',
      `|${id}|`,
      JSON.stringify(params, Object.keys(params).sort()),
      ask.split ?? '',
      scope.tz,
      scope.threadId ?? '',
      scope.notebookId ?? '',
      scope.runId ?? '',
    ].join('~');
    let hit = this.cache.get(key);
    if (!hit || this.now() - hit.at > this.cacheMs) {
      const data = await this.query(e, params, scope, workspaceId, sql, ask);
      hit = { at: this.now(), data };
      this.cache.delete(key);
      this.cache.set(key, hit);
      if (this.cache.size > MAX_CACHED) this.cache.delete(this.cache.keys().next().value as string);
    }
    return this.result(e.def, params, hit, scope, ask);
  }

  private async query(
    e: Entry,
    params: Record<string, unknown>,
    scope: ViewScope,
    workspaceId: string,
    sql: Sql,
    ask: ViewAsk,
  ): Promise<ViewData> {
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ac.abort();
        reject(surfaceViewSlow(e.def.id, this.deadlineMs));
      }, this.deadlineMs);
    });
    try {
      const data = await Promise.race([
        e.run(
          params,
          {
            sql,
            workspaceId,
            tz: scope.tz,
            threadId: scope.threadId,
            notebookId: scope.notebookId,
            runId: scope.runId ?? null,
            now: this.now,
            signal: ac.signal,
          },
          ask,
        ),
        slow,
      ]);
      return data;
    } catch (err) {
      if ((err as { code?: string }).code?.startsWith('surface.')) throw err;
      // The query's own error text can hold SQL and names: it is logged by the caller's logger, never shown.
      throw surfaceViewFailed(e.def.id);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private result(
    def: ViewDef,
    params: Record<string, unknown>,
    hit: Cached,
    scope: ViewScope,
    ask: ViewAsk,
  ): ViewResult {
    let data = hit.data;
    let truncated = false;
    if (data.shape === 'series') {
      const c = capSeries(data, VIEW_LIMITS.points);
      data = c.data;
      truncated = c.cut;
    } else if (data.shape === 'rows') {
      const cap = Math.min(def.rowCap, VIEW_LIMITS.rows);
      if (data.rows.length > cap) {
        data = { ...data, rows: data.rows.slice(0, cap) };
        truncated = true;
      }
    } else if (data.shape === 'events' && data.events.length > VIEW_LIMITS.events) {
      data = { ...data, events: data.events.slice(0, VIEW_LIMITS.events) };
      truncated = true;
    }
    const title = def.describe(params);
    const h = headlineFor(def, title, data, ask.lead);
    return {
      view: def.id,
      params,
      title,
      data,
      headline: h.text,
      lead: h.lead,
      as_of: new Date(hit.at).toISOString(),
      truncated,
      private: scope.private,
      text: viewDataText(def, data, h.text),
    };
  }
}
