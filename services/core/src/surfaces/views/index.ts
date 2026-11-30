/**
 * ------------------------------------------------------------------
 *  Title    |  Registering the views DI3b ships
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One place that says which views exist and which query
 *           |  answers each, so the wiring registers them with one call
 *           |  and a test can walk the whole list.
 *  How      |  registerBuiltinViews(registry) pairs each def from
 *           |  contracts (surface-views.ts) with its query. A def with
 *           |  no query, or a query with no def, is a bug the test for
 *           |  this file finds.
 * ------------------------------------------------------------------
 */

import { SURFACE_VIEW_DEFS, type ViewDef } from '@nvx/contracts';
import { cacheView } from './cache';
import type { ViewRegistry, ViewRunner } from './registry';
import { recentView, timelineView } from './runs';
import { figuresView, rhythmView, spendView } from './usage';

/** Each view's query, by id. Every def in contracts has one entry here. */
export const VIEW_RUNNERS: Record<string, ViewRunner> = {
  'usage.spend': spendView,
  'usage.figures': figuresView,
  'runs.recent': recentView,
  'runs.timeline': timelineView,
  'cache.savings': cacheView,
  'usage.rhythm': rhythmView,
};

export function registerBuiltinViews(
  registry: ViewRegistry,
  defs: readonly ViewDef[] = SURFACE_VIEW_DEFS,
): void {
  for (const def of defs) {
    const run = VIEW_RUNNERS[def.id];
    if (!run) throw new Error(`view ${def.id} has no query`);
    registry.register(def, run);
  }
}
