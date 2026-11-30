/**
 * ------------------------------------------------------------------
 *  Title    |  Findings: the headline Core writes from the data
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §2.4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A chart needs one sentence that says what it shows. A
 *           |  model that never saw the data cannot write it truthfully,
 *           |  and a model that read the data has paid for the data. So
 *           |  the model picks which finding leads from a closed list,
 *           |  and Core writes the sentence from the data.
 *  How      |  headlineFor(def, title, data, lead) computes the finding
 *           |  (largest, smallest, share, trend, change, outliers) over
 *           |  the series, the rows or the figures and fills a fixed
 *           |  template: no model, no free text. A finding the data
 *           |  cannot support (a trend over categories) falls back to
 *           |  the view's own title and says so with `lead: null`, so
 *           |  the surface never claims what it did not compute.
 *  Note     |  Numbers become words through formatValue (contracts), the
 *           |  one place a format is applied.
 * ------------------------------------------------------------------
 */

import {
  changeWords,
  dateWords,
  formatValue,
  type SeriesData,
  type ViewData,
  type ViewDef,
  type ViewFinding,
} from '@nvx/contracts';

export interface Headline {
  text: string;
  /** The finding that was computed; null when the title stands in. */
  lead: ViewFinding | null;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length === 0 ? 0 : s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};
const pct = (part: number, whole: number) => Math.round((part / whole) * 100);
const label = (x: string | number, kind: 'category' | 'time' | 'number') =>
  kind === 'time' ? dateWords(x) : String(x);

interface Item {
  x: string | number;
  y: number;
}

/** What the finding is computed over: the points of one series, or one total for each of several. */
function itemsOf(d: SeriesData): { items: Item[]; timeLike: boolean } {
  if (d.series.length === 1) return { items: d.series[0]?.points ?? [], timeLike: d.x.kind === 'time' };
  return { items: d.series.map((s) => ({ x: s.label, y: sum(s.points.map((p) => p.y)) })), timeLike: false };
}

/** The same points, summed across series, in the order of the axis: for a trend or a change over time. */
function overTime(d: SeriesData): Item[] {
  const by = new Map<string | number, number>();
  for (const s of d.series) for (const p of s.points) by.set(p.x, (by.get(p.x) ?? 0) + p.y);
  return [...by.entries()].map(([x, y]) => ({ x, y }));
}

/** A grid of weekday rows and hour columns: the busiest cell, by its own words. */
function cellsHeadline(title: string, d: SeriesData, lead: ViewFinding | undefined): Headline {
  const standIn: Headline = { text: title, lead: null };
  if (lead !== 'largest') return standIn;
  let best: { row: string; x: string | number; y: number } | null = null;
  let total = 0;
  for (const s of d.series)
    for (const p of s.points) {
      total += p.y;
      if (!best || p.y > best.y) best = { row: s.label, x: p.x, y: p.y };
    }
  if (!best || best.y <= 0 || total <= 0) return standIn;
  const v = formatValue(d.y.format, best.y);
  const yl = d.y.label.toLowerCase();
  const how = d.y.format === 'number' ? `with ${v} ${yl}` : `at ${v}`;
  return {
    text: `The busiest time is ${best.row} ${best.x}, ${how}, ${pct(best.y, total)}% of ${yl}.`,
    lead,
  };
}

