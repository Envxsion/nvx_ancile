/**
 * ------------------------------------------------------------------
 *  Title    |  Side-by-side conflict resolution
 *  Ref      |  DESIGN.md §17 · RP1bc item 3 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  After a merge (or a rebase, cherry-pick, revert or a
 *           |  stash that was brought back) stops on conflicts: list
 *           |  the files, read one file's conflicting parts as two
 *           |  sides, and, when the person chooses Continue, write
 *           |  every file from their choices, stage it and finish
 *           |  the operation.
 *  How      |  The folder's copy has git's markers; it is split into
 *           |  text and parts (`parseConflictText`) and rebuilt from
 *           |  the choices by `assembleConflict`: plain code, never a
 *           |  model, byte for byte except the parts. Lines keep
 *           |  their own endings (CRLF stays CRLF), a BOM stays, a
 *           |  file with no final newline keeps none. Nothing is
 *           |  written until Continue, and not then unless every
 *           |  conflicting file has a resolution, every part of it is
 *           |  decided, and the file is the one that was read (a
 *           |  digest). "Mine" is the side you are on, so in a
 *           |  rebase it is the commit being replayed (git's
 *           |  "theirs"), and the answers say so in words.
 *  Note     |  A file that is binary, not UTF-8, over 1.5 MB or a
 *           |  link is resolved whole (mine, theirs, or the folder's
 *           |  copy). A file deleted on one side is whole-file too.
 *           |  The idea of reading the conflict from git's stages is
 *           |  GitHub Desktop's (MIT); written here, not copied.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AncileError,
  type ConflictFile,
  type ConflictFileInfo,
  type ConflictKind,
  type ConflictList,
  type ConflictResolution,
  type ConflictSegment,
  type PartChoice,
  type RepoStatus,
} from '@nvx/contracts';
import { gitDirOf, gitFailed, operationOf, runGit, safePath } from './git';
import type { MergeOutcome } from './merge';

const MAX_TEXT = 1_500_000;
/** A byte order mark, kept when the file had one. */
const BOM = String.fromCharCode(0xfeff);

/* ---- text: markers in, parts out, parts in, text out ----------------------------------------- */

type Seg =
  | { kind: 'text'; lines: string[] }
  | { kind: 'conflict'; index: number; ours: string[]; theirs: string[]; base: string[] | null };

export interface ParsedConflicts {
  bom: boolean;
  eol: 'lf' | 'crlf';
  segments: Seg[];
  parts: number;
  /** "Mine" is git's ours (a merge, a cherry-pick) or git's theirs (a rebase replays your commit). */
  mineIsOurs: boolean;
  /** The words after the first `<<<<<<<` and `>>>>>>>`. */
  oursLabel: string;
  theirsLabel: string;
}

const stripEol = (l: string) => l.replace(/\r?\n$/, '');
const OPEN = /^(<{7,})(?: (.*))?$/;

