/**
 * ------------------------------------------------------------------
 *  Title    |  The shadow store of one folder
 *  Ref      |  spec LB5 (items 1 to 3, 7, 9) ·
 *           |  FB review 16 Nov, section 7, C5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep a checkpointed history of a folder outside the
 *           |  folder: a git directory under <data>/undo/<id>/ with the
 *           |  folder as its work tree. Each checkpoint is a commit, so
 *           |  what it costs follows the change, not the folder.
 *  How      |  `checkpoint` lists what changed (one `git status`, with
 *           |  files the project's `.gitignore` hides included: its
 *           |  rules never decide what is stored), drops what must not
 *           |  be stored (protected files, links, files over 25 MB),
 *           |  writes the rest into the index (`update-index`, which
 *           |  never reads the ignore rules or follows a link) and commits with trailers that
 *           |  name the run, step, engine, model and message. A tree
 *           |  that did not change makes no commit. One lock per folder
 *           |  in this process serialises every write to a store.
 *           |  Reads (trees, raw diffs, blobs, size) are plain plumbing.
 *  Note     |  TODO(phase-5): on a volume that ignores case, a rename
 *           |  that only changes case is invisible to git, so it is not
 *           |  checkpointed.
 *           |  The folder's own `.git` is never read or written.
 *           |  Restoring files is restore.ts; deciding what to restore
 *           |  and when is service.ts.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { emptyConfigPath, ShadowGit } from './git';
import { ATTRIBUTES_TEXT, EXCLUDE_FILE_TEXT, isExcludedPath, isProtectedPath, MAX_FILE_BYTES } from './rules';

export type CheckpointKind = 'baseline' | 'step' | 'before-undo' | 'undo' | 'redo' | 'manual';

export interface CheckpointMeta {
  kind: CheckpointKind;
  subject?: string;
  run?: string;
  step?: string;
  tool?: string;
  engine?: string;
  model?: string;
  thread?: string;
  /** The person's message this run answers. */
  message?: string;
  /** The assistant message the run wrote. */
  answer?: string;
  /** An undo or a redo: its id, and the checkpoint it came from. */
  undo?: string;
  of?: string;
}

/** What a checkpoint saw but did not store. */
export interface NotStored {
  /** Files git would not take (a name it refuses): left out, and not tried again. */
  rejected: string[];
  protected: string[];
  large: { path: string; bytes: number }[];
  links: string[];
  nested: string[];
}

export interface Checkpoint {
  /** The commit; HEAD when nothing changed. */
  commit: string;
  /** True when a new commit was made. */
  changed: boolean;
  at: number;
  notStored: NotStored;
}

export interface CommitInfo {
  commit: string;
  parent: string | null;
  at: number;
  trailers: Record<string, string>;
  subject: string;
}

export interface TreeEntry {
  mode: string;
  sha: string;
}

/** One line of `diff-tree --raw`. `from` and `to` are null on the side where the file does not exist. */
export interface RawChange {
  path: string;
  from: TreeEntry | null;
  to: TreeEntry | null;
}

export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const NUL_SHA = '0000000000000000000000000000000000000000';
const TRAILER_KEYS: Record<keyof Omit<CheckpointMeta, 'subject' | 'kind'> | 'kind', string> = {
  kind: 'Ancile-Kind',
  run: 'Ancile-Run',
  step: 'Ancile-Step',
  tool: 'Ancile-Tool',
  engine: 'Ancile-Engine',
  model: 'Ancile-Model',
  thread: 'Ancile-Thread',
  message: 'Ancile-Message',
  answer: 'Ancile-Answer',
  undo: 'Ancile-Undo',
  of: 'Ancile-Of',
};

/** One lock per key in this process: `run` waits for the ones before it. */
export class Lanes {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return next;
  }
}

const LANES = new Lanes();

