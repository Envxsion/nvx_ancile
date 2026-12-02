/**
 * ------------------------------------------------------------------
 *  Title    |  The notes repository (git)
 *  Ref      |  NK1a · the memory module's git writer (memory/repo.ts)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Notes live as markdown files in their own git
 *           |  repository under ANCILE_DATA_DIR/notes, one folder per
 *           |  notebook. Every change is one commit, and the commit's
 *           |  trailers say who made it: you, or an agent with its run
 *           |  and model. History, diff and restore come from git.
 *  How      |  Same pattern as memory: simple-git, one write at a
 *           |  time (a promise queue), files written and committed
 *           |  together, and a write git refuses puts the files back
 *           |  as they were. A note's history is found by the
 *           |  `Ancile-Note: <id>` trailer, so a rename or a move to
 *           |  another folder keeps its history.
 *  Note     |  Bytes are kept as written (autocrlf off). Paths are
 *           |  checked before they touch the disk: relative, inside
 *           |  the root, never .git. This module writes files and
 *           |  commits them; what a note means is notes/service.ts.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { AncileError, type NoteActor } from '@nvx/contracts';
import { type SimpleGit, simpleGit } from 'simple-git';
import { gitClient } from '../git/binary';
import { gitConfig, undoStep as undoCommitStep } from '../memory/repo';

const undoStep = (step: string, path: string, fn: () => Promise<unknown>) =>
  undoCommitStep('notes', step, path, fn);

export interface GitChange {
  write?: { path: string; text: string }[];
  remove?: string[];
  rename?: { from: string; to: string }[];
}

export interface CommitInfo {
  /** `create`, `edit`, `append`, `move`, `delete`, `restore`, `migrate`, `outside`. */
  op: string;
  /** One line: what changed, for `git log`. */
  subject: string;
  actor: NoteActor;
  /** The notes this commit is about (the history of each is found by these). */
  notes: string[];
}

export interface RawCommit {
  sha: string;
  at: string;
  subject: string;
  trailers: Record<string, string[]>;
}

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

const TRAILER = /^(Ancile-[A-Za-z]+):[ \t]*(.*)$/;

export function formatMessage(c: CommitInfo): string {
  const lines = [`notes(${c.op}): ${c.subject.replace(/[\r\n]+/g, ' ').slice(0, 160)}`, ''];
  const a = c.actor;
  lines.push(
    `Ancile-Actor: ${a.kind === 'agent' ? 'agent' : a.kind === 'system' ? `system:${a.why}` : 'person'}`,
  );
  if (a.kind === 'agent') {
    if (a.name) lines.push(`Ancile-Agent: ${a.name.replace(/[\r\n]+/g, ' ')}`);
    if (a.run_id) lines.push(`Ancile-Run: ${a.run_id.replace(/[\r\n]+/g, ' ')}`);
    if (a.model) lines.push(`Ancile-Model: ${a.model.replace(/[\r\n]+/g, ' ')}`);
  }
  lines.push(`Ancile-Op: ${c.op}`);
  for (const id of c.notes) lines.push(`Ancile-Note: ${id}`);
  return lines.join('\n');
}

/** The actor a commit's trailers name (a commit with none is read as another program's work). */
export function actorOf(t: Record<string, string[]>): NoteActor {
  const actor = t['Ancile-Actor']?.[0];
  if (actor === 'person') return { kind: 'person' };
  if (actor === 'agent')
    return {
      kind: 'agent',
      name: t['Ancile-Agent']?.[0] ?? null,
      run_id: t['Ancile-Run']?.[0] ?? null,
      model: t['Ancile-Model']?.[0] ?? null,
    };
  const why = actor?.replace(/^system:/, '');
  return { kind: 'system', why: why === 'migration' || why === 'restore' ? why : 'outside' };
}

function badPath(p: string): AncileError {
  return new AncileError({
    code: 'note.bad_path',
    title: 'That is not a place a note can be kept',
    hint: 'Notes are markdown files inside the notes folder. This is likely a bug: report it.',
    status: 400,
    errorClass: 'bug',
    detail: p.slice(0, 200),
  });
}

/** The commits `log --format=%H%x1f%cI%x1f%B%x1e` printed, with their trailers. */
function parseLog(out: string): RawCommit[] {
  return out
    .split('\x1e')
    .map((r) => r.replace(/^\n/, ''))
    .filter((r) => r.trim())
    .map((r) => {
      const [sha = '', at = '', ...rest] = r.split('\x1f');
      const lines = rest.join('\x1f').split('\n');
      const trailers: Record<string, string[]> = {};
      for (const l of lines) {
        const m = TRAILER.exec(l.trim());
        if (!m) continue;
        const key = m[1] as string;
        trailers[key] = [...(trailers[key] ?? []), (m[2] ?? '').trim()];
      }
      return { sha: sha.trim(), at, subject: lines[0] ?? '', trailers };
    });
}

export interface NotesGitOptions {
  root: string;
  author: { name: string; email: string };
}