/** Split text into plain text and conflicting parts. Markers that do not close are left as text. */
export function parseConflictText(raw: string, mineIsOurs: boolean): ParsedConflicts {
  const bom = raw.charCodeAt(0) === 0xfeff;
  const text = bom ? raw.slice(1) : raw;
  const lines = text.length ? (text.match(/[^\n]*\n|[^\n]+$/g) ?? []) : [];
  const crlf = lines.filter((l) => l.endsWith('\r\n')).length;
  const lf = lines.filter((l) => l.endsWith('\n') && !l.endsWith('\r\n')).length;
  const segments: Seg[] = [];
  let plain: string[] = [];
  let parts = 0;
  let oursLabel = '';
  let theirsLabel = '';
  const flush = () => {
    if (plain.length) segments.push({ kind: 'text', lines: plain });
    plain = [];
  };
  for (let i = 0; i < lines.length; ) {
    const open = OPEN.exec(stripEol(lines[i] as string));
    if (!open) {
      plain.push(lines[i] as string);
      i++;
      continue;
    }
    const n = (open[1] as string).length;
    const bar = '|'.repeat(n);
    const eq = '='.repeat(n);
    const gt = '>'.repeat(n);
    let base = -1;
    let sep = -1;
    let close = -1;
    for (let j = i + 1; j < lines.length; j++) {
      const s = stripEol(lines[j] as string);
      const again = OPEN.exec(s);
      if (again && (again[1] as string).length === n) break; // a new part before this one closed
      if (sep < 0 && base < 0 && (s === bar || s.startsWith(`${bar} `))) base = j;
      else if (sep < 0 && s === eq) sep = j;
      else if (sep >= 0 && (s === gt || s.startsWith(`${gt} `))) {
        close = j;
        break;
      }
    }
    if (close < 0) {
      plain.push(lines[i] as string);
      i++;
      continue;
    }
    flush();
    const oursEnd = base >= 0 ? base : sep;
    segments.push({
      kind: 'conflict',
      index: parts++,
      ours: lines.slice(i + 1, oursEnd),
      base: base >= 0 ? lines.slice(base + 1, sep) : null,
      theirs: lines.slice(sep + 1, close),
    });
    if (!oursLabel) oursLabel = (open[2] ?? '').trim();
    if (!theirsLabel)
      theirsLabel = stripEol(lines[close] as string)
        .slice(n)
        .trim();
    i = close + 1;
  }
  flush();
  return {
    bom,
    eol: crlf > lf ? 'crlf' : 'lf',
    segments,
    parts,
    mineIsOurs,
    oursLabel,
    theirsLabel,
  };
}

/** The lines of one part as `mine` and `theirs`, in the person's words. */
const sides = (p: ParsedConflicts, s: Extract<Seg, { kind: 'conflict' }>) =>
  p.mineIsOurs ? { mine: s.ours, theirs: s.theirs } : { mine: s.theirs, theirs: s.ours };

/** Make sure a line ends the way the file's lines end, so two pieces can be joined. */
const ended = (lines: string[], eol: string): string[] => {
  const last = lines[lines.length - 1];
  return last !== undefined && !last.endsWith('\n') ? [...lines.slice(0, -1), `${last}${eol}`] : lines;
};

/** The file rebuilt from its text and the choice for every part. Throws when a part has no choice. */
export function assembleConflict(p: ParsedConflicts, choices: readonly PartChoice[]): string {
  const by = new Map(choices.map((c) => [c.part, c] as const));
  const missing = p.segments
    .filter((s) => s.kind === 'conflict' && !by.has(s.index))
    .map((s) => (s as { index: number }).index + 1);
  if (missing.length)
    throw new AncileError({
      code: 'repo.conflict_undecided',
      title: `Choose for ${missing.length === 1 ? 'part' : 'parts'} ${missing.slice(0, 12).join(', ')}${missing.length > 12 ? ' and more' : ''}`,
      hint: 'Every conflicting part needs a choice before the merge can finish. Nothing was written.',
      status: 409,
      errorClass: 'permanent',
    });
  const eol = p.eol === 'crlf' ? '\r\n' : '\n';
  const out: string[] = [];
  for (const s of p.segments) {
    if (s.kind === 'text') {
      out.push(...s.lines);
      continue;
    }
    const c = by.get(s.index) as PartChoice;
    const { mine, theirs } = sides(p, s);
    if (c.take === 'mine') out.push(...mine);
    else if (c.take === 'theirs') out.push(...theirs);
    else if (c.take === 'both') out.push(...ended(mine, eol), ...theirs);
    else if (c.take === 'edit') {
      const own = c.text.replace(/\r?\n/g, eol);
      out.push(own && !own.endsWith('\n') ? `${own}${eol}` : own);
    }
  }
  return (p.bom ? BOM : '') + out.join('');
}

/** What the Cockpit draws: lines without their endings, sides named mine and theirs. */
export function viewSegments(p: ParsedConflicts): ConflictSegment[] {
  return p.segments.map((s): ConflictSegment => {
    if (s.kind === 'text') return { kind: 'text', lines: s.lines.map(stripEol) };
    const { mine, theirs } = sides(p, s);
    return {
      kind: 'conflict',
      index: s.index,
      mine: mine.map(stripEol),
      theirs: theirs.map(stripEol),
      base: s.base ? s.base.map(stripEol) : null,
    };
  });
}

/* ---- git: which files, and what is in them -------------------------------------------------- */

