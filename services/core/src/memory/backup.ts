/**
 * ------------------------------------------------------------------
 *  Title    |  Memory backup push
 *  Ref      |  PF1 (spec PF1) · docs/privacy.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Push the memory folder to the person's git remote
 *           |  without what a private notebook taught it. A private
 *           |  notebook's memory file (PROJECTS/<notebook>.md) stays
 *           |  on this computer, in every commit that ever touched it.
 *  How      |  `allowed` is the notebook files that may leave. Any other
 *           |  PROJECTS file the history has seen (a private notebook's,
 *           |  or a deleted one's) is taken out of a copy of the history
 *           |  made in a throwaway clone: each commit is rewritten with
 *           |  git plumbing (read-tree, update-index, write-tree,
 *           |  commit-tree) keeping its author, dates and message, and
 *           |  the rewritten head is pushed to the same branch name. No
 *           |  shell is involved. The memory folder is never changed.
 *           |  Nothing to hide: the plain push, as before. The rewrite is
 *           |  deterministic, so the next push adds to the same history.
 *  Note     |  A remote that already holds a private notebook's history
 *           |  from an earlier push refuses the cleaned one (not a
 *           |  fast-forward); the job says so and nothing is forced.
 *           |  TODO(phase-6): offer a one-off cleaned push.
 * ------------------------------------------------------------------
 */

import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gitProgram } from '../git/binary';

const run = promisify(execFile);

export interface BackupPush {
  memoryDir: string;
  remote: string;
  /** PROJECTS/<slug>.md files that may leave; null: no lookup, nothing is hidden. */
  allowed: readonly string[] | null;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
}

/** Every PROJECTS file any commit has had that `allowed` does not list. */
export async function hiddenMemoryFiles(
  memoryDir: string,
  allowed: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<string[]> {
  const { stdout } = await run(
    await gitProgram(),
    ['log', '--all', '--name-only', '--pretty=format:', '--no-renames', '-z', '--', 'PROJECTS'],
    { cwd: memoryDir, env, maxBuffer: 64 * 1024 * 1024 },
  );
  const ok = new Set(allowed);
  const seen = new Set<string>();
  for (const line of stdout.split(/[\0\r\n]+/)) {
    const p = line.trim();
    if (p.startsWith('PROJECTS/') && p.endsWith('.md') && !ok.has(p)) seen.add(p);
  }
  return [...seen].sort();
}

/** git with input on stdin; the output as text. */
async function git(
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  input?: string,
  timeoutMs = 120_000,
): Promise<string> {
  const bin = await gitProgram();
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    const timer = setTimeout(() => p.kill(), timeoutMs);
    p.stdout.on('data', (d: Buffer) => {
      out += d.toString('utf8');
    });
    p.stderr.on('data', (d: Buffer) => {
      err += d.toString('utf8');
    });
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(Object.assign(new Error(`git ${args[0]} failed`), { stderr: err, code }));
    });
    p.stdin.end(input ?? '');
  });
}

interface RawCommit {
  tree: string;
  parents: string[];
  author: string;
  committer: string;
  message: string;
}

const parseCommit = (raw: string): RawCommit => {
  const split = raw.indexOf('\n\n');
  const head = (split < 0 ? raw : raw.slice(0, split)).split('\n');
  const message = split < 0 ? '' : raw.slice(split + 2);
  const c: RawCommit = { tree: '', parents: [], author: '', committer: '', message };
  for (const l of head) {
    if (l.startsWith('tree ')) c.tree = l.slice(5);
    else if (l.startsWith('parent ')) c.parents.push(l.slice(7));
    else if (l.startsWith('author ')) c.author = l.slice(7);
    else if (l.startsWith('committer ')) c.committer = l.slice(10);
  }
  return c;
};

/** "Name <email> 1700000000 +0100" → the pieces commit-tree wants as environment. */
const who = (line: string) => {
  const m = /^(.*) <(.*)> (\d+ [+-]\d{4})$/.exec(line);
  return m ? { name: m[1] as string, email: m[2] as string, date: m[3] as string } : null;
};

/** The history of `head` in `dir` without `hidden`; the new head's id. */
async function withoutFiles(
  dir: string,
  head: string,
  hidden: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<string> {
  const index = join(dir, '.git', 'ancile-backup-index');
  const e = { ...env, GIT_INDEX_FILE: index };
  const order = (await git(dir, ['rev-list', '--reverse', '--topo-order', head], env, undefined, timeoutMs))
    .split('\n')
    .filter(Boolean);
  const mapped = new Map<string, string>();
  const input = `${hidden.join('\0')}\0`;
  for (const id of order) {
    const c = parseCommit(await git(dir, ['cat-file', 'commit', id], env, undefined, timeoutMs));
    const a = who(c.author);
    const k = who(c.committer);
    if (!a || !k) throw new Error('A commit in the memory folder has an author the backup cannot read.');
    await git(dir, ['read-tree', c.tree], e, undefined, timeoutMs);
    await git(dir, ['update-index', '--force-remove', '-z', '--stdin'], e, input, timeoutMs);
    const tree = (await git(dir, ['write-tree'], e, undefined, timeoutMs)).trim();
    const parents = c.parents.flatMap((p) => ['-p', mapped.get(p) ?? p]);
    const made = await git(
      dir,
      ['commit-tree', tree, ...parents],
      {
        ...env,
        GIT_AUTHOR_NAME: a.name,
        GIT_AUTHOR_EMAIL: a.email,
        GIT_AUTHOR_DATE: a.date,
        GIT_COMMITTER_NAME: k.name,
        GIT_COMMITTER_EMAIL: k.email,
        GIT_COMMITTER_DATE: k.date,
      },
      c.message,
      timeoutMs,
    );
    mapped.set(id, made.trim());
  }
  const out = mapped.get(head);
  if (!out) throw new Error('The memory folder has no history to back up.');
  return out;
}

export async function pushMemoryBackup(o: BackupPush): Promise<{ hidden: number }> {
  const hidden = o.allowed ? await hiddenMemoryFiles(o.memoryDir, o.allowed, o.env) : [];
  if (hidden.length === 0) {
    await run(await gitProgram(), ['push', '--quiet', o.remote, 'HEAD'], {
      cwd: o.memoryDir,
      timeout: o.timeoutMs,
      env: o.env,
    });
    return { hidden: 0 };
  }
  const dir = await mkdtemp(join(tmpdir(), 'ancile-backup-'));
  try {
    const branch = (
      await git(o.memoryDir, ['symbolic-ref', '--short', 'HEAD'], o.env, undefined, o.timeoutMs)
    ).trim();
    await run(await gitProgram(), ['clone', '--quiet', '--no-local', '--no-hardlinks', o.memoryDir, dir], {
      timeout: o.timeoutMs,
      env: o.env,
    });
    const head = (await git(dir, ['rev-parse', 'HEAD'], o.env, undefined, o.timeoutMs)).trim();
    const cleaned = await withoutFiles(dir, head, hidden, o.env, o.timeoutMs);
    await run(await gitProgram(), ['push', '--quiet', o.remote, `${cleaned}:refs/heads/${branch}`], {
      cwd: dir,
      timeout: o.timeoutMs,
      env: o.env,
    });
    return { hidden: hidden.length };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