function seriesHeadline(title: string, d: SeriesData, lead: ViewFinding | undefined): Headline {
  const standIn: Headline = { text: title, lead: null };
  if (!lead) return standIn;
  const yl = d.y.label.toLowerCase();
  const xl = d.x.label.toLowerCase();
  const v = (n: number) => formatValue(d.y.format, n);
  const { items, timeLike } = itemsOf(d);
  const total = sum(items.map((i) => i.y));
  if (items.length < 2) return standIn;

  switch (lead) {
    case 'largest':
    case 'smallest': {
      const sorted = [...items].sort((a, b) => (lead === 'largest' ? b.y - a.y : a.y - b.y));
      const top = sorted[0] as Item;
      const name = label(top.x, timeLike ? 'time' : 'category');
      if (timeLike)
        return {
          text: `The ${lead === 'largest' ? 'highest' : 'lowest'} ${xl} was ${name} at ${v(top.y)}.`,
          lead,
        };
      return {
        text:
          lead === 'largest' && total > 0
            ? `${name} is the largest at ${v(top.y)}, ${pct(top.y, total)}% of ${yl}.`
            : `${name} is the ${lead === 'largest' ? 'largest' : 'smallest'} at ${v(top.y)}.`,
        lead,
      };
    }
    case 'share': {
      if (timeLike || total <= 0 || items.length < 3) return seriesHeadline(title, d, 'largest');
      const k = Math.min(3, items.length - 1);
      const top = [...items].sort((a, b) => b.y - a.y).slice(0, k);
      return { text: `The top ${k} ${xl}s are ${pct(sum(top.map((t) => t.y)), total)}% of ${yl}.`, lead };
    }
    case 'trend': {
      const t = overTime(d);
      if (d.x.kind !== 'time' || t.length < 4) return standIn;
      const half = Math.floor(t.length / 2);
      const first = sum(t.slice(0, half).map((i) => i.y));
      const second = sum(t.slice(t.length - half).map((i) => i.y));
      const c = changeWords(second, first);
      return {
        text:
          c === 'no change'
            ? `${d.y.label} is steady across the period.`
            : `${d.y.label} is ${c} from the first half of the period to the second.`,
        lead,
      };
    }
    case 'change': {
      const t = overTime(d);
      if (d.x.kind !== 'time' || t.length < 2) return seriesHeadline(title, d, 'largest');
      const now = t[t.length - 1] as Item;
      const before = t[t.length - 2] as Item;
      return {
        text: `${d.y.label} on ${dateWords(now.x)} was ${changeWords(now.y, before.y)} on ${dateWords(before.x)}.`,
        lead,
      };
    }
    case 'outliers': {
      const ys = items.map((i) => i.y);
      const mean = total / ys.length;
      const sd = Math.sqrt(sum(ys.map((y) => (y - mean) ** 2)) / ys.length);
      const typical = median(ys);
      const odd = sd > 0 ? items.filter((i) => (i.y - mean) / sd >= 2) : [];
      if (odd.length === 0)
        return { text: `Nothing stands out: every ${xl} is within the usual range.`, lead };
      const top = odd.sort((a, b) => b.y - a.y)[0] as Item;
      return {
        text: `${label(top.x, timeLike ? 'time' : 'category')} stands out at ${v(top.y)}${typical > 0 ? `, about ${Math.round(top.y / typical)} times the typical ${v(typical)}` : ''}.`,
        lead,
      };
    }
  }
}

/** The sentence Core writes for a view's data. `lead` is the finding the model (or the person) asked to lead. */
export function headlineFor(def: ViewDef, title: string, data: ViewData, lead?: ViewFinding): Headline {
  const allowed = lead && (def.findings as readonly string[]).includes(lead) ? lead : undefined;
  switch (data.shape) {
    case 'series':
      return def.cells ? cellsHeadline(title, data, allowed) : seriesHeadline(title, data, allowed);
    case 'figures': {
      // The biggest move against the comparison leads.
      const moves = data.items
        .filter((i) => i.against && i.against.value !== 0)
        .map((i) => ({ i, rel: Math.abs((i.value - (i.against?.value ?? 0)) / (i.against?.value ?? 1)) }))
        .sort((a, b) => b.rel - a.rel);
      const top = moves[0]?.i;
      if (!top?.against) return { text: title, lead: null };
      const c = changeWords(top.value, top.against.value);
      return {
        text:
          c === 'no change'
            ? `${top.label} is the same as ${top.against.label}.`
            : `${top.label} is ${c} on ${top.against.label}.`,
        lead: 'change',
      };
    }
    case 'rows':
      return { text: `${title}: ${data.total} ${data.total === 1 ? 'row' : 'rows'}.`, lead: null };
    case 'events': {
      const failed = data.events.filter((e) => e.status === 'failed').length;
      return {
        text: `${title}: ${data.events.length} steps${failed ? `, ${failed} failed` : ''}.`,
        lead: null,
      };
    }
  }
}