/** A stable id for a folder: the hash of its real path (without case on Windows). */
export function folderIdOf(realPath: string, platform: NodeJS.Platform = process.platform): string {
  const norm = realPath.split('\\').join('/').replace(/\/+$/, '');
  return createHash('sha256')
    .update(platform === 'win32' ? norm.toLowerCase() : norm)
    .digest('hex')
    .slice(0, 16);
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what a trailer value loses
const clean = (v: string) => v.replace(/[\r\n\0\x01\x1f]+/g, ' ').trim();

function messageOf(m: CheckpointMeta): string {
  const subject = clean(m.subject ?? m.kind);
  const lines = [subject, ''];
  lines.push(`${TRAILER_KEYS.kind}: ${m.kind}`);
  for (const k of Object.keys(TRAILER_KEYS) as (keyof typeof TRAILER_KEYS)[]) {
    if (k === 'kind') continue;
    const v = (m as unknown as Record<string, string | undefined>)[k];
    if (v) lines.push(`${TRAILER_KEYS[k]}: ${clean(v)}`);
  }
  return `${lines.join('\n')}\n`;
}

function parseTrailers(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of body.split('\n')) {
    const i = line.indexOf(': ');
    if (i > 0 && line.startsWith('Ancile-')) out[line.slice(0, i)] = line.slice(i + 2).trim();
  }
  return out;
}

export interface StoreSize {
  loose_bytes: number;
  pack_bytes: number;
  total_bytes: number;
  checkpoints: number;
}

export class ShadowStore {
  readonly git: ShadowGit;
  private head: string | null = null;
  private headTree: string | null = null;
  /** The tree the index holds, when it was written without a commit (a preview). */
  private indexTree: string | null = null;
  private log: CommitInfo[] | null = null;
  private readonly trees = new Map<string, Map<string, TreeEntry>>();
  private readonly treeOfCommit = new Map<string, string>();
  private lastWalkAt = 0;
  private readonly rejected = new Set<string>();

  private constructor(
    readonly id: string,
    readonly folder: string,
    readonly gitDir: string,
    git: ShadowGit,
  ) {
    this.git = git;
  }

  /** Open (and on first use, make) the store for `folder` under `undoRoot` (<data>/undo). */
  static async open(
    undoRoot: string,
    folder: string,
    extraExclude: readonly string[] = [],
  ): Promise<ShadowStore> {
    const real = await realpath(folder);
    const id = folderIdOf(real);
    const gitDir = join(undoRoot, id);
    await mkdir(undoRoot, { recursive: true });
    const empty = emptyConfigPath(undoRoot);
    await writeFile(empty, '', { flag: 'a' });
    const git = new ShadowGit(gitDir, real, empty);
    const store = new ShadowStore(id, real, gitDir, git);
    await store.init(extraExclude);
    return store;
  }

  private excludeFile() {
    return join(this.gitDir, 'info', 'exclude');
  }

  private async init(extra: readonly string[]): Promise<void> {
    const made = await stat(join(this.gitDir, 'HEAD')).then(
      () => true,
      () => false,
    );
    if (!made) {
      await mkdir(this.gitDir, { recursive: true });
      await this.git.text(['init', '-q', '--initial-branch=main']);
      await this.git.text(['config', 'core.ignorecase', String(await caseBlind(this.folder))]);
      await this.git.text(['config', 'core.untrackedCache', 'true']);
      await writeFile(join(this.gitDir, 'ancile-store.json'), JSON.stringify({ v: 1, folder: this.folder }));
    }
    await mkdir(join(this.gitDir, 'info'), { recursive: true });
    await writeFile(this.excludeFile(), EXCLUDE_FILE_TEXT + extra.map((e) => `${e}\n`).join(''));
    await writeFile(join(this.gitDir, 'info', 'attributes'), ATTRIBUTES_TEXT);
  }

  /** Run `fn` while holding this folder's lock: no other checkpoint or restore runs meanwhile. */
  locked<T>(fn: () => Promise<T>): Promise<T> {
    return LANES.run(this.gitDir, fn);
  }

  checkpoint(meta: CheckpointMeta): Promise<Checkpoint> {
    return this.locked(() => this.checkpointNow(meta));
  }

  /** The commit HEAD points at, or null when the store has none yet. Call inside the lock or when idle. */
  async headCommit(): Promise<string | null> {
    if (this.head !== null) return this.head;
    const r = await this.git.run(['rev-parse', '--verify', '-q', 'HEAD']);
    this.head = r.code === 0 ? r.out.toString('utf8').trim() : null;
    return this.head;
  }

  private async currentHeadTree(): Promise<string | null> {
    const h = await this.headCommit();
    if (!h) return null;
    this.headTree ??= await this.treeOf(h);
    return this.headTree;
  }

  /** The tree a commit holds. */
  async treeOf(commit: string): Promise<string> {
    const known = this.treeOfCommit.get(commit);
    if (known) return known;
    const t = (await this.git.text(['rev-parse', '--verify', `${commit}^{tree}`])).trim();
    this.treeOfCommit.set(commit, t);
    return t;
  }

