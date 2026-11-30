/**
 * ------------------------------------------------------------------
 *  Title    |  Views: usage.spend and usage.figures
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the usage ledger already keeps, as two views: spend
 *           |  or tokens by model, by day or by engine, over the last
 *           |  N days (a series), and this period against the one
 *           |  before (figures). No model is asked and no row reaches
 *           |  one: this is the Cockpit's own data, drawn by it.
 *  How      |  Both read PgUsageSource.rows (the grouped query behind
 *           |  Settings > Usage), so a surface and Usage can never
 *           |  disagree: purged threads, model calls that were not chat
 *           |  answers and Claude Code's own estimate are all in. A day
 *           |  is the person's day (their zone); empty days are drawn
 *           |  as zero so a gap is a gap. By model keeps the busiest
 *           |  six and folds the rest into "Other models".
 *  Note     |  Costs are what Ancile recorded; Claude Code's are its
 *           |  own estimate at API list prices (as in Usage).
 * ------------------------------------------------------------------
 */

import type { SeriesData, ViewData } from '@nvx/contracts';
import { localMidnight, PgUsageSource, parts, type UsageRow } from '../../usage/report';
import { modelDisplayName } from './names';
import type { ViewRunContext } from './registry';

const DAY_MS = 86_400_000;
const TOP = 6;
const ENGINE_WORDS: Record<string, string> = {
  gateway: 'Chat and flows',
  claude_code: 'Claude Code',
  lab: 'Lab',
  other: 'Other',
};

const tokensOf = (r: UsageRow) => r.input_tokens + r.output_tokens;

/** From local midnight `days` days ago to the next local midnight, and every day key in between. */
export function dayWindow(tz: string, now: number, days: number, back = 0) {
  const p = parts(tz, now);
  const today = Date.UTC(p.y, p.m - 1, p.d);
  const first = new Date(today - (days - 1 + back) * DAY_MS);
  const last = new Date(today - back * DAY_MS);
  const next = new Date(last.getTime() + DAY_MS);
  const key = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const from = localMidnight(tz, first.getUTCFullYear(), first.getUTCMonth() + 1, first.getUTCDate());
  const to = localMidnight(tz, next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
  const keys: string[] = [];
  for (let t = first.getTime(); t <= last.getTime(); t += DAY_MS) keys.push(key(new Date(t)));
  return { from: new Date(from), to: new Date(to), keys };
}

/** The busiest `top` names by total, the rest folded under `other`. */
function topWithOther(
  totals: Map<string, number>,
  top: number,
  other: string,
): { names: string[]; folded: Set<string> } {
  const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).filter(([, v]) => v > 0);
  const names = ranked.slice(0, top).map(([k]) => k);
  const folded = new Set(ranked.slice(top).map(([k]) => k));
  return { names: folded.size ? [...names, other] : names, folded };
}

/** The model as the status bar names it: its catalogue name ("GLM 5.3 Flash"), never the raw id. */
export const modelName = (r: UsageRow) => modelDisplayName(r.model_id);

