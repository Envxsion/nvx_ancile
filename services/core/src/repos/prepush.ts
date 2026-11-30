/**
 * ------------------------------------------------------------------
 *  Title    |  The check before a push
 *  Ref      |  DESIGN.md §17 · RP1a item 8 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Before commits leave this computer, look at what they
 *           |  hold: lines that look like secrets, and files over
 *           |  50 MB. If either is found the person is asked, with the
 *           |  findings, before anything is sent.
 *  How      |  The commits to push are `<upstream>..HEAD`, or with no
 *           |  upstream everything no remote has (`HEAD --not
 *           |  --remotes`). Secrets: every added line of `git log -p`
 *           |  goes through the one detector (obs/redact holdsSecret),
 *           |  and a finding names the file, commit and line, never the
 *           |  value. Size: `rev-list --objects` and `cat-file
 *           |  --batch-check` read each new blob's size without
 *           |  loading it. A very large push is read up to a cap and
 *           |  says so (`incomplete`). A file kept by Git LFS is a
 *           |  small pointer, so it passes.
 * ------------------------------------------------------------------
 */

import type { PushCheck, PushFinding, RepoStatus } from '@nvx/contracts';
import { holdsSecret } from '../obs/redact';
import { runGit } from './git';

export const LARGE_FILE_BYTES = 50 * 1024 * 1024;
const SCAN_BYTES = 16 * 1024 * 1024;
const MAX_FINDINGS = 50;
const MAX_LINE = 20_000;

export interface CheckOptions {
  /** Files over this many bytes are findings (50 MB unless a test says otherwise). */
  largeBytes?: number;
  /** How much of the patch text to read before saying the check was partial. */
  scanBytes?: number;
}

/** The revisions that name the commits a push would send. */
function range(status: RepoStatus): string[] {
  return status.upstream ? [`${status.upstream}..HEAD`] : ['HEAD', '--not', '--remotes'];
}

export async function checkPush(
  root: string,
  status: RepoStatus,
  opts: CheckOptions = {},
): Promise<PushCheck> {
  if (!status.branch && !status.head) return { commits: 0, findings: [], incomplete: false };
  const revs = range(status);
  const count = await runGit(root, ['rev-list', '--count', ...revs], { timeoutMs: 20_000 });
  const commits = count.code === 0 ? Number(count.stdout.trim()) || 0 : 0;
  if (commits === 0) return { commits: 0, findings: [], incomplete: false };

  const findings: PushFinding[] = [];
  let incomplete = false;

  // Secrets: the lines the commits add.
  const patch = await runGit(
    root,
    ['log', '--no-color', '--no-ext-diff', '--no-merges', '-p', '-U0', '--format=%x1e%h', ...revs, '--'],
    { timeoutMs: 60_000, maxBytes: opts.scanBytes ?? SCAN_BYTES },
  );
  if (patch.truncated) incomplete = true;
  const seen = new Set<string>();
  for (const block of patch.stdout.split('\x1e')) {
    if (!block.trim()) continue;
    const nl = block.indexOf('\n');
    const commit = (nl < 0 ? block : block.slice(0, nl)).trim();
    let path = '';
    let line = 0;
    for (const row of (nl < 0 ? '' : block.slice(nl + 1)).split('\n')) {
      if (row.startsWith('+++ ')) {
        path = row === '+++ /dev/null' ? '' : row.replace(/^\+\+\+ b\//, '').replace(/\t.*$/, '');
        continue;
      }
      const h = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(row);
      if (h) {
        line = Number(h[1]);
        continue;
      }
      if (!row.startsWith('+') || !path) continue;
      const n = line++;
      if (findings.length >= MAX_FINDINGS) {
        incomplete = true;
        break;
      }
      if (!holdsSecret(row.slice(1, MAX_LINE))) continue;
      const key = `${commit}:${path}:${n}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({ kind: 'secret', path, commit, detail: `Looks like a key or token on line ${n}.` });
    }
  }

  // Size: every blob the push would send for the first time.
  const limit = opts.largeBytes ?? LARGE_FILE_BYTES;
  const objects = await runGit(root, ['rev-list', '--objects', ...revs], {
    timeoutMs: 60_000,
    maxBytes: SCAN_BYTES,
  });
  if (objects.truncated) incomplete = true;
  const named = new Map<string, string>();
  for (const l of objects.stdout.split('\n')) {
    const sp = l.indexOf(' ');
    if (sp > 0) named.set(l.slice(0, sp), l.slice(sp + 1));
  }
  if (named.size) {
    const sizes = await runGit(
      root,
      ['cat-file', '--batch-check=%(objecttype) %(objectsize) %(objectname)'],
      {
        timeoutMs: 60_000,
        maxBytes: SCAN_BYTES,
        input: `${[...named.keys()].join('\n')}\n`,
      },
    );
    for (const l of sizes.stdout.split('\n')) {
      const [type, size, oid] = l.split(' ');
      if (type !== 'blob' || !oid || Number(size) <= limit) continue;
      const path = named.get(oid) ?? '(unnamed)';
      const first = await runGit(root, ['log', '-1', '--format=%h', ...revs, '--', path], {
        timeoutMs: 20_000,
      });
      const mb = Math.round(Number(size) / (1024 * 1024));
      const over = limit >= 1024 * 1024 ? `${Math.round(limit / (1024 * 1024))} MB` : `${limit} bytes`;
      findings.push({
        kind: 'large_file',
        path,
        commit: first.stdout.trim() || '(unknown)',
        detail: `${mb >= 1 ? `${mb} MB` : `${Number(size)} bytes`}, over the ${over} limit.`,
      });
    }
  }
  return { commits, findings: findings.slice(0, MAX_FINDINGS), incomplete };
}

/** A short list of what was found for a message: paths and kinds only, never a value. */
export function describeFindings(findings: PushFinding[], max = 5): string {
  const shown = findings
    .slice(0, max)
    .map((f) => `${f.path} (${f.kind === 'secret' ? 'a secret' : 'a large file'})`)
    .join(', ');
  return findings.length > max ? `${shown} and ${findings.length - max} more` : shown;
}