  /**
   * What differs from the index: tracked files changed or gone, new files, and new files the project's own
   * `.gitignore` hides (the ignore rules never decide what is stored). One `git status` does it: it reads the
   * tracked files in parallel, which `ls-files` does not, so a checkpoint of a large folder is much quicker. A
   * folder wholly hidden by the project's ignore rules comes back as one entry and is walked here.
   */
  private async dirty(): Promise<{ list: string[]; allTracked: boolean }> {
    const r = await this.git.text(
      ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignored=matching'],
      { maxBytes: 128 * 1024 * 1024 },
    );
    const out: string[] = [];
    let allTracked = true;
    for (const tok of r.split('\0')) {
      if (tok.length < 4) continue;
      const x = tok[0];
      const y = tok[1];
      const p = tok.slice(3);
      if (x === '!') {
        allTracked = false;
        if (p.endsWith('/')) out.push(...(await this.walkIgnored(p.slice(0, -1))));
        else out.push(p);
      } else if (x === '?') {
        allTracked = false;
        out.push(p);
      } else if (y !== ' ') out.push(p);
    }
    return { list: out, allTracked };
  }

  /** The files under a folder the project's ignore rules hide (ours are skipped: dependencies, builds, `.git`). */
  private async walkIgnored(rel: string, cap = 20_000): Promise<string[]> {
    const out: string[] = [];
    const stack = [rel];
    while (stack.length && out.length < cap) {
      const dir = stack.pop() as string;
      if (isExcludedPath(`${dir}/x`)) continue;
      const entries = await readdir(join(this.folder, ...dir.split('/')), { withFileTypes: true }).catch(
        () => [],
      );
      for (const e of entries) {
        const p = `${dir}/${e.name}`;
        if (e.isDirectory()) stack.push(p);
        else if (e.isFile()) out.push(p);
      }
    }
    return out;
  }

  /** Every path git lists as changed or new that we may store, split into what to write and what to leave out. */
  private async changes(): Promise<{ paths: string[]; notStored: NotStored; fastOk: boolean }> {
    const walkStart = Date.now();
    const notStored: NotStored = { rejected: [], protected: [], large: [], links: [], nested: [] };
    const paths: string[] = [];
    const seen = new Set<string>();
    const linkFree = new Map<string, boolean>();
    const found = await this.dirty();
    for (const p of found.list) {
      if (!p || seen.has(p)) continue;
      seen.add(p);
      if (p.endsWith('/')) {
        notStored.nested.push(p);
        continue;
      }
      if (isExcludedPath(p) || this.rejected.has(p)) continue;
      if (isProtectedPath(p)) {
        notStored.protected.push(p);
        continue;
      }
      if (/[\n\r]/.test(p)) continue;
      const abs = join(this.folder, ...p.split('/'));
      const st = await lstat(abs).catch(() => null);
      if (!st) {
        paths.push(p); // gone: update-index --remove drops it
        continue;
      }
      if (st.isSymbolicLink()) {
        notStored.links.push(p);
        continue;
      }
      if (st.isDirectory()) {
        paths.push(p); // a file replaced by a folder: the file goes
        continue;
      }
      if (!st.isFile()) continue;
      if (!(await this.linkFreeAbove(p, linkFree))) {
        notStored.links.push(p);
        continue;
      }
      if (st.size > MAX_FILE_BYTES) {
        notStored.large.push({ path: p, bytes: st.size });
        continue;
      }
      paths.push(p);
    }
    this.lastWalkAt = walkStart;
    // Only tracked files changed and none was left out: `git commit -a` stages exactly these, in one call.
    return { paths, notStored, fastOk: found.allTracked && paths.length === seen.size };
  }

  /** Is every folder on the way to `rel` a real folder, not a link or a junction? (Git does not follow links; a junction it can.) */
  private async linkFreeAbove(rel: string, cache: Map<string, boolean>): Promise<boolean> {
    const segs = rel.split('/');
    let cur = '';
    for (let i = 0; i < segs.length - 1; i++) {
      cur = cur ? `${cur}/${segs[i]}` : (segs[i] as string);
      let ok = cache.get(cur);
      if (ok === undefined) {
        const st = await lstat(join(this.folder, ...cur.split('/'))).catch(() => null);
        ok = !!st && !st.isSymbolicLink();
        cache.set(cur, ok);
      }
      if (!ok) return false;
    }
    return true;
  }

