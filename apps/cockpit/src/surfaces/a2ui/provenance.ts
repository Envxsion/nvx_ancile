/**
 * ------------------------------------------------------------------
 *  Title    |  A surface's provenance line, in words
 *  Ref      |  roadmap XP7 · spec DI3 §8
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say, on every surface, who made it. A surface from
 *           |  outside names its source ("From <server>", "From a
 *           |  file you opened") and says it came from outside, so it
 *           |  can never pass for a question NVX Ancile asked.
 *  How      |  provenanceOf(surface) is one short sentence of plain
 *           |  text. The names are data from outside: they are only
 *           |  ever drawn as a text node, cut to a sensible length.
 * ------------------------------------------------------------------
 */

import type { Surface } from '@nvx/contracts';

const short = (s: string, n = 40) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const DATA_KINDS = ['chart', 'table', 'timeline', 'figures'];

/** "last 7 days", "today": the range a view was asked for, as the person says it. */
const rangeWords = (days: unknown): string => {
  const n = Number(days);
  if (!Number.isFinite(n) || n < 1) return '';
  return n === 1 ? ', today' : `, last ${Math.round(n)} days`;
};

/** Where the numbers of a view come from, in words ("From your usage records, last 30 days"). */
export function viewProvenance(
  view: string | undefined,
  params: Record<string, unknown> | undefined,
): string {
  const range = rangeWords(params?.days);
  if (view?.startsWith('usage.') || view?.startsWith('cache.')) return `From your usage records${range}`;
  if (view?.startsWith('runs.')) return `From your run history${range}`;
  return 'From NVX Ancile';
}

/** What each kind the model draws says of itself: only a question is "asked". */
const MODEL_VERB: Record<string, string> = {
  choices: 'Asked by the model',
  form: 'Asked by the model',
  compare: 'Compared by the model',
  action: 'Suggested by the model',
  schedule: 'Proposed by the model',
  memory: 'Proposed by the model',
  diagram: 'Drawn by the model',
  // A canvas runs a page the model wrote: say so, in the line that is always there.
  canvas: 'Drawn by the model, runs in a sandbox',
  plan: 'The model’s plan',
};

export function provenanceOf(
  s: Pick<Surface, 'source' | 'origin'> & { kind?: string; spec?: Surface['spec'] },
): string {
  if (s.source === 'outside') {
    const o = s.origin;
    if (o?.from === 'mcp') return `From ${short(o.server)}`;
    if (o?.from === 'a2a') return `From ${short(o.agent)}`;
    if (o?.from === 'file') return 'From a file you opened';
    return 'From outside NVX Ancile';
  }
  // A chart, table, timeline or figures is not a question: it names the data it was drawn from.
  if (s.kind && DATA_KINDS.includes(s.kind)) {
    const spec = (s.spec ?? {}) as { view?: string; params?: Record<string, unknown> };
    return viewProvenance(spec.view, spec.params);
  }
  if (s.source === 'model') return (s.kind && MODEL_VERB[s.kind]) || 'Asked by the model';
  return 'From NVX Ancile';
}
