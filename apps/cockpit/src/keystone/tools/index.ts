/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone tools: the lazy chunk's door
 *  Ref      |  K2a · K2a §3 ("keep these in a lazy chunk")
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Try every inline tool on the query, in a fixed order,
 *           |  and return what answers. The bar imports this file on
 *           |  demand (keystone/toolHint.ts decides when), so none of
 *           |  the tools is in the first download or the bar's chunk.
 *  How      |  Order matters where two could read the same text: the
 *           |  cost and the fit first (they hold numbers a sum would
 *           |  take), then time, units, colour, regex, JSON, base64,
 *           |  hashes, timers, and the calculator last.
 * ------------------------------------------------------------------
 */

import { calc } from './calc';
import { cost, willFit } from './cost';
import { base64, colour, hash, json, regex } from './text';
import { time } from './time';
import { runningTimers, stopTimer, timer } from './timers';
import type { ToolAnswer, ToolCtx } from './types';
import { units } from './units';

export { durationWords, onTimers, runningTimers, stopTimer } from './timers';
export type { ToolAnswer, ToolCtx } from './types';

/** Every tool's answer to this query (usually one, never more than two). */
export async function runTools(query: string, ctx: ToolCtx): Promise<ToolAnswer[]> {
  const q = query.trim();
  if (!q) return [];
  const sync: ((q: string) => ToolAnswer | null)[] = [
    (x) => cost(x, ctx),
    (x) => willFit(x, ctx),
    (x) => time(x, ctx.now, ctx.zone),
    units,
    colour,
    regex,
    json,
    base64,
    timer,
  ];
  for (const t of sync) {
    const a = t(q);
    if (a) return [a];
  }
  const h = await hash(q);
  if (h) return [h];
  const c = calc(q);
  return c ? [c] : [];
}

/** The running timers as answers, each with Stop (for "stop timer"). */
export function timerRows(
  now = Date.now(),
): { id: number; title: string; detail: string; stop: () => void }[] {
  return runningTimers().map((t) => ({
    id: t.id,
    title: t.label ? `Reminder: ${t.label}` : 'Timer',
    detail: `${Math.max(1, Math.ceil((t.endsAt - now) / 60_000))} min left`,
    stop: () => stopTimer(t.id),
  }));
}