type Stage = 1 | 2 | 3;

/** Every unmerged path with the stages it has (1 base, 2 ours, 3 theirs). */
export async function unmergedFiles(root: string): Promise<Map<string, Set<Stage>>> {
  const r = await runGit(root, ['ls-files', '-u', '-z'], { timeoutMs: 15_000, maxBytes: 8 * 1024 * 1024 });
  const out = new Map<string, Set<Stage>>();
  if (r.code !== 0) return out;
  for (const rec of r.stdout.split('\0')) {
    const tab = rec.indexOf('\t');
    if (tab < 0) continue;
    const stage = Number(rec.slice(0, tab).split(' ')[2]) as Stage;
    const path = rec.slice(tab + 1);
    const set = out.get(path) ?? new Set<Stage>();
    set.add(stage);
    out.set(path, set);
  }
  return out;
}

const digestOf = (b: Buffer) => createHash('sha256').update(b).digest('hex').slice(0, 24);

type Kind = 'text' | 'binary' | 'large' | 'link' | 'missing';

async function readWork(
  root: string,
  path: string,
): Promise<{ kind: Kind; buf: Buffer | null; text: string }> {
  const abs = join(root, ...safePath(path).split('/'));
  const st = await lstat(abs).catch(() => null);
  if (!st) return { kind: 'missing', buf: null, text: '' };
  if (st.isSymbolicLink() || !st.isFile()) return { kind: 'link', buf: null, text: '' };
  if (st.size > MAX_TEXT) return { kind: 'large', buf: null, text: '' };
  const buf = await readFile(abs);
  if (buf.includes(0)) return { kind: 'binary', buf, text: '' };
  try {
    return { kind: 'text', buf, text: new TextDecoder('utf-8', { fatal: true }).decode(buf) };
  } catch {
    return { kind: 'binary', buf, text: '' };
  }
}

/** Whose side is "mine": git's ours, except in a rebase, which replays your commits as git's "theirs". */
const mineIsOurs = (op: RepoStatus['operation']) => op !== 'rebase';

const kindOfStages = (stages: Set<Stage>, ours: boolean): ConflictKind => {
  if (!stages.has(1)) return 'both_added';
  const mineGone = ours ? !stages.has(2) : !stages.has(3);
  const theirsGone = ours ? !stages.has(3) : !stages.has(2);
  return mineGone ? 'deleted_by_mine' : theirsGone ? 'deleted_by_theirs' : 'both_changed';
};