  /** Write the folder as it is into the index and return its tree, without making a commit. Call inside the lock. */
  async snapshotTreeNow(
    pre?: Awaited<ReturnType<ShadowStore['changes']>>,
  ): Promise<{ tree: string; notStored: NotStored; indexChanged: boolean }> {
    const { paths, notStored } = pre ?? (await this.changes());
    const headTree = await this.currentHeadTree();
    const have = this.indexTree ?? headTree;
    if (!paths.length && have) return { tree: have, notStored, indexChanged: false };
    if (paths.length) await this.stage(paths, notStored);
    const tree = (await this.git.text(['write-tree'])).trim();
    this.indexTree = tree;
    return { tree, notStored, indexChanged: tree !== headTree };
  }

  /**
   * Put these paths in the index. If git refuses any (a name it will not store), find which, leave them out for
   * good and say so: one odd name must not stop every later checkpoint of the folder.
   */
  private async stage(paths: string[], notStored: NotStored): Promise<void> {
    const run = (list: string[]) =>
      this.git.run(['update-index', '--add', '--remove', '-z', '--stdin'], {
        input: Buffer.from(`${list.join('\0')}\0`, 'utf8'),
      });
    if ((await run(paths)).code === 0) return;
    for (const p of paths)
      if ((await run([p])).code !== 0) {
        this.rejected.add(p);
        notStored.rejected.push(p);
      }
  }

  /** The tree of the folder as it is now, with no commit (a plan reads it; nothing is added to history). */
  currentTree(): Promise<{ tree: string; notStored: NotStored }> {
    return this.locked(async () => {
      const s = await this.snapshotTreeNow();
      return { tree: s.tree, notStored: s.notStored };
    });
  }

