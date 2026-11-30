/**
 * ------------------------------------------------------------------
 *  Title    |  Merging two versions of a note
 *  Ref      |  NB3 · NK2a · services/core/src/notebooks/note-edit.ts
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  When Core refuses a save because the note has newer
 *           |  text, show your words and the newer ones as one merge
 *           |  and lose neither. Lines only one side changed are
 *           |  taken as they are; where both changed the same lines,
 *           |  you choose: the newer text, yours, or both.
 *  How      |  A three-way merge by lines. `base` is the text your
 *           |  draft started from, `mine` is the draft, `theirs` is
 *           |  the newer note. Each side's changes are found against
 *           |  the base (a longest-common-lines diff, trimmed at both
 *           |  ends first); changes that touch or overlap are one
 *           |  hunk. Without a base (a draft kept from an earlier
 *           |  visit that lost it) every difference between the two
 *           |  texts is a choice, so nothing is decided for you.
 *  Note     |  Shared by the Cockpit (a refused save, a suggestion
 *           |  that conflicts) and Core (a suggestion made against an
 *           |  older version is merged before it is accepted), so both
 *           |  decide the same way. Pure and synchronous. A very
 *           |  large pair of texts falls back to one hunk for the
 *           |  whole differing middle rather than spending a second
 *           |  on the diff.
 * ------------------------------------------------------------------
 */

export type MergeChoice = 'theirs' | 'mine' | 'both';

export type MergeHunk =
  /** Neither side changed these lines. */
  | { kind: 'same'; lines: string[] }
  /** Only your draft changed this part: taken as it is. */
  | { kind: 'mine'; lines: string[] }
  /** Only the newer text changed this part: taken as it is. */
  | { kind: 'theirs'; lines: string[] }
  /** Both changed it to the same words: taken once. */
  | { kind: 'both'; lines: string[] }
  /** Both changed it differently: a choice. */
  | { kind: 'conflict'; mine: string[]; theirs: string[] };

export interface Region {
  /** The base lines [start, end) this change replaces (start = end for an insertion). */
  start: number;
  end: number;
  lines: string[];
}

/** Longest-common-lines product above which the diff is not worth running (the hunk gets coarser instead). */
const DIFF_LIMIT = 4_000_000;

export const splitLines = (text: string): string[] => (text === '' ? [] : text.split('\n'));

/** The regions where `other` differs from `base`, in order. */
export function regionsOf(base: string[], other: string[]): Region[] {
  let head = 0;
  while (head < base.length && head < other.length && base[head] === other[head]) head++;
  let tail = 0;
  while (
    tail < base.length - head &&
    tail < other.length - head &&
    base[base.length - 1 - tail] === other[other.length - 1 - tail]
  )
    tail++;
  const a = base.slice(head, base.length - tail);
  const b = other.slice(head, other.length - tail);
  if (a.length === 0 && b.length === 0) return [];
  if (a.length === 0 || b.length === 0 || a.length * b.length > DIFF_LIMIT)
    return [{ start: head, end: head + a.length, lines: b }];

  // Longest common subsequence of the differing middle, as a table of suffix lengths.
  const w = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i * w + j] =
        a[i] === b[j]
          ? (lcs[(i + 1) * w + j + 1] as number) + 1
          : Math.max(lcs[(i + 1) * w + j] as number, lcs[i * w + j + 1] as number);

  const out: Region[] = [];
  let i = 0;
  let j = 0;
  let open: Region | null = null;
  const close = () => {
    if (open) out.push(open);
    open = null;
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      close();
      i++;
      j++;
    } else if (
      j < b.length &&
      (i === a.length || (lcs[i * w + j + 1] as number) >= (lcs[(i + 1) * w + j] as number))
    ) {
      open ??= { start: head + i, end: head + i, lines: [] };
      open.lines.push(b[j] as string);
      j++;
    } else {
      open ??= { start: head + i, end: head + i, lines: [] };
      open.end = head + i + 1;
      i++;
    }
  }
  close();
  return out;
}