export class NotesGit {
  readonly root: string;
  private readonly author: { name: string; email: string };
  private git: SimpleGit;
  private queue: Promise<unknown> = Promise.resolve();
  private ready: Promise<void> | null = null;

  constructor(opts: NotesGitOptions) {
    this.root = resolve(opts.root);
    this.author = opts.author;
    this.git = simpleGit();
  }

  /** One mutation at a time: git's index is not safe to share. */
  serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** The absolute path of a repository-relative one, refusing anything that leaves the folder. */
  abs(path: string): string {
    const p = path.replace(/\\/g, '/');
    if (!p || p.startsWith('/') || p.split('/').some((s) => s === '..' || s === '.git' || s === ''))
      throw badPath(path);
    const full = resolve(this.root, p);
    if (!full.startsWith(this.root + sep)) throw badPath(path);
    return full;
  }

  /** Make the repository, once. Safe to call again. */
  ensure(): Promise<void> {
    this.ready ??= (async () => {
      await mkdir(this.root, { recursive: true });
      this.git = await gitClient(this.root);
      const isRepo = await stat(join(this.root, '.git'))
        .then(() => true)
        .catch(() => false);
      if (isRepo) return;
      await this.git.init();
      // Written straight into .git/config: five `git config` processes cost seconds on a busy Windows machine.
      await appendFile(join(this.root, '.git', 'config'), gitConfig(this.author));
      await writeFile(join(this.root, '.gitattributes'), '* -text\n');
      await this.git.add('.gitattributes');
      await this.git.commit('notes: start the notes folder', undefined, {
        '--allow-empty': null,
        '--author': `${this.author.name} <${this.author.email}>`,
      });
    })().catch((err) => {
      this.ready = null;
      throw err;
    });
    return this.ready;
  }

  /** The file's text now, or null when it is not there. */
  async read(path: string): Promise<string | null> {
    return readFile(this.abs(path), 'utf8').catch(() => null);
  }

  async exists(path: string): Promise<boolean> {
    return stat(this.abs(path))
      .then((s) => s.isFile())
      .catch(() => false);
  }

  /** The last commit that touched the file (a sha), or null. */
  async lastCommit(path: string): Promise<string | null> {
    await this.ensure();
    const out = (await this.git.raw(['log', '-1', '--format=%H', '--', path])).trim();
    return out || null;
  }

  /** The text at a commit. */
  async showAt(sha: string, path: string): Promise<string | null> {
    await this.ensure();
    if (!/^[0-9a-f]{7,40}$/.test(sha)) return null;
    return this.git.show([`${sha}:${path}`]).catch(() => null);
  }

