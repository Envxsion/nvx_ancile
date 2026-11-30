/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: joining two sides that only added
 *  Ref      |  RP2a item 9
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two runs often add to the end of one list: a new
 *           |  export beside another new export, a new import beside
 *           |  another. Git calls that a conflict. When every
 *           |  conflicting part of a file is exactly that, both sides
 *           |  kept (ours first), it is joined by code and shown for
 *           |  you to confirm. Anything else is not touched.
 *  How      |  `joinAppends` reads a file written with git's diff3
 *           |  markers (the base is in the middle). A part is
 *           |  joinable only when ours is the base plus lines and
 *           |  theirs is the base plus lines: nothing was changed or
 *           |  removed on either side. A line both sides added that
 *           |  is an import is kept once. One part that is not
 *           |  joinable makes the whole file not joinable (null): no
 *           |  half-resolved file.
 *  Note     |  Nothing is resolved silently: the caller keeps the
 *           |  result until the person says yes.
 * ------------------------------------------------------------------
 */

export interface Joined {
  text: string;
  /** How many conflicting parts were joined. */
  hunks: number;
}

const IMPORTISH =
  /^\s*(import\b|from\s+\S+\s+import\b|export\s+\*?\s*from\b|const\s+\w+\s*=\s*require\(|using\b|use\b|#include\b|require\b)/;

const startsWith = (a: string[], prefix: string[]) =>
  prefix.length <= a.length && prefix.every((l, i) => a[i] === l);

/** The file with every part joined (both sides' additions, ours first), or null when any part is more than that. */
export function joinAppends(file: string, first: 'ours' | 'theirs' = 'ours'): Joined | null {
  const eol = file.includes('\r\n') ? '\r\n' : '\n';
  const lines = file.split(/\r?\n/);
  const out: string[] = [];
  let hunks = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as string;
    if (!line.startsWith('<<<<<<< ') && line !== '<<<<<<<') {
      out.push(line);
      continue;
    }
    const ours: string[] = [];
    const base: string[] = [];
    const theirs: string[] = [];
    let part: 'ours' | 'base' | 'theirs' = 'ours';
    let closed = false;
    for (i += 1; i < lines.length; i += 1) {
      const l = lines[i] as string;
      if (part === 'ours' && (l.startsWith('||||||| ') || l === '|||||||')) part = 'base';
      else if ((part === 'ours' || part === 'base') && l === '=======') {
        if (part === 'ours') return null; // no base section: not diff3
        part = 'theirs';
      } else if (part === 'theirs' && (l.startsWith('>>>>>>> ') || l === '>>>>>>>')) {
        closed = true;
        break;
      } else (part === 'ours' ? ours : part === 'base' ? base : theirs).push(l);
    }
    if (!closed || !startsWith(ours, base) || !startsWith(theirs, base)) return null;
    const mine = ours.slice(base.length);
    const other = theirs.slice(base.length);
    if (!mine.length || !other.length) return null;
    const [x, y] = first === 'ours' ? [mine, other] : [other, mine];
    const seen = new Set(x);
    out.push(...base, ...x, ...y.filter((l) => !(IMPORTISH.test(l) && seen.has(l))));
    hunks += 1;
  }
  return hunks ? { text: out.join(eol), hunks } : null;
}
