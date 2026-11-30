/**
 * ------------------------------------------------------------------
 *  Title    |  Compare: which thing leads, where that can be said
 *  Ref      |  roadmap DI3 (CMP1c)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A comparison reads faster when the eye lands on the
 *           |  thing that is ahead. This finds it, and says nothing
 *           |  when it cannot be said fairly.
 *  How      |  A row is scored only when every cell is a number and
 *           |  the attribute's name says which way is better (a price
 *           |  is better lower, a rating higher). The best cell of a
 *           |  scored row is marked; the item with the most marked
 *           |  cells, and more than any other, is the lead. Fewer than
 *           |  two scored rows is no lead at all, so a table of words
 *           |  is drawn as it was written. Nothing is sent or stored:
 *           |  the wire shape of a comparison is unchanged.
 *  Note     |  A tie in a row marks every tied cell. The marks carry a
 *           |  word for a screen reader and a shape for the eye, never
 *           |  only a colour.
 * ------------------------------------------------------------------
 */

/** Words in an attribute's name that say a lower value is better, and a higher one. */
const LOWER =
  /\b(price|cost|fee|fees|rent|rate|charge|time|latency|delay|wait|weight|size|setup|set-up|duration|risk|error|errors|calories|emissions|distance|days|hours|minutes|noise|bugs|downtime)\b|[£$€]/i;
const HIGHER =
  /\b(speed|score|rating|rank|battery|storage|capacity|accuracy|quality|range|memory|ram|rooms|stars|power|resolution|throughput|uptime|reviews|users|features|coverage|safety|comfort|space|savings)\b/i;

/** The number a cell leads with: "£184", "1,200 ms", "4.5 stars", "-3". Undefined for words. */
export function numberOf(cell: string): number | undefined {
  const m = /^[^\d-]*(-?\d[\d,]*(?:\.\d+)?)/.exec(cell.trim());
  if (!m) return undefined;
  const n = Number((m[1] as string).replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

/** Which way is better for an attribute: 'low', 'high', or undefined when its name does not say. */
export function directionOf(label: string): 'low' | 'high' | undefined {
  if (HIGHER.test(label)) return 'high';
  if (LOWER.test(label)) return 'low';
  return undefined;
}

export interface Lead {
  /** The index of the item that leads, or -1 when none does. */
  lead: number;
  /** For each attribute row, the item indexes that are best in it (empty when the row is not scored). */
  best: number[][];
  /** How many scored rows the lead is best in, and how many rows were scored. */
  wins: number;
  scored: number;
}

export function leadOf(items: { cells: string[] }[], attrs: { label: string }[]): Lead {
  const best: number[][] = attrs.map((a, j) => {
    // A name that does not say (Return flights) may still be money: every cell starting with a currency mark is a price.
    const money = items.length > 1 && items.every((it) => /^\s*[£$€]\s*\d/.test(it.cells[j] ?? ''));
    const dir = directionOf(a.label) ?? (money ? 'low' : undefined);
    if (!dir || items.length < 2) return [];
    const nums = items.map((it) => numberOf(it.cells[j] ?? ''));
    if (nums.some((n) => n === undefined)) return [];
    const ns = nums as number[];
    const top = dir === 'low' ? Math.min(...ns) : Math.max(...ns);
    // A row where every item is the same has no best.
    if (ns.every((n) => n === top)) return [];
    return ns.flatMap((n, i) => (n === top ? [i] : []));
  });
  const scored = best.filter((b) => b.length).length;
  const wins = items.map((_, i) => best.filter((b) => b.includes(i)).length);
  const top = Math.max(0, ...wins);
  const leaders = wins.flatMap((w, i) => (w === top ? [i] : []));
  const lead = scored >= 2 && top > 0 && leaders.length === 1 ? (leaders[0] as number) : -1;
  return { lead, best, wins: lead >= 0 ? (wins[lead] as number) : 0, scored };
}