/** A label git wrote after a marker, in words a person would use. */
function tidy(label: string, fallback: string): string {
  const l = label.replace(/^refs\/(heads|remotes)\//, '').trim();
  if (!l || l === 'HEAD') return fallback;
  const m = /^(?:parent of )?[0-9a-f]{7,40}(?: \((.*)\))?$/.exec(l);
  if (m) return m[1] ? `commit "${m[1]}"` : `commit ${l.slice(0, 7)}`;
  return l;
}

async function rebaseOnto(root: string): Promise<string | null> {
  const dir = await gitDirOf(root);
  if (!dir) return null;
  for (const sub of ['rebase-merge', 'rebase-apply']) {
    const sha = (await readFile(join(dir, sub, 'onto'), 'utf8').catch(() => '')).trim();
    if (!sha) continue;
    const r = await runGit(root, ['name-rev', '--name-only', '--no-undefined', '--refs=refs/heads/*', sha], {
      timeoutMs: 5_000,
    });
    const n = r.code === 0 ? r.stdout.trim().replace(/[~^].*$/, '') : '';
    return n || sha.slice(0, 7);
  }
  return null;
}

export async function listConflicts(root: string, status: RepoStatus): Promise<ConflictList> {
  const op = status.operation;
  const ours = mineIsOurs(op);
  const unmerged = await unmergedFiles(root);
  const files: ConflictFileInfo[] = [];
  let labels: { ours: string; theirs: string } | null = null;
  for (const [path, stages] of [...unmerged].sort(([a], [b]) => a.localeCompare(b))) {
    const kind = kindOfStages(stages, ours);
    // A name git accepts and this code does not (it starts with a dash, say) is listed, and resolved whole.
    const work =
      kind === 'both_changed' || kind === 'both_added' ? await readWork(root, path).catch(() => null) : null;
    if (work?.kind === 'text') {
      const p = parseConflictText(work.text, ours);
      labels ??= p.parts ? { ours: p.oursLabel, theirs: p.theirsLabel } : null;
      files.push({ path, kind, text: true, parts: p.parts, by_hand: p.parts === 0 });
    } else files.push({ path, kind, text: false, parts: null, by_hand: false });
  }
  const here = status.branch ?? 'HEAD';
  let mine: string;
  let theirs: string;
  if (op === 'rebase') {
    mine = tidy(labels?.theirs ?? '', 'your commit');
    theirs = tidy(labels?.ours ?? '', (await rebaseOnto(root)) ?? 'the branch you are rebasing onto');
    // The branch name git printed for HEAD is not one when HEAD is detached mid-rebase.
    if (labels?.ours === 'HEAD' || !labels) theirs = (await rebaseOnto(root)) ?? theirs;
  } else {
    mine = tidy(labels?.ours ?? '', here);
    theirs = tidy(labels?.theirs ?? '', op === 'merge' ? 'the other branch' : 'the other side');
    if (mine === 'HEAD') mine = here;
  }
  return { operation: op, mine, theirs, files };
}

const notFound = (path: string) =>
  new AncileError({
    code: 'repo.conflict_not_found',
    title: `${path.slice(0, 120)} is not in conflict`,
    hint: 'It may have been resolved already. Reload the list of conflicts.',
    status: 404,
    errorClass: 'permanent',
  });

const notText = (path: string, why: string) =>
  new AncileError({
    code: 'repo.conflict_not_text',
    title: `${path.slice(0, 120)} cannot be shown side by side`,
    hint: `${why} Choose mine or theirs for the whole file, or fix it in an editor and keep the folder's copy.`,
    status: 409,
    errorClass: 'permanent',
  });

/** One conflicting file as parts, side by side. Reads the folder only. */
export async function readConflict(root: string, status: RepoStatus, rawPath: string): Promise<ConflictFile> {
  const path = safePath(rawPath);
  const unmerged = await unmergedFiles(root);
  const stages = unmerged.get(path);
  if (!stages) throw notFound(path);
  const kind = kindOfStages(stages, mineIsOurs(status.operation));
  if (kind === 'deleted_by_mine' || kind === 'deleted_by_theirs')
    throw notText(path, 'One side deleted this file, so there is nothing to compare.');
  const work = await readWork(root, path);
  if (work.kind !== 'text' || !work.buf)
    throw notText(
      path,
      work.kind === 'large'
        ? 'It is over 1.5 MB.'
        : work.kind === 'link'
          ? 'It is a link or a folder.'
          : work.kind === 'missing'
            ? 'It is not in the folder.'
            : 'It is binary or not plain UTF-8 text.',
    );
  const ours = mineIsOurs(status.operation);
  const p = parseConflictText(work.text, ours);
  const list = await listConflicts(root, status);
  return {
    path,
    digest: digestOf(work.buf),
    mine: list.mine,
    theirs: list.theirs,
    eol: p.eol,
    segments: viewSegments(p),
    parts: p.parts,
  };
}

/* ---- Continue ----------------------------------------------------------------------------- */

const git = async (root: string, args: string[]) => {
  const r = await runGit(root, args, { timeoutMs: 60_000 });
  if (r.code !== 0) throw gitFailed(args, r);
  return r.stdout;
};

/** The stage a side is, as `git checkout --ours|--theirs` means it (stage 2 and 3). */
const sideFlag = (side: 'mine' | 'theirs', ours: boolean) =>
  (side === 'mine') === ours ? '--ours' : '--theirs';

type Plan =
  | { path: string; write: Buffer }
  | { path: string; checkout: '--ours' | '--theirs' | null }
  | { path: string; keep: true };

/**
 * Finish what stopped. Every conflicting file must have a resolution; each is checked before the first byte is
 * written. Then the files are written and staged, and the operation is completed (the merge commit, or git's own
 * `--continue`). A rebase that stops again on the next commit answers with that commit's conflicts.
 */
export async function continueResolution(
  root: string,
  status: RepoStatus,
  resolutions: readonly ConflictResolution[],
): Promise<MergeOutcome> {
  const op = status.operation;
  const unmerged = await unmergedFiles(root);
  if (!op && unmerged.size === 0)
    throw new AncileError({
      code: 'repo.no_conflicts',
      title: 'There is nothing waiting to be resolved',
      hint: 'A merge, rebase or stash that stopped on conflicts can be finished here. Nothing is half done now.',
      status: 409,
      errorClass: 'permanent',
    });
  const ours = mineIsOurs(op);
  const by = new Map(resolutions.map((r) => [safePath(r.path), r] as const));
  for (const path of by.keys()) if (!unmerged.has(path)) throw notFound(path);
  const open = [...unmerged.keys()].filter((p) => !by.has(p));
  if (open.length)
    throw new AncileError({
      code: 'repo.conflicts_open',
      title: `${open.length === 1 ? 'A file is' : `${open.length} files are`} still in conflict`,
      hint: 'Choose what to keep in each one, then continue. Nothing was written.',
      status: 409,
      errorClass: 'permanent',
      detail: open.slice(0, 30).join('\n'),
    });

  // Check everything before the first write.
  const plan: Plan[] = [];
  for (const [path, r] of by) {
    if ('whole' in r) {
      if (r.whole === 'folder') plan.push({ path, keep: true });
      else {
        const stage: Stage = (r.whole === 'mine') === ours ? 2 : 3;
        const has = (unmerged.get(path) as Set<Stage>).has(stage);
        plan.push({ path, checkout: has ? sideFlag(r.whole, ours) : null });
      }
      continue;
    }
    const work = await readWork(root, path);
    if (work.kind !== 'text' || !work.buf)
      throw notText(path, 'Only a plain text file can be put together from parts.');
    if (digestOf(work.buf) !== r.digest)
      throw new AncileError({
        code: 'repo.conflict_changed',
        title: `${path.slice(0, 120)} changed since you looked at it`,
        hint: 'Nothing was written. Reload the file and choose again.',
        status: 409,
        errorClass: 'permanent',
      });
    plan.push({
      path,
      write: Buffer.from(assembleConflict(parseConflictText(work.text, ours), r.parts), 'utf8'),
    });
  }

  for (const step of plan) {
    const abs = join(root, ...step.path.split('/'));
    if ('write' in step) {
      await writeFile(abs, step.write);
      await git(root, ['add', '--', step.path]);
    } else if ('keep' in step) {
      const there = await lstat(abs).catch(() => null);
      await git(root, there ? ['add', '--', step.path] : ['rm', '--cached', '-q', '--', step.path]);
    } else if (step.checkout) {
      await git(root, ['checkout', step.checkout, '--', step.path]);
      await git(root, ['add', '--', step.path]);
    } else await git(root, ['rm', '-q', '--', step.path]);
  }
  if ((await unmergedFiles(root)).size)
    throw new AncileError({
      code: 'repo.conflicts_open',
      title: 'Some files are still in conflict',
      hint: 'Reload the list and choose again.',
      status: 409,
      errorClass: 'transient',
    });

  const done: Record<string, string[]> = {
    merge: ['commit', '--no-edit'],
    'cherry-pick': ['cherry-pick', '--continue'],
    revert: ['revert', '--continue'],
    rebase: ['rebase', '--continue'],
  };
  if (!op)
    return {
      output: `Resolved ${plan.length} ${plan.length === 1 ? 'file' : 'files'}. They are staged.`,
      conflicts: [],
    };
  const args = done[op] as string[];
  const r = await runGit(root, args, { timeoutMs: 120_000 });
  if (r.code === 0) return { output: r.stdout.trim().slice(0, 4_000), conflicts: [] };
  // A rebase or cherry-pick sequence can stop again on the next commit.
  if ((await operationOf(root)) === op) {
    const left = [...(await unmergedFiles(root)).keys()];
    if (left.length) return { output: (r.stdout || r.stderr).trim().slice(0, 4_000), conflicts: left };
  }
  throw gitFailed(args, r);
}
