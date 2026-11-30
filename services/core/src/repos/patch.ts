/**
 * ------------------------------------------------------------------
 *  Title    |  Commit by part or line
 *  Ref      |  DESIGN.md §17 · RP1a item 6 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read a file's diff as hunks and numbered lines, and
 *           |  turn a choice of hunks or single lines into a patch that
 *           |  git applies to the index (to stage them) or in reverse
 *           |  (to take them out of it).
 *  How      |  parseFileDiff reads `git diff -U3` for one path.
 *           |  buildPatch rewrites the hunks for the chosen lines: an
 *           |  unchosen added line is dropped, an unchosen deleted line
 *           |  becomes context (and the other way round when
 *           |  unstaging). The headers are recounted, and git is also
 *           |  told to recount (`apply --recount`), so a patch cannot
 *           |  disagree with itself. Binary files, deletions, mode
 *           |  changes, non-UTF-8 text and diffs that were cut short are
 *           |  not patchable: they go in whole.
 *  Note     |  The selection rules are the ones GitHub Desktop uses
 *           |  (MIT): written here from that description, not copied.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { AncileError, type FileHunks, type HunkSelection } from '@nvx/contracts';

type Kind = 'context' | 'add' | 'del';

export interface ParsedLine {
  kind: Kind;
  text: string;
  old_no: number | null;
  new_no: number | null;
  /** Followed by git's "\ No newline at end of file" marker. */
  noeol: boolean;
}

export interface ParsedHunk {
  index: number;
  header: string;
  old_start: number;
  old_count: number;
  new_start: number;
  new_count: number;
  tail: string;
  lines: ParsedLine[];
}

export interface ParsedFileDiff {
  /** Lines before the first hunk, exactly as git printed them. */
  head: string[];
  hunks: ParsedHunk[];
  patchable: boolean;
  reason: string | null;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

const badSelection = (why: string) =>
  new AncileError({
    code: 'repo.bad_selection',
    title: 'That part of the file cannot be staged',
    hint: why,
    status: 400,
    errorClass: 'permanent',
  });

/** A short fingerprint of a diff, so a selection made on one diff is not applied to another. */
export function digestOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 24);
}

/** What a selection depends on: the hunks and their lines, not the header printed above them. */
export function hunksDigest(parsed: ParsedFileDiff): string {
  return digestOf(
    parsed.hunks
      .map(
        (h) =>
          `${h.header}\n${h.lines.map((l) => `${l.kind.charAt(0)}${l.noeol ? '!' : ''}${l.text}`).join('\n')}`,
      )
      .join('\n'),
  );
}

export function parseFileDiff(diff: string, opts: { truncated?: boolean } = {}): ParsedFileDiff {
  const rows = diff.split('\n');
  if (rows.length && rows[rows.length - 1] === '') rows.pop();
  const head: string[] = [];
  const hunks: ParsedHunk[] = [];
  let cur: ParsedHunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  for (const row of rows) {
    const m = HUNK.exec(row);
    if (m) {
      cur = {
        index: hunks.length,
        header: row,
        old_start: Number(m[1]),
        old_count: m[2] === undefined ? 1 : Number(m[2]),
        new_start: Number(m[3]),
        new_count: m[4] === undefined ? 1 : Number(m[4]),
        tail: m[5] ?? '',
        lines: [],
      };
      oldNo = cur.old_start;
      newNo = cur.new_start;
      hunks.push(cur);
      continue;
    }
    if (!cur) {
      head.push(row);
      continue;
    }
    const c = row.charAt(0);
    if (c === '\\') {
      const last = cur.lines[cur.lines.length - 1];
      if (last) last.noeol = true;
    } else if (c === '+')
      cur.lines.push({ kind: 'add', text: row.slice(1), old_no: null, new_no: newNo++, noeol: false });
    else if (c === '-')
      cur.lines.push({ kind: 'del', text: row.slice(1), old_no: oldNo++, new_no: null, noeol: false });
    else if (c === ' ')
      cur.lines.push({ kind: 'context', text: row.slice(1), old_no: oldNo++, new_no: newNo++, noeol: false });
    // Anything else after the first hunk (another header) is ignored: a path-limited diff has one file.
  }

  const headText = head.join('\n');
  let reason: string | null = null;
  if (opts.truncated) reason = 'The diff is too large to stage part of. Stage the whole file.';
  else if (/^(Binary files|GIT binary patch)/m.test(`${headText}\n${rows.join('\n')}`))
    reason = 'A binary file goes in whole.';
  else if (/^deleted file mode/m.test(headText)) reason = 'A deleted file goes in whole: stage the deletion.';
  else if (/^(old mode|new mode)/m.test(headText)) reason = 'A change of file mode goes in whole.';
  else if (/^(rename|copy) (from|to)/m.test(headText)) reason = 'A renamed file goes in whole.';
  else if (rows.some((r) => r.includes('�')))
    reason = 'This file is not plain UTF-8 text, so it goes in whole.';
  else if (
    hunks.some((h) =>
      /^[ +-]Subproject commit /.test(
        h.lines.map((l) => `${l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}${l.text}`).join('\n'),
      ),
    )
  )
    reason = 'A submodule goes in whole.';
  return { head, hunks, patchable: reason === null && hunks.length > 0, reason };
}

