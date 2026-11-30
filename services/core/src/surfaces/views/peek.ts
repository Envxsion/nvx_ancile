/**
 * ------------------------------------------------------------------
 *  Title    |  The digest a model may ask for (`peek`)
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §2.4, §8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When a model needs to reason about the data it named, it
 *           |  gets a few figures, never the rows: at most 120 tokens
 *           |  of count, range, median, the top three and the trend.
 *  How      |  digestOf(data) writes the plain-words digest and cuts it
 *           |  to the budget; digestAllowed(def, scope) is the private
 *           |  rule. A notebook that keeps its data on this computer
 *           |  never gives a digest of a view to a model: the tool does
 *           |  not know whether the model runs here, and any doubt
 *           |  counts as private. The surface itself is still drawn.
 *  Note     |  A run's table or timeline digest holds counts only, never
 *           |  a title or a name, so it carries nothing a person typed.
 * ------------------------------------------------------------------
 */

import {
  changeWords,
  dateWords,
  estimateTokens,
  formatValue,
  VIEW_LIMITS,
  type ViewData,
  type ViewDef,
} from '@nvx/contracts';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length === 0 ? 0 : s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};

/** The most characters a digest may hold (the budget in tokens, by the same estimate the guides use). */
const MAX_CHARS = Math.floor(VIEW_LIMITS.peekTokens * 3.6);

export function digestOf(data: ViewData): string {
  const out: string[] = [];
  if (data.shape === 'series') {
    const f = (n: number) => formatValue(data.y.format, n);
    const multi = data.series.length > 1;
    const items = multi
      ? data.series.map((s) => ({ x: s.label, y: sum(s.points.map((p) => p.y)) }))
      : (data.series[0]?.points ?? []);
    const ys = items.map((i) => i.y);
    out.push(
      `${items.length} ${multi ? 'series' : 'points'}; range ${f(Math.min(...ys))} to ${f(Math.max(...ys))}; median ${f(median(ys))}.`,
    );
    const top = [...items].sort((a, b) => b.y - a.y).slice(0, 3);
    out.push(
      `Top: ${top.map((t) => `${data.x.kind === 'time' && !multi ? dateWords(t.x) : t.x} ${f(t.y)}`).join(', ')}.`,
    );
    if (!multi && data.x.kind === 'time' && items.length >= 4) {
      const half = Math.floor(items.length / 2);
      out.push(
        `Trend: ${changeWords(sum(ys.slice(items.length - half)), sum(ys.slice(0, half)))} from the first half to the second.`,
      );
    }
  } else if (data.shape === 'rows') {
    out.push(`${data.total} rows.`);
  } else if (data.shape === 'events') {
    const failed = data.events.filter((e) => e.status === 'failed').length;
    out.push(`${data.events.length} steps${failed ? `, ${failed} failed` : ''}.`);
  } else {
    out.push(
      data.items
        .map(
          (i) =>
            `${i.label} ${formatValue(i.format, i.value)}${i.against ? ` (${changeWords(i.value, i.against.value)} on ${i.against.label})` : ''}`,
        )
        .join('; '),
    );
  }
  const text = out.join(' ');
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 3)}...` : text;
}

/** The digest in tokens, as the guides count them (a test holds it to the budget). */
export const digestTokens = (s: string): number => estimateTokens(s);

/**
 * May a model be given a digest of this view here? Never in a notebook that keeps its data on this computer
 * (the rule for both `never` and `digest_local_only` while the tool cannot tell where the model runs).
 */
export function digestAllowed(_def: ViewDef, scope: { keepsLocal: boolean }): boolean {
  return !scope.keepsLocal;
}