/** One side's lines for the base range [from, to), given its regions inside that range. */
function sideLines(base: string[], regions: Region[], from: number, to: number): string[] {
  const out: string[] = [];
  let at = from;
  for (const r of regions) {
    out.push(...base.slice(at, r.start), ...r.lines);
    at = r.end;
  }
  out.push(...base.slice(at, to));
  return out;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((l, i) => l === b[i]);

/**
 * The hunks of a three-way merge. With no `base`, the differences between the two texts are all choices.
 */
export function mergeLines(base: string | null, mine: string, theirs: string): MergeHunk[] {
  const m = splitLines(mine);
  const t = splitLines(theirs);
  if (base === null) return twoWay(m, t);
  const b = splitLines(base);
  const rm = regionsOf(b, m);
  const rt = regionsOf(b, t);

  const hunks: MergeHunk[] = [];
  const keep = (lines: string[]) => {
    if (lines.length) hunks.push({ kind: 'same', lines });
  };
  let at = 0;
  let i = 0;
  let j = 0;
  while (i < rm.length || j < rt.length) {
    // A cluster: regions of either side that touch or overlap, grown until nothing more joins it.
    const first = [rm[i], rt[j]]
      .filter((r): r is Region => !!r)
      .reduce((x, y) => (x.start <= y.start ? x : y));
    let start = first.start;
    let end = first.end;
    const mineIn: Region[] = [];
    const theirsIn: Region[] = [];
    for (let grew = true; grew; ) {
      grew = false;
      while (i < rm.length && (rm[i] as Region).start <= end) {
        const r = rm[i++] as Region;
        mineIn.push(r);
        end = Math.max(end, r.end);
        start = Math.min(start, r.start);
        grew = true;
      }
      while (j < rt.length && (rt[j] as Region).start <= end) {
        const r = rt[j++] as Region;
        theirsIn.push(r);
        end = Math.max(end, r.end);
        start = Math.min(start, r.start);
        grew = true;
      }
    }
    keep(b.slice(at, start));
    const mineLines = sideLines(b, mineIn, start, end);
    const theirsLines = sideLines(b, theirsIn, start, end);
    if (!theirsIn.length) hunks.push({ kind: 'mine', lines: mineLines });
    else if (!mineIn.length) hunks.push({ kind: 'theirs', lines: theirsLines });
    else if (same(mineLines, theirsLines)) hunks.push({ kind: 'both', lines: mineLines });
    else hunks.push({ kind: 'conflict', mine: mineLines, theirs: theirsLines });
    at = end;
  }
  keep(b.slice(at));
  return hunks;
}

/** No base: whatever the two texts share is kept, and each difference is a choice. */
function twoWay(m: string[], t: string[]): MergeHunk[] {
  const regions = regionsOf(t, m);
  const hunks: MergeHunk[] = [];
  let at = 0;
  for (const r of regions) {
    if (r.start > at) hunks.push({ kind: 'same', lines: t.slice(at, r.start) });
    hunks.push({ kind: 'conflict', mine: r.lines, theirs: t.slice(r.start, r.end) });
    at = r.end;
  }
  if (at < t.length) hunks.push({ kind: 'same', lines: t.slice(at) });
  return hunks;
}

/** The hunks that need a choice, with their position among all the hunks. */
export const conflictsOf = (hunks: MergeHunk[]): { at: number; mine: string[]; theirs: string[] }[] =>
  hunks.flatMap((h, at) => (h.kind === 'conflict' ? [{ at, mine: h.mine, theirs: h.theirs }] : []));

/** The merged text, with `choices` (by hunk position) deciding each conflict; the default keeps both. */
export function resolveHunks(
  hunks: MergeHunk[],
  choices: Record<number, MergeChoice> = {},
  fallback: MergeChoice = 'both',
): string {
  const lines: string[] = [];
  hunks.forEach((h, at) => {
    if (h.kind !== 'conflict') {
      lines.push(...h.lines);
      return;
    }
    const pick = choices[at] ?? fallback;
    if (pick === 'theirs') lines.push(...h.theirs);
    else if (pick === 'mine') lines.push(...h.mine);
    else lines.push(...h.theirs, ...h.mine);
  });
  return lines.join('\n');
}

/** How many lines of each kind merged without a choice, for the words "3 lines of yours were added". */
export function tallyHunks(hunks: MergeHunk[]): { mine: number; theirs: number; conflicts: number } {
  let mine = 0;
  let theirs = 0;
  let conflicts = 0;
  for (const h of hunks) {
    if (h.kind === 'mine') mine += h.lines.length;
    else if (h.kind === 'theirs') theirs += h.lines.length;
    else if (h.kind === 'conflict') conflicts += 1;
  }
  return { mine, theirs, conflicts };
}

/** A title is merged like one line: the side that changed it wins, and two different changes are a choice. */
export function mergeTitle(
  base: string | null,
  mine: string,
  theirs: string,
): { title: string; conflict: boolean } {
  if (mine === theirs) return { title: mine, conflict: false };
  if (base !== null && mine === base) return { title: theirs, conflict: false };
  if (base !== null && theirs === base) return { title: mine, conflict: false };
  return { title: theirs, conflict: true };
}