/** The contract's view of a parsed diff. */
export function toFileHunks(
  path: string,
  staged: boolean,
  parsed: ParsedFileDiff,
  truncated: boolean,
): FileHunks {
  return {
    path,
    staged,
    patchable: parsed.patchable,
    reason: parsed.reason,
    hunks: parsed.hunks.map((h) => ({
      index: h.index,
      header: h.header,
      old_start: h.old_start,
      old_count: h.old_count,
      new_start: h.new_start,
      new_count: h.new_count,
      lines: h.lines.map((l) => ({ kind: l.kind, text: l.text, old_no: l.old_no, new_no: l.new_no })),
      whole_only: h.lines.some((l) => l.noeol),
    })),
    truncated,
    digest: hunksDigest(parsed),
  };
}

const isChange = (l: ParsedLine) => l.kind !== 'context';

/** Every change line of every hunk is chosen: the same as staging the whole file. */
export function selectsEverything(parsed: ParsedFileDiff, sel: HunkSelection[]): boolean {
  const chosen = normalise(parsed, sel);
  return parsed.hunks.every((h) => {
    const set = chosen.get(h.index);
    return h.lines.every((l, i) => !isChange(l) || set?.has(i));
  });
}

/** Selection by hunk index to the set of chosen line indexes, validated against the diff. */
function normalise(parsed: ParsedFileDiff, sel: HunkSelection[]): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>();
  for (const s of sel) {
    const h = parsed.hunks[s.hunk];
    if (!h)
      throw badSelection(`There is no part ${s.hunk + 1} in this file. Reload the diff and choose again.`);
    const set = out.get(h.index) ?? new Set<number>();
    if (s.lines === undefined) {
      h.lines.forEach((l, i) => {
        if (isChange(l)) set.add(i);
      });
    } else {
      if (h.lines.some((l) => l.noeol))
        throw badSelection('This part ends a file that has no final newline. Stage the whole part.');
      for (const i of s.lines) {
        const l = h.lines[i];
        if (!l || !isChange(l))
          throw badSelection('Only added and removed lines can be chosen, not the lines around them.');
        set.add(i);
      }
    }
    out.set(h.index, set);
  }
  return out;
}

/** The path git printed for the new side of a diff head (`+++ b/path`), or from the `diff --git` line. */
function targetHeader(head: string[]): { diff: string; minus: string; plus: string } {
  const diff = head.find((l) => l.startsWith('diff --git ')) ?? '';
  const plus = head.find((l) => l.startsWith('+++ '));
  const minus = head.find((l) => l.startsWith('--- '));
  if (!plus || !minus) throw badSelection('This file has no text changes to stage.');
  // A new file's old side is /dev/null; the index already holds the (empty) path, so say a/<path>.
  const fixedMinus = minus.startsWith('--- /dev/null') ? plus.replace(/^\+\+\+ b\//, '--- a/') : minus;
  const fixedPlus = plus.startsWith('+++ /dev/null') ? minus.replace(/^--- a\//, '+++ b/') : plus;
  return { diff, minus: fixedMinus, plus: fixedPlus };
}

/**
 * The patch for the chosen lines. Staging applies it to the index as it is (the old side); unstaging applies it
 * in reverse to the index as it is (the new side of `diff --cached`), where the unchosen lines flip.
 */
export function buildPatch(parsed: ParsedFileDiff, sel: HunkSelection[], opts: { reverse: boolean }): string {
  if (!parsed.patchable) throw badSelection(parsed.reason ?? 'This file goes in whole.');
  const chosen = normalise(parsed, sel);
  const { diff, minus, plus } = targetHeader(parsed.head);
  const out: string[] = [];
  let delta = 0;
  for (const h of parsed.hunks) {
    const set = chosen.get(h.index);
    if (!set || set.size === 0) continue;
    const body: string[] = [];
    let oldCount = 0;
    let newCount = 0;
    h.lines.forEach((l, i) => {
      const picked = set.has(i);
      let prefix: ' ' | '+' | '-' | null;
      if (l.kind === 'context') prefix = ' ';
      else if (l.kind === 'add') prefix = picked ? '+' : opts.reverse ? ' ' : null;
      else prefix = picked ? '-' : opts.reverse ? null : ' ';
      if (prefix === null) return;
      body.push(`${prefix}${l.text}`);
      if (l.noeol) body.push('\\ No newline at end of file');
      if (prefix !== '+') oldCount++;
      if (prefix !== '-') newCount++;
    });
    // The side git matches against keeps its start; the other side moves by what earlier hunks changed.
    let oldStart = h.old_start;
    let newStart = h.new_start;
    if (opts.reverse) oldStart = h.new_start - delta;
    else newStart = h.old_start + delta + (oldCount === 0 && newCount > 0 ? 1 : 0);
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${h.tail}`, ...body);
    delta += newCount - oldCount;
  }
  if (out.length === 0) throw badSelection('Choose at least one added or removed line.');
  return `${[diff, minus, plus, ...out].filter((x) => x !== '').join('\n')}\n`;
}
