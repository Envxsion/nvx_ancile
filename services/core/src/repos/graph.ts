/**
 * ------------------------------------------------------------------
 *  Title    |  The branch tree's data
 *  Ref      |  DESIGN.md §17 · RP1bc item 1 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The history of every branch, remote branch and tag, in
 *           |  ranges, with each commit's parents and the names that
 *           |  point at it, so the Cockpit can draw lanes; and one
 *           |  commit's message and files for when it is opened.
 *  How      |  `git log --branches --remotes --tags HEAD --topo-order`
 *           |  with `--skip` and `--max-count`: a parent always comes
 *           |  after its children, which is all the lane drawing
 *           |  needs. A range is cut from the refs as they are now, and
 *           |  carries a fingerprint of them; a later range sent with
 *           |  an older fingerprint is refused, so one tree is never
 *           |  cut from two histories. Nothing is checked out or
 *           |  written. The lanes themselves are laid out in the
 *           |  Cockpit, a range at a time.
 *  Note     |  The count of all commits is read with the first range
 *           |  only. A very large history is never read whole: each
 *           |  range is at most 500 commits.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import {
  AncileError,
  type CommitDetail,
  type GraphCommit,
  type GraphPage,
  type GraphRef,
} from '@nvx/contracts';
import { parseNameStatus, parseNumstat } from './compare';
import { gitFailed, runGit } from './git';
import { authorshipOfTrailers, messageWithoutTrailers } from './trailers';

export const GRAPH_MAX = 500;
const GRAPH_DEFAULT = 200;
const SELECT = ['--branches', '--remotes', '--tags'];
const FORMAT = '%H%x1f%P%x1f%s%x1f%an%x1f%aI%x1f%D%x1f%(trailers:only,unfold)%x1e';

/** A fingerprint of every branch, tag and HEAD: it changes when any of them moves. */
export async function refsDigest(root: string): Promise<string> {
  const [refs, head, sym] = await Promise.all([
    runGit(
      root,
      ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads', 'refs/remotes', 'refs/tags'],
      {
        timeoutMs: 15_000,
        maxBytes: 8 * 1024 * 1024,
      },
    ),
    runGit(root, ['rev-parse', '--verify', '-q', 'HEAD'], { timeoutMs: 5_000 }),
    runGit(root, ['symbolic-ref', '-q', 'HEAD'], { timeoutMs: 5_000 }),
  ]);
  return createHash('sha256')
    .update(refs.stdout)
    .update('\0')
    .update(head.stdout.trim())
    .update('\0')
    .update(sym.stdout.trim())
    .digest('hex')
    .slice(0, 20);
}

/** The names `%D` printed (with `--decorate=full`), as the tree shows them: this branch first, tags last. */
export function parseDecorations(raw: string): GraphRef[] {
  const out: GraphRef[] = [];
  for (const token of raw.split(', ')) {
    const t = token.trim();
    if (!t) continue;
    if (t === 'HEAD') out.push({ name: 'HEAD', kind: 'head' });
    else if (t.startsWith('HEAD -> refs/heads/'))
      out.push({ name: t.slice('HEAD -> refs/heads/'.length), kind: 'branch', current: true });
    else if (t.startsWith('tag: refs/tags/'))
      out.push({ name: t.slice('tag: refs/tags/'.length), kind: 'tag' });
    else if (t.startsWith('refs/heads/')) out.push({ name: t.slice('refs/heads/'.length), kind: 'branch' });
    else if (t.startsWith('refs/remotes/')) {
      const name = t.slice('refs/remotes/'.length);
      // origin/HEAD only says which branch the remote shows first; it is not a branch of its own.
      if (!name.endsWith('/HEAD')) out.push({ name, kind: 'remote' });
    }
    // refs/stash and the like are not branches: left out.
  }
  const rank = (r: GraphRef) =>
    r.current ? 0 : r.kind === 'head' ? 1 : r.kind === 'branch' ? 2 : r.kind === 'remote' ? 3 : 4;
  return out.sort((a, b) => rank(a) - rank(b));
}

export function graphLimit(raw: unknown): number {
  const n = Math.floor(Number(raw ?? GRAPH_DEFAULT));
  return Number.isFinite(n) ? Math.min(GRAPH_MAX, Math.max(1, n)) : GRAPH_DEFAULT;
}

export function graphSkip(raw: unknown): number {
  const n = Math.floor(Number(raw ?? 0));
  return Number.isFinite(n) ? Math.min(50_000_000, Math.max(0, n)) : 0;
}

