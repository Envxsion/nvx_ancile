/**
 * ------------------------------------------------------------------
 *  Title    |  The view service: what the tool and the routes share
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §2.4, §3.3, §8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Run a view for a scope, vet a data spec before it is
 *           |  stored (the rules that need the data), hand back the
 *           |  digest a model asked for when the scope allows it, and
 *           |  note what the surface saved.
 *  How      |  run() is the registry plus the notebook's privacy. vet()
 *           |  runs the view once (no model), applies checkViewData to
 *           |  what came back, and, with `peek`, writes the digest of
 *           |  at most 120 tokens unless the notebook keeps its data on
 *           |  this computer (the private rule: any doubt counts as
 *           |  private). saved() adds what the call spared the model to
 *           |  core.surface_view_savings, by view and day, so RF1 can
 *           |  report a measured number.
 *  Note     |  The tokens a surface spares are the table or prose the
 *           |  model would otherwise have written to show the same
 *           |  rows, less the call it wrote instead. Counts only reach
 *           |  the table: no row, no title, no thread id.
 * ------------------------------------------------------------------
 */

import {
  type CheckedSurface,
  checkViewData,
  estimateTokens,
  formatValue,
  isViewKind,
  type SurfaceProblem,
  type ViewData,
  type ViewFinding,
  type ViewKind,
  type ViewLookup,
  type ViewResult,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import { digestAllowed, digestOf } from './peek';
import type { ViewRegistry } from './registry';
import { findRun } from './runs';

export interface ViewScopeIn {
  threadId: string | null;
  notebookId: string | null;
  tz?: string | undefined;
  /** PX4: the run that is asking: "the last run" is never this one. */
  runId?: string | null | undefined;
}

export interface Vetted {
  problems: SurfaceProblem[];
  /** At most 120 tokens of figures, when the model asked and the scope allows. */
  digest?: string;
  /** Why no digest was given, in words the model can act on. */
  digestRefused?: string;
  /** PX4: the call with what it meant made exact ("the last run" as that run's id), so it draws the same later. */
  call?: CheckedSurface;
  /** Tokens this surface spares the model, estimated from what it would have written. */
  saved: number;
}

type DataSpec = {
  view: string;
  params?: Record<string, unknown>;
  split?: string;
  lead?: ViewFinding;
  peek?: boolean;
};

/** What a model would have written to show these rows itself: a Markdown table or a few lines of prose. */
export function equivalentTokens(data: ViewData): number {
  let chars = 0;
  if (data.shape === 'series')
    for (const s of data.series)
      for (const p of s.points) chars += String(p.x).length + formatValue(data.y.format, p.y).length + 6;
  else if (data.shape === 'rows')
    for (const r of data.rows.slice(0, 200))
      chars += Object.values(r).reduce<number>((n, v) => n + String(v ?? '').length + 3, 3);
  else if (data.shape === 'events') for (const e of data.events) chars += e.label.length + e.at.length + 12;
  else for (const i of data.items) chars += i.label.length + formatValue(i.format, i.value).length + 12;
  return estimateTokens('x'.repeat(chars));
}

export class ViewService {
  constructor(
    readonly d: {
      registry: ViewRegistry;
      sql: Sql;
      workspaceId: string;
      keepsLocal(scope: { threadId: string | null; notebookId: string | null }): Promise<boolean>;
      now?: () => number;
    },
  ) {}

  get lookup(): ViewLookup {
    return this.d.registry.lookup;
  }

  async run(
    view: string,
    params: Record<string, unknown> | undefined,
    scope: ViewScopeIn,
    ask: { split?: string | undefined; lead?: ViewFinding | undefined } = {},
  ): Promise<ViewResult> {
    const priv = await this.d
      .keepsLocal({ threadId: scope.threadId, notebookId: scope.notebookId })
      .catch(() => true);
    return this.d.registry.run(
      view,
      params,
      {
        tz: scope.tz ?? 'UTC',
        threadId: scope.threadId,
        notebookId: scope.notebookId,
        private: priv,
        runId: scope.runId ?? null,
      },
      this.d.workspaceId,
      this.d.sql,
      ask,
    );
  }

  /** The rules that need the data, run once with no model; then the digest, if asked for and allowed. */
  async vet(call: CheckedSurface, scope: ViewScopeIn): Promise<Vetted> {
    if (!isViewKind(call.kind)) return { problems: [], saved: 0 };
    let spec = call.spec as DataSpec;
    let pinned: CheckedSurface | undefined;
    let result: ViewResult;
    try {
      // "The last run" is fixed to one run now: the card is stored and drawn later, when a newer run may exist.
      if (spec.view === 'runs.timeline' && (spec.params?.run ?? 'latest') === 'latest') {
        const found = await findRun('latest', {
          sql: this.d.sql,
          workspaceId: this.d.workspaceId,
          threadId: scope.threadId,
          notebookId: scope.notebookId,
          runId: scope.runId ?? null,
        });
        if (found.runId) {
          spec = { ...spec, params: { ...spec.params, run: found.runId } };
          pinned = { ...call, spec } as CheckedSurface;
        }
      }
      result = await this.run(spec.view, spec.params, scope, { split: spec.split, lead: spec.lead });
    } catch (err) {
      const title = (err as { title?: string }).title ?? 'it failed';
      return {
        saved: 0,
        problems: [
          {
            code: 'no_data',
            where: 'view',
            message: `The data for ${spec.view} could not be read just now (${title}). Say it in words, or try once more in a moment.`,
          },
        ],
      };
    }
    const def = this.lookup.get(spec.view);
    const problems = def ? checkViewData(def, call.kind as ViewKind, result.data, { minPoints: 2 }) : [];
    if (problems.length) return { problems, saved: 0 };
    const saved = Math.max(0, equivalentTokens(result.data) - estimateTokens(JSON.stringify(call)));
    const pin = pinned ? { call: pinned } : {};
    if (!spec.peek || !def) return { problems: [], saved, ...pin };
    const keepsLocal = result.private;
    return digestAllowed(def, { keepsLocal })
      ? { problems: [], saved, ...pin, digest: digestOf(result.data) }
      : {
          problems: [],
          saved,
          ...pin,
          digestRefused:
            'This notebook keeps its data on this computer, so no digest of it is given to a model. The surface is drawn as usual; say in words only what the person asked.',
        };
  }

  /** Add what a surface spared to the day's count for its view. Never throws: a count must not fail a surface. */
  async saved(view: string, tokens: number): Promise<void> {
    if (tokens <= 0) return;
    const day = new Date((this.d.now ?? Date.now)()).toISOString().slice(0, 10);
    await this.d.sql`
      insert into core.surface_view_savings (workspace_id, view, day, surfaces, tokens_saved)
      values (${this.d.workspaceId}, ${view}, ${day}, 1, ${tokens})
      on conflict (workspace_id, view, day)
      do update set surfaces = core.surface_view_savings.surfaces + 1,
                    tokens_saved = core.surface_view_savings.tokens_saved + excluded.tokens_saved`.catch(
      () => undefined,
    );
  }
}
