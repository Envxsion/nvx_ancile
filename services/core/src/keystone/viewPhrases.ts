/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: how the words of a question set a view's parameters
 *  Ref      |  K4 · DI3c · spec DI3 §6.1 (rung 1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A view names itself with the phrases its definition
 *           |  carries ("what did this cost", "recent runs"). What the
 *           |  words of a question add is how far back to look, what to
 *           |  split by, whether to keep only the failed ones: that is
 *           |  here, one entry for each view, so the registry's
 *           |  definitions stay about data and not about the bar.
 *  How      |  declFor(def, extra) turns a registered view (its id, its
 *           |  phrases, the defaults its own params schema fills) and
 *           |  its entry here into the declaration the matcher reads
 *           |  (contracts/keystone-views.ts). A view with no entry still
 *           |  matches on its own phrases and its defaults. A view whose
 *           |  params cannot be filled from nothing is not offered.
 *  Note     |  The parameter names and values are the registry's own
 *           |  (DI3b: usage.spend {by, days, measure}, usage.figures
 *           |  {days}, runs.recent {days, failed}, runs.timeline {run},
 *           |  cache.savings {days}); change them here, in this one
 *           |  file, when a view's params change.
 * ------------------------------------------------------------------
 */

import type { KeystoneViewDecl, ViewParamValue } from '@nvx/contracts';

/** What the bar needs of a registered view: the registry's own ViewDef has all of it. */
export interface ViewDefLike {
  id: string;
  title: string;
  /** The kinds that can draw it; the first is what the bar draws. */
  kinds: readonly string[];
  /** Words a person types that name this view. */
  phrases: readonly string[];
  params: {
    safeParse(raw: unknown): { success: true; data: Record<string, unknown> } | { success: false };
  };
}

export interface ViewExtra {
  /** Where the data is from, for the line under the surface. */
  from: string;
  /** What the row says, parameters in braces (see KeystoneViewParams.label). */
  label?: string;
  names?: Record<string, Record<string, string>>;
  /** More words that name the view, beyond its own phrases. */
  phrases?: readonly string[];
  /** Words that choose a value of a parameter. */
  words?: Record<string, Record<string, readonly string[]>>;
  /** The time words set this parameter, to the smallest step that holds them. */
  time?: { param: string; steps: readonly number[] };
}

const DAYS = [1, 7, 30, 90] as const;
const COMPUTER = 'what NVX Ancile already measures on this computer';

export const VIEW_EXTRAS: Readonly<Record<string, ViewExtra>> = {
  'usage.spend': {
    from: 'your usage records',
    label: '{measure} by {by}, {window}',
    names: { measure: { cost: 'Spend', tokens: 'Tokens' } },
    phrases: [
      'spend',
      'spent',
      'spending',
      'cost',
      'costs',
      'paid',
      'bill',
      'usage',
      'money',
      'tokens',
      'token use',
    ],
    words: {
      by: { model: ['model', 'models'], day: ['day', 'daily'], engine: ['engine', 'engines'] },
      measure: { tokens: ['tokens', 'token'] },
    },
    time: { param: 'days', steps: DAYS },
  },
  'usage.figures': {
    from: 'your usage records',
    label: 'Spend, tokens and answers, {window}, against the days before',
    phrases: ['week over week', 'against last week', 'compared with last week'],
    time: { param: 'days', steps: [1, 7, 30] },
  },
  'runs.recent': {
    from: 'your run history',
    label: '{failed} runs, {window}',
    names: { failed: { true: 'Failed', false: 'Recent' } },
    phrases: ['runs', 'run', 'ran', 'agent runs', 'tasks'],
    words: { failed: { true: ['failed', 'fail', 'failing', 'failure', 'failures'] } },
    time: { param: 'days', steps: DAYS },
  },
  'runs.timeline': { from: 'your run history', label: 'What the latest run did, step by step' },
  'cache.savings': {
    from: 'your cache records',
    label: 'Is caching working, {window}',
    phrases: ['caching', 'cache'],
    time: { param: 'days', steps: [1, 7, 30] },
  },
  // DI3b's usage.rhythm: when NVX Ancile is used (it looks back at least a week, so no one-day step).
  'usage.rhythm': {
    from: 'your usage records',
    label: 'When you use NVX Ancile, {window}',
    phrases: ['rhythm', 'busiest', 'busy hours'],
    words: { measure: { cost: ['cost', 'spend'], tokens: ['tokens', 'token'] } },
    time: { param: 'days', steps: [7, 30, 90] },
  },
  'computer.resources': {
    from: COMPUTER,
    label: 'What this computer has and NVX Ancile uses',
    phrases: [
      'using disk',
      'using memory',
      'using ram',
      'disk space',
      'free disk',
      'free space',
      'free memory',
      'my ram',
      'my memory',
      'my disk',
      'vram',
      'gpu memory',
      'memory use',
      'ram use',
      'resources',
      'resource use',
    ],
  },
  'computer.fit': {
    from: COMPUTER,
    label: 'Which models fit this computer',
    phrases: ['fit', 'fits', 'fitting', 'models fit', 'can run', 'run locally', 'run on this'],
  },
};

const plain = (o: Record<string, unknown>): Record<string, ViewParamValue> =>
  Object.fromEntries(
    Object.entries(o).filter(
      (e): e is [string, ViewParamValue] =>
        typeof e[1] === 'string' || typeof e[1] === 'number' || typeof e[1] === 'boolean',
    ),
  );

/** The declaration the matcher reads for a registered view, or null when its params cannot be filled from nothing. */
export function declFor(
  def: ViewDefLike,
  extra: ViewExtra | undefined = VIEW_EXTRAS[def.id],
): KeystoneViewDecl | null {
  const base = def.params.safeParse({});
  if (!base.success) return null;
  const phrases = [...new Set([...def.phrases, ...(extra?.phrases ?? [])])].slice(0, 40);
  if (!phrases.length) return null;
  return {
    id: def.id,
    title: def.title,
    ...(extra?.from ? { from: extra.from } : {}),
    phrases,
    params: {
      defaults: plain(base.data),
      ...(extra?.words ? { words: mutable(extra.words) } : {}),
      ...(extra?.time ? { time: { param: extra.time.param, steps: [...extra.time.steps] } } : {}),
      ...(extra?.label ? { label: extra.label } : {}),
      ...(extra?.names ? { names: extra.names } : {}),
    },
  };
}

const mutable = (
  w: Record<string, Record<string, readonly string[]>>,
): Record<string, Record<string, string[]>> =>
  Object.fromEntries(
    Object.entries(w).map(([k, v]) => [
      k,
      Object.fromEntries(Object.entries(v).map(([a, b]) => [a, [...b]])),
    ]),
  );