/** One range of the tree. `tip` is the fingerprint of an earlier range of the same tree, when this is a later one. */
export async function readGraph(
  root: string,
  opts: { skip?: number; limit?: number; tip?: string | null } = {},
): Promise<GraphPage> {
  const skip = opts.skip ?? 0;
  const limit = opts.limit ?? GRAPH_DEFAULT;
  const [tip, headRes, symRes] = await Promise.all([
    refsDigest(root),
    runGit(root, ['rev-parse', '--verify', '-q', 'HEAD'], { timeoutMs: 5_000 }),
    runGit(root, ['symbolic-ref', '-q', 'HEAD'], { timeoutMs: 5_000 }),
  ]);
  if (opts.tip && opts.tip !== tip)
    throw new AncileError({
      code: 'repo.graph_changed',
      title: 'The branches moved while you were looking',
      hint: 'The tree starts again from the top so it matches what is there now.',
      status: 409,
      errorClass: 'transient',
    });
  const head = headRes.code === 0 ? headRes.stdout.trim() : null;
  const detached = head !== null && symRes.code !== 0;
  const select = head ? [...SELECT, 'HEAD'] : SELECT;

  // A repository with no commit yet has nothing to draw.
  const probe = await runGit(root, ['rev-list', '--max-count=1', ...select], { timeoutMs: 10_000 });
  if (probe.code !== 0 || !probe.stdout.trim())
    return { commits: [], next: null, total: skip === 0 ? 0 : null, tip, head, detached };

  const [log, count] = await Promise.all([
    runGit(
      root,
      [
        'log',
        ...select,
        '--topo-order',
        '--decorate=full',
        `--skip=${skip}`,
        `--max-count=${limit + 1}`,
        `--format=${FORMAT}`,
      ],
      { timeoutMs: 30_000, maxBytes: 16 * 1024 * 1024 },
    ),
    // The count is a nicety: on a history so large that git cannot count it quickly, the range comes without it.
    skip === 0
      ? runGit(root, ['rev-list', '--count', ...select], { timeoutMs: 8_000 }).catch(() => null)
      : Promise.resolve(null),
  ]);
  if (log.code !== 0) throw gitFailed(['log'], log);
  const rows = log.stdout
    .split('\x1e')
    .map((x) => x.replace(/^\n+/, ''))
    .filter((x) => x.trim());
  const commits: GraphCommit[] = rows.slice(0, limit).map((x) => {
    const [sha = '', parents = '', subject = '', author = '', at = '', refs = '', trailers = ''] =
      x.split('\x1f');
    const authorship = authorshipOfTrailers(trailers);
    return {
      sha,
      short: sha.slice(0, 7),
      parents: parents.split(' ').filter(Boolean),
      subject,
      author,
      at,
      refs: parseDecorations(refs),
      ...(authorship && { authorship }),
    };
  });
  return {
    commits,
    next: rows.length > limit ? skip + limit : null,
    total: count && count.code === 0 ? Number(count.stdout.trim()) || 0 : null,
    tip,
    head,
    detached,
  };
}

const SHA = /^[0-9a-f]{7,64}$/i;
const MAX_FILES = 300;

/** One commit: its whole message, its parents, and the files it changed (a merge against its first parent). */
export async function readCommit(root: string, sha: string): Promise<CommitDetail> {
  if (!SHA.test(sha))
    throw new AncileError({
      code: 'repo.bad_ref',
      title: 'That is not a commit id',
      hint: 'A commit id is 7 to 40 letters and numbers, like 3fa9c21.',
      status: 400,
      errorClass: 'permanent',
    });
  const info = await runGit(
    root,
    [
      'log',
      '-1',
      '--no-walk',
      `--format=%H%x1f%P%x1f%s%x1f%an%x1f%aI%x1f%b%x1f%(trailers:only,unfold)`,
      sha,
      '--',
    ],
    { timeoutMs: 15_000 },
  );
  if (info.code !== 0 || !info.stdout.trim())
    throw new AncileError({
      code: 'repo.no_such_commit',
      title: 'There is no such commit here',
      hint: 'It may have been rewritten or removed. Reload the tree.',
      status: 404,
      errorClass: 'permanent',
    });
  const [full = '', parents = '', subject = '', author = '', at = '', body = '', trailers = ''] = info.stdout
    .replace(/\n$/, '')
    .split('\x1f');
  const parentList = parents.split(' ').filter(Boolean);
  // Against the first parent; a root commit against the empty tree.
  const base = parentList[0] ?? '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
  const diffArgs = (kind: string) => [
    'diff',
    '--no-ext-diff',
    '--no-color',
    '-M',
    '-z',
    kind,
    base,
    full,
    '--',
  ];
  const [names, nums] = await Promise.all([
    runGit(root, diffArgs('--name-status'), { timeoutMs: 30_000, maxBytes: 4 * 1024 * 1024 }),
    runGit(root, diffArgs('--numstat'), { timeoutMs: 30_000, maxBytes: 4 * 1024 * 1024 }),
  ]);
  const status = names.code === 0 ? parseNameStatus(names.stdout) : [];
  const stat = nums.code === 0 ? parseNumstat(nums.stdout) : [];
  const files = status.slice(0, MAX_FILES).map((s, i) => ({
    path: s.path,
    status: s.status,
    ...(s.from !== undefined && { from: s.from }),
    additions: stat[i]?.additions ?? null,
    deletions: stat[i]?.deletions ?? null,
  }));
  const authorship = authorshipOfTrailers(trailers);
  return {
    sha: full,
    short: full.slice(0, 7),
    subject,
    body: messageWithoutTrailers(body.trim()),
    author,
    at,
    parents: parentList,
    files,
    truncated: status.length > MAX_FILES || names.truncated,
    ...(authorship && { authorship }),
  };
}