  /** Make a checkpoint. Call inside the lock. Returns HEAD with `changed: false` when the tree is as it was. */
  async checkpointNow(meta: CheckpointMeta): Promise<Checkpoint> {
    const at = Date.now();
    const pre = await this.changes();
    const head = await this.headCommit();
    // Nothing differs from the last checkpoint and nothing is waiting in the index: no commit, no more calls.
    if (head && this.indexTree === null && !pre.paths.length)
      return { commit: head, changed: false, at, notStored: pre.notStored };
    const fast = !!head && this.indexTree === null && pre.fastOk;
    let tree: string | null = null;
    if (!fast) {
      const snap = await this.snapshotTreeNow(pre);
      tree = snap.tree;
      if (head && tree === (await this.currentHeadTree()))
        return { commit: head, changed: false, at, notStored: snap.notStored };
    }
    // Not quiet: the full commit name is in the first line, so no second call is needed to learn it.
    const args = ['-c', 'core.abbrev=40', 'commit', '--no-verify', '--cleanup=verbatim', '-F', '-'];
    if (fast) args.push('-a');
    if (!head) args.push('--allow-empty');
    const r = await this.git.run(args, { input: messageOf(meta) });
    if (r.code !== 0) {
      const said = `${r.err}${r.out.toString('utf8')}`;
      if (/nothing (added )?to commit/i.test(said) && head)
        return { commit: head, changed: false, at, notStored: pre.notStored };
      throw new Error(`commit failed: ${said.trim().slice(-300)}`);
    }
    const named = /^\[[^\]]*?\b([0-9a-f]{40})\]/m.exec(r.out.toString('utf8'))?.[1];
    const commit = named ?? (await this.git.text(['rev-parse', 'HEAD'])).trim();
    this.head = commit;
    // After a quick commit the tree is not known yet: it is read when something asks.
    this.headTree = tree;
    this.indexTree = null;
    if (tree) this.treeOfCommit.set(commit, tree);
    if (this.log)
      this.log.unshift({
        commit,
        parent: head,
        at,
        trailers: parseTrailers(messageOf(meta)),
        subject: clean(meta.subject ?? meta.kind),
      });
    return { commit, changed: true, at, notStored: pre.notStored };
  }

  /** Every checkpoint, newest first. Cached; our own commits are added as they are made. */
  async commits(): Promise<CommitInfo[]> {
    if (this.log) return this.log;
    const head = await this.headCommit();
    if (!head) {
      this.log = [];
      return this.log;
    }
    const raw = await this.git.text(['log', '--format=%x01%H%x1f%P%x1f%ct%x1f%B', head], {
      maxBytes: 128 * 1024 * 1024,
    });
    const out: CommitInfo[] = [];
    for (const rec of raw.split('\x01')) {
      if (!rec.trim()) continue;
      const [commit = '', parents = '', ct = '0', ...rest] = rec.split('\x1f');
      const body = rest.join('\x1f');
      out.push({
        commit,
        parent: parents.split(' ')[0] || null,
        at: Number(ct) * 1000,
        trailers: parseTrailers(body),
        subject: body.split('\n')[0]?.trim() ?? '',
      });
    }
    this.log = out;
    return out;
  }

  /** The files of a tree: path to mode and blob. Cached for the last few trees. */
  async lsTree(tree: string): Promise<Map<string, TreeEntry>> {
    const hit = this.trees.get(tree);
    if (hit) {
      this.trees.delete(tree);
      this.trees.set(tree, hit);
      return hit;
    }
    const m = new Map<string, TreeEntry>();
    if (tree !== EMPTY_TREE) {
      const raw = await this.git.text(['ls-tree', '-r', '-z', '--full-tree', tree], {
        maxBytes: 256 * 1024 * 1024,
      });
      for (const rec of raw.split('\0')) {
        if (!rec) continue;
        const tab = rec.indexOf('\t');
        const [mode = '', , sha = ''] = rec.slice(0, tab).split(' ');
        m.set(rec.slice(tab + 1), { mode, sha });
      }
    }
    this.trees.set(tree, m);
    if (this.trees.size > 4) this.trees.delete(this.trees.keys().next().value as string);
    return m;
  }

  /** What differs between two trees (or commits' trees). */
  async diffTrees(a: string, b: string): Promise<RawChange[]> {
    if (a === b) return [];
    const raw = await this.git.text(['diff-tree', '-r', '-z', '--no-renames', '--raw', a, b], {
      maxBytes: 256 * 1024 * 1024,
    });
    return parseRaw(raw).changes;
  }

  /**
   * The changes of every commit in `from..to` (oldest first), as each commit made them. `from` null means from
   * the start. Used to see which commits touched which files, however runs were interleaved.
   */
  async rangeChanges(from: string | null, to: string): Promise<{ commit: string; changes: RawChange[] }[]> {
    const range = from ? `${from}..${to}` : to;
    const raw = await this.git.text(
      [
        'log',
        '--reverse',
        '--no-renames',
        '--first-parent',
        '--no-abbrev',
        '-r',
        '-z',
        '--raw',
        '--format=%x01%H',
        range,
      ],
      { maxBytes: 512 * 1024 * 1024 },
    );
    const out: { commit: string; changes: RawChange[] }[] = [];
    let cur: { commit: string; changes: RawChange[] } | null = null;
    // Records are `\x01<sha>` then, with -z, a NUL, then `:old new oldsha newsha S\0path\0` for each file.
    const toks = raw.split('\0');
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i] as string;
      const mark = t.lastIndexOf('\x01');
      if (mark >= 0) {
        cur = { commit: t.slice(mark + 1).trim(), changes: [] };
        out.push(cur);
        continue;
      }
      const h = t.replace(/^\n+/, '');
      if (h.startsWith(':') && cur) {
        const p = toks[++i] as string;
        const c = rawEntry(h, p);
        if (c) cur.changes.push(c);
      }
    }
    return out;
  }

  /** The bytes of blobs, in chunks so a large restore never holds more than about 64 MB at once. */
  async blobs(shas: string[], each: (sha: string, data: Buffer) => Promise<void>): Promise<void> {
    const todo = [...new Set(shas)];
    for (let i = 0; i < todo.length; i += 400) {
      const chunk = todo.slice(i, i + 400);
      const r = await this.git.run(['cat-file', '--batch'], {
        input: `${chunk.join('\n')}\n`,
        maxBytes: 64 * 1024 * 1024 * 4,
        timeoutMs: 120_000,
      });
      let pos = 0;
      const buf = r.out;
      for (let k = 0; k < chunk.length; k++) {
        const nl = buf.indexOf(10, pos);
        if (nl < 0) throw new Error('git cat-file ended early');
        const [sha = '', type = '', size = '0'] = buf.subarray(pos, nl).toString('utf8').split(' ');
        if (type === 'missing') throw new Error(`blob ${sha} is not in the store`);
        const n = Number(size);
        const data = buf.subarray(nl + 1, nl + 1 + n);
        if (data.length < n) throw new Error('git cat-file ended early');
        await each(sha, Buffer.from(data));
        pos = nl + 1 + n + 1;
      }
    }
  }

  /** The text of a blob, or null when it is binary or over `limit` bytes. */
  async blobText(sha: string, limit = 512 * 1024): Promise<string | null> {
    let out: string | null = null;
    await this.blobs([sha], async (_s, b) => {
      out = b.length > limit || b.includes(0) ? null : b.toString('utf8');
    });
    return out;
  }

  /** How much disk the store uses. */
  async size(): Promise<StoreSize> {
    const r = await this.git.text(['count-objects', '-v']);
    const n = (k: string) => Number(new RegExp(`^${k}: (\\d+)`, 'm').exec(r)?.[1] ?? 0) * 1024;
    const loose = n('size');
    const pack = n('size-pack');
    const garbage = n('size-garbage');
    return {
      loose_bytes: loose,
      pack_bytes: pack,
      total_bytes: loose + pack + garbage,
      checkpoints: (await this.commits()).length,
    };
  }

  /** Pack loose objects (run when idle). Never removes a checkpoint. */
  gc(): Promise<void> {
    return this.locked(async () => {
      await this.git.text(['repack', '-a', '-d', '-q', '--no-write-bitmap-index'], { timeoutMs: 600_000 });
      await this.git.text(['prune-packed', '-q']);
    });
  }

  /**
   * Forget checkpoints older than `before` (ms) unless `keep` names them: the oldest kept checkpoint becomes
   * the start of history (git's shallow file), and `gc` removes what nothing reaches. Returns how many went.
   */
  tidy(before: number, keep: ReadonlySet<string> = new Set()): Promise<number> {
    return this.locked(async () => {
      const all = await this.commits();
      const idx = all.findIndex((c) => c.at < before && !keep.has(c.commit));
      if (idx <= 0) return 0;
      // Everything from idx back (older) is dropped, unless a kept commit lies further back: keep from the oldest kept.
      let cut = idx;
      for (let i = all.length - 1; i >= idx; i--)
        if (keep.has((all[i] as CommitInfo).commit)) {
          cut = i + 1;
          break;
        }
      if (cut >= all.length) return 0;
      const boundary = (all[cut - 1] as CommitInfo).commit;
      await writeFile(join(this.gitDir, 'shallow'), `${boundary}\n`);
      await this.git.text(['reflog', 'expire', '--expire=now', '--all']);
      await this.git.text(['gc', '--prune=now', '-q'], { timeoutMs: 600_000 });
      const gone = all.length - cut;
      this.log = null;
      this.trees.clear();
      this.treeOfCommit.clear();
      return gone;
    });
  }

  /** When the last listing of the folder began (ms), so a caller can tell which files changed since. */
  get lastScanAt(): number {
    return this.lastWalkAt;
  }
}