export async function spendView(
  p: Record<string, unknown>,
  ctx: ViewRunContext,
  ask: { split?: string | undefined },
): Promise<ViewData> {
  const days = Number(p.days);
  const by = String(p.by);
  const tokens = p.measure === 'tokens';
  const hourly = by === 'day' && days === 1;
  const w = dayWindow(ctx.tz, ctx.now(), days);
  const rows = await new PgUsageSource(ctx.sql).rows({
    workspaceId: ctx.workspaceId,
    tz: ctx.tz,
    bucket: hourly ? 'hour' : 'day',
    from: w.from,
    to: w.to,
  });
  const value = (r: UsageRow) => (tokens ? tokensOf(r) : r.cost_usd);
  const y = {
    label: tokens ? 'Tokens' : 'Spend',
    format: tokens ? ('tokens' as const) : ('currency' as const),
  };

  if (by === 'day') {
    const keys = hourly
      ? Array.from({ length: 24 }, (_, h) => `${w.keys[0]}T${String(h).padStart(2, '0')}:00`)
      : w.keys;
    const split = ask.split === 'engine' || ask.split === 'model' ? ask.split : undefined;
    const nameOf = (r: UsageRow) =>
      split === 'engine' ? (ENGINE_WORDS[r.engine] ?? r.engine) : modelName(r);
    const totals = new Map<string, number>();
    if (split) for (const r of rows) totals.set(nameOf(r), (totals.get(nameOf(r)) ?? 0) + value(r));
    const { names, folded } = split
      ? topWithOther(totals, TOP, 'Other models')
      : { names: [y.label], folded: new Set<string>() };
    const cells = new Map<string, Map<string, number>>(names.map((n) => [n, new Map()]));
    for (const r of rows) {
      const raw = split ? nameOf(r) : y.label;
      const n = folded.has(raw) ? (names[names.length - 1] as string) : raw;
      const m = cells.get(n);
      if (m) m.set(r.bucket, (m.get(r.bucket) ?? 0) + value(r));
    }
    const series: SeriesData['series'] = names.map((n) => ({
      id: n,
      label: n,
      points: keys.map((k) => ({ x: k, y: Math.round(((cells.get(n)?.get(k) ?? 0) as number) * 1e6) / 1e6 })),
    }));
    return {
      shape: 'series',
      x: { label: hourly ? 'Hour' : 'Day', kind: 'time', format: 'date' },
      y,
      series,
      ...(split && { stack: 'stack' as const }),
    };
  }

  const key = (r: UsageRow) => (by === 'engine' ? (ENGINE_WORDS[r.engine] ?? r.engine) : modelName(r));
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(key(r), (totals.get(key(r)) ?? 0) + value(r));
  const { names, folded } = topWithOther(totals, TOP, 'Other models');
  const points = names.map((n) => ({
    x: n,
    y:
      n === 'Other models' && folded.size
        ? [...folded].reduce((s, f) => s + (totals.get(f) ?? 0), 0)
        : (totals.get(n) ?? 0),
  }));
  return {
    shape: 'series',
    x: { label: by === 'engine' ? 'Engine' : 'Model', kind: 'category' },
    y,
    series: [{ id: 'total', label: y.label, points: points.sort((a, b) => b.y - a.y) }],
  };
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const hourWords = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;

/** When NVX Ancile is used: a row a weekday, a cell an hour, in the person's own clock (a heatmap). */
export async function rhythmView(p: Record<string, unknown>, ctx: ViewRunContext): Promise<ViewData> {
  const days = Number(p.days);
  const measure = String(p.measure);
  const w = dayWindow(ctx.tz, ctx.now(), days);
  const rows = await new PgUsageSource(ctx.sql).rows({
    workspaceId: ctx.workspaceId,
    tz: ctx.tz,
    bucket: 'hour',
    from: w.from,
    to: w.to,
  });
  const value = (r: UsageRow) =>
    measure === 'cost' ? r.cost_usd : measure === 'tokens' ? tokensOf(r) : r.answers;
  const grid = WEEKDAYS.map(() => new Array<number>(24).fill(0));
  for (const r of rows) {
    // "2026-10-12T08:00": the local day and hour the person lived it in.
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})/.exec(r.bucket);
    if (!m) continue;
    const dow = (new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay() + 6) % 7;
    const row = grid[dow];
    if (row) row[Number(m[4])] = (row[Number(m[4])] ?? 0) + value(r);
  }
  return {
    shape: 'series',
    x: { label: 'Hour', kind: 'category' },
    y: {
      label: measure === 'cost' ? 'Spend' : measure === 'tokens' ? 'Tokens' : 'Answers',
      format: measure === 'cost' ? 'currency' : measure === 'tokens' ? 'tokens' : 'number',
    },
    series: WEEKDAYS.map((day, d) => ({
      id: day,
      label: day,
      points: (grid[d] ?? []).map((y, h) => ({ x: hourWords(h), y: Math.round(y * 1e6) / 1e6 })),
    })),
  };
}

export async function figuresView(p: Record<string, unknown>, ctx: ViewRunContext): Promise<ViewData> {
  const days = Number(p.days);
  const now = dayWindow(ctx.tz, ctx.now(), days);
  const before = dayWindow(ctx.tz, ctx.now(), days, days);
  const rows = await new PgUsageSource(ctx.sql).rows({
    workspaceId: ctx.workspaceId,
    tz: ctx.tz,
    bucket: 'day',
    from: before.from,
    to: now.to,
  });
  const cutoff = now.keys[0] as string;
  const mine = rows.filter((r) => r.bucket >= cutoff);
  const prior = rows.filter((r) => r.bucket < cutoff);
  const total = (rs: UsageRow[], f: (r: UsageRow) => number) => rs.reduce((s, r) => s + f(r), 0);
  const perDay = (f: (r: UsageRow) => number) =>
    now.keys.map(
      (k) =>
        Math.round(
          total(
            mine.filter((r) => r.bucket === k),
            f,
          ) * 1e6,
        ) / 1e6,
    );
  const against = days === 7 ? 'last week' : days === 1 ? 'yesterday' : `the ${days} days before`;
  const item = (
    id: string,
    label: string,
    format: 'currency' | 'tokens' | 'number',
    f: (r: UsageRow) => number,
  ) => ({
    id,
    label,
    value: total(mine, f),
    format,
    against: { label: against, value: total(prior, f) },
    ...(days >= 3 && { trend: perDay(f) }),
  });
  return {
    shape: 'figures',
    items: [
      item('spend', 'Spend', 'currency', (r) => r.cost_usd),
      item('tokens', 'Tokens', 'tokens', tokensOf),
      item('answers', 'Answers', 'number', (r) => r.answers),
    ],
  };
}