  /**
   * The text a file had just before the commit that deleted it, with the path: found by the note's trailer,
   * so a note deleted under another name or folder still comes back.
   */
  async lastText(noteId: string): Promise<{ path: string; text: string } | null> {
    await this.ensure();
    if (!/^[A-Za-z0-9_]+$/.test(noteId)) return null;
    const shas = (
      await this.git.raw(['log', '--format=%H', '-n', '40', '-E', `--grep=^Ancile-Note: ${noteId}$`])
    )
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const sha of shas) {
      const files = (
        await this.git.raw(['diff-tree', '--no-commit-id', '--name-only', '-r', '-m', '--first-parent', sha])
      )
        .split('\n')
        .filter((f) => f.endsWith('.md') && f.includes(`--${noteId}.md`));
      for (const f of files) {
        const text = await this.showAt(sha, f);
        if (text !== null) return { path: f, text };
      }
    }
    return null;
  }

  /** The commits that are about a note, newest first. */
  async history(noteId: string, limit: number): Promise<RawCommit[]> {
    await this.ensure();
    if (!/^[A-Za-z0-9_]+$/.test(noteId)) return [];
    const out = await this.git.raw([
      'log',
      '-n',
      String(limit),
      '-E',
      `--grep=^Ancile-Note: ${noteId}$`,
      '--format=%H%x1f%cI%x1f%B%x1e',
    ]);
    return parseLog(out);
  }

  /** Every commit one run made (found by its `Ancile-Run` trailer), newest first: its activity across notes. */
  async byRun(runId: string, limit = 200): Promise<RawCommit[]> {
    await this.ensure();
    if (!/^[A-Za-z0-9_:-]+$/.test(runId)) return [];
    const out = await this.git.raw([
      'log',
      '-n',
      String(limit),
      '-E',
      `--grep=^Ancile-Run: ${runId}$`,
      '--format=%H%x1f%cI%x1f%B%x1e',
    ]);
    return parseLog(out);
  }

  /**
   * The note's file as it was at a commit (or just before it, with `before`), found by the id in the file name, so
   * a note that was renamed or moved since is still found. Null when the note had no file then.
   */
  async noteAt(sha: string, noteId: string, before = false): Promise<{ path: string; text: string } | null> {
    await this.ensure();
    if (!/^[0-9a-f]{7,40}$/.test(sha) || !/^[A-Za-z0-9_]+$/.test(noteId)) return null;
    const rev = before ? `${sha}^` : sha;
    const names = (await this.git.raw(['ls-tree', '-r', '--name-only', rev]).catch(() => ''))
      .split('\n')
      .map((n) => n.trim())
      .filter((n) => n.endsWith(`--${noteId}.md`));
    const path = names[0];
    if (!path) return null;
    const text = await this.git.show([`${rev}:${path}`]).catch(() => null);
    return text === null ? null : { path, text };
  }

  /** How many commits are about a note. */
  async count(noteId: string): Promise<number> {
    await this.ensure();
    if (!/^[A-Za-z0-9_]+$/.test(noteId)) return 0;
    const out = await this.git.raw(['rev-list', '--count', '-E', `--grep=^Ancile-Note: ${noteId}$`, 'HEAD']);
    return Number(out.trim()) || 0;
  }

  /** Every markdown file under the notes folder (not inside a dot folder), as repository-relative paths. */
  async files(): Promise<string[]> {
    await this.ensure();
    const out: string[] = [];
    const walk = async (dir: string) => {
      for (const ent of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (ent.name.startsWith('.')) continue;
        const full = join(dir, ent.name);
        if (ent.isDirectory()) await walk(full);
        else if (ent.name.endsWith('.md')) out.push(relative(this.root, full).split(sep).join('/'));
      }
    };
    await walk(this.root);
    return out.sort();
  }

  /**
   * Make the change and commit it as one step. If git refuses (a lock, a full disk), the files go back to
   * what they were and nothing stays staged. Call inside `serial`.
   */
  async apply(change: GitChange, commit: CommitInfo): Promise<string> {
    await this.ensure();
    const writes = change.write ?? [];
    const renames = change.rename ?? [];
    const all = [
      ...new Set([
        ...writes.map((w) => w.path),
        ...(change.remove ?? []),
        ...renames.flatMap((r) => [r.from, r.to]),
      ]),
    ];
    const before = new Map<string, string | null>();
    for (const p of all) before.set(p, await this.read(p));
    // A file to remove that is already gone (deleted by hand, or by an earlier change) has nothing to stage.
    const removes = (change.remove ?? []).filter((p) => before.get(p) !== null);
    const named = new Set([
      ...writes.map((w) => w.path),
      ...removes,
      ...renames.flatMap((r) => [r.from, r.to]),
    ]);
    const paths = all.filter((p) => named.has(p));
    if (!paths.length) return (await this.git.revparse(['HEAD'])).trim();
    try {
      for (const r of renames) {
        await mkdir(dirname(this.abs(r.to)), { recursive: true });
        await rename(this.abs(r.from), this.abs(r.to));
      }
      for (const w of writes) {
        await mkdir(dirname(this.abs(w.path)), { recursive: true });
        await writeFile(this.abs(w.path), w.text, 'utf8');
      }
      for (const p of removes) await rm(this.abs(p), { force: true });
      const spec = await this.pathspec(paths);
      await this.git.raw(['add', '-A', ...spec]);
      await this.git.raw([
        'commit',
        '-m',
        formatMessage(commit),
        '--author',
        `${this.author.name} <${this.author.email}>`,
        ...spec,
      ]);
      return (await this.git.revparse(['HEAD'])).trim();
    } catch (err) {
      for (const [p, text] of before) {
        if (text === null) await undoStep('remove the new file', p, () => rm(this.abs(p), { force: true }));
        else
          await undoStep('put the file back', p, async () => {
            await mkdir(dirname(this.abs(p)), { recursive: true });
            await writeFile(this.abs(p), text, 'utf8');
          });
      }
      await undoStep('unstage', paths.join(', '), async () =>
        this.git.raw(['reset', '--quiet', ...(await this.pathspec(paths))]),
      );
      throw err;
    }
  }

  /**
   * The paths as a file git reads (NUL-separated), so a move of thousands of notes never meets the command-line
   * length limit. Kept inside .git, where nothing else looks.
   */
  private async pathspec(paths: string[]): Promise<string[]> {
    const file = join(this.root, '.git', 'ancile-pathspec');
    await writeFile(file, `${paths.join('\0')}\0`, 'utf8');
    return [`--pathspec-from-file=${file}`, '--pathspec-file-nul'];
  }

  /** A commit with no file change: a marker that something changed outside and was noticed. Call inside `serial`. */
  async mark(commit: CommitInfo): Promise<string> {
    await this.ensure();
    await this.git.commit(formatMessage(commit), undefined, {
      '--allow-empty': null,
      '--author': `${this.author.name} <${this.author.email}>`,
    });
    return (await this.git.revparse(['HEAD'])).trim();
  }

  /** Is this path changed in the folder but not committed? */
  async dirty(path: string): Promise<boolean> {
    await this.ensure();
    return (await this.git.raw(['status', '--porcelain', '--', path])).trim().length > 0;
  }
}