function rawEntry(header: string, path: string): RawChange | null {
  // ":100644 100644 <old> <new> M"
  const m = /^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])/.exec(header);
  if (!m) return null;
  const [, om = '', nm = '', os = '', ns = ''] = m;
  return {
    path,
    from: os === NUL_SHA ? null : { mode: om, sha: os },
    to: ns === NUL_SHA ? null : { mode: nm, sha: ns },
  };
}

/** Parse `diff-tree -r -z --raw` output. */
export function parseRaw(raw: string): { changes: RawChange[] } {
  const toks = raw.split('\0');
  const changes: RawChange[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = (toks[i] as string).replace(/^\n+/, '');
    if (!t.startsWith(':')) continue;
    const c = rawEntry(t, toks[++i] as string);
    if (c) changes.push(c);
  }
  return { changes };
}

/** Is this folder on a volume that ignores case? Read-only probe: a name that exists, spelt the other way. */
async function caseBlind(folder: string): Promise<boolean> {
  try {
    const names = await readdir(folder);
    for (const n of names) {
      const swapped = n === n.toLowerCase() ? n.toUpperCase() : n.toLowerCase();
      if (swapped === n) continue;
      const a = await lstat(join(folder, n));
      const b = await lstat(join(folder, swapped)).catch(() => null);
      return !!b && a.ino === b.ino && a.dev === b.dev && (a.ino !== 0 || process.platform === 'win32');
    }
  } catch {
    // fall through to the platform's usual rule
  }
  return process.platform === 'win32' || process.platform === 'darwin';
}

/** A file's bytes, for tests and plans that compare content by hash. */
export const readBytes = (p: string) => readFile(p);
