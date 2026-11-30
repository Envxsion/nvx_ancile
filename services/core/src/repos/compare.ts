/**
 * ------------------------------------------------------------------
 *  Title    |  Compare branches
 *  Ref      |  DESIGN.md §17 · RP1a item 5 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two branches side by side: the commits each has that
 *           |  the other lacks, and the files the head branch changed
 *           |  since it left the base.
 *  How      |  `rev-list --left-right --count base...head` for the
 *           |  counts, `log base..head` and `head..base` for the
 *           |  commits, and the three-dot diff (`--name-status` with
 *           |  `--numstat`, rename-aware, NUL-separated) for the
 *           |  files, the way a pull request shows them. Read only:
 *           |  nothing is checked out or written.
 * ------------------------------------------------------------------
 */

import type { BranchCompare, BranchCompareFile } from '@nvx/contracts';
import { gitFailed, readLog, requireCommit, runGit, safeRef } from './git';

export interface CompareLimits {
  maxFiles?: number;
  maxCommits?: number;
}

/** `--name-status -z`: status NUL path NUL, and for a rename or copy status NUL from NUL to NUL. */
export function parseNameStatus(raw: string): { status: string; path: string; from?: string }[] {
  const t = raw.split('\0');
  const out: { status: string; path: string; from?: string }[] = [];
  for (let i = 0; i < t.length; ) {
    const code = t[i++] ?? '';
    if (!code) continue;
    const status = code.charAt(0);
    if (status === 'R' || status === 'C') {
      const from = t[i++] ?? '';
      out.push({ status, path: t[i++] ?? '', from });
    } else out.push({ status, path: t[i++] ?? '' });
  }
  return out;
}

/** `--numstat -z`: adds TAB dels TAB path NUL, and for a rename adds TAB dels TAB NUL from NUL to NUL. */
export function parseNumstat(raw: string): { additions: number | null; deletions: number | null }[] {
  const t = raw.split('\0');
  const out: { additions: number | null; deletions: number | null }[] = [];
  for (let i = 0; i < t.length; ) {
    const head = t[i++] ?? '';
    if (!head) continue;
    const [a = '', d = '', rest = ''] = head.split('\t');
    out.push({ additions: a === '-' ? null : Number(a), deletions: d === '-' ? null : Number(d) });
    if (rest === '') i += 2; // a rename: the old and new names follow as their own entries
  }
  return out;
}

export async function compareBranches(
  root: string,
  baseName: string,
  headName: string,
  limits: CompareLimits = {},
): Promise<BranchCompare> {
  const base = safeRef(baseName);
  const head = safeRef(headName);
  await requireCommit(root, base);
  await requireCommit(root, head);
  const maxFiles = limits.maxFiles ?? 300;
  const maxCommits = limits.maxCommits ?? 100;

  const counts = await runGit(root, ['rev-list', '--left-right', '--count', `${base}...${head}`], {
    timeoutMs: 20_000,
  });
  if (counts.code !== 0) throw gitFailed(['rev-list'], counts);
  const [behind = 0, ahead = 0] = counts.stdout.trim().split(/\s+/).map(Number);

  const [commitsAhead, commitsBehind] = await Promise.all([
    readLog(root, { range: `${base}..${head}`, limit: maxCommits }),
    readLog(root, { range: `${head}..${base}`, limit: maxCommits }),
  ]);

  const diffArgs = (kind: string) => [
    'diff',
    '--no-ext-diff',
    '--no-color',
    '-M',
    '-z',
    kind,
    `${base}...${head}`,
    '--',
  ];
  const [names, nums] = await Promise.all([
    runGit(root, diffArgs('--name-status'), { timeoutMs: 30_000, maxBytes: 4 * 1024 * 1024 }),
    runGit(root, diffArgs('--numstat'), { timeoutMs: 30_000, maxBytes: 4 * 1024 * 1024 }),
  ]);
  if (names.code !== 0) throw gitFailed(['diff'], names);
  const status = parseNameStatus(names.stdout);
  const stat = nums.code === 0 ? parseNumstat(nums.stdout) : [];
  const all: BranchCompareFile[] = status.map((s, i) => ({
    path: s.path,
    status: s.status,
    ...(s.from !== undefined && { from: s.from }),
    additions: stat[i]?.additions ?? null,
    deletions: stat[i]?.deletions ?? null,
  }));

  return {
    base,
    head,
    ahead,
    behind,
    commits_ahead: commitsAhead,
    commits_behind: commitsBehind,
    files: all.slice(0, maxFiles),
    truncated: all.length > maxFiles || ahead > maxCommits || behind > maxCommits || names.truncated,
  };
}
