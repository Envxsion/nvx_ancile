/**
 * ------------------------------------------------------------------
 *  Title    |  Files that came from outside
 *  Ref      |  DESIGN.md §5.11, §5.15 · FB-review-16nov T9, P5, D4 ·
 *           |  GH1g item 1 (B12)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A clone, an install and a download leave files on disk
 *           |  that other people wrote. A later run, or a later thread,
 *           |  that reads one has taken in outside text, even though the
 *           |  file sits in the project folder. Taint belongs to the run
 *           |  and the thread; this small table lets it follow the file.
 *  How      |  The gate calls note() for every call it lets through
 *           |  (taint.ts noteCall). A fetching command (auto/fetches.ts)
 *           |  adds the paths it creates, with where they came from. A
 *           |  file tool or a shell command that opens one of them (the
 *           |  file itself, or anything under a folder a clone made) is
 *           |  an input like a page read. A recursive reader at a folder
 *           |  that holds one counts too. Files the person made are not
 *           |  in the table, so DESIGN §5.11 stays true for them.
 *  Note     |  Never an allow, and kept small: 2,000 paths, oldest out
 *           |  first. Kept in core.outside_files (migration 0083) when a
 *           |  store is given, so a restart does not forget. Holds a
 *           |  path, a flag and a short origin; never file text.
 * ------------------------------------------------------------------
 */

import { posix } from 'node:path';
import type { Sql } from 'postgres';
import { fetchesOf, resolveWord } from './auto/fetches';
import { type Cmd, shellFacts } from './auto/shell';
import type { SourceCall } from './auto/sources';
import { posixOf, within } from './project';

export interface OutsideEntry {
  path: string;
  /** A folder: everything under it came from outside. */
  tree: boolean;
  origin: string;
  at: string;
}

export interface OutsideStore {
  putFiles(rows: OutsideEntry[]): Promise<void>;
  listFiles(limit: number): Promise<OutsideEntry[]>;
}

const MAX_HELD = 2_000;
const DRIVE = /^\/[a-zA-Z]:(\/|$)/;
const keyOf = (p: string) => (DRIVE.test(p) ? p.toLowerCase() : p);

/** Commands that read everything under the folders they are given, or under the folder they run in. */
const ALWAYS_TREE = /^(rg|ag|ack|fd|find|tree|du|gci|get-childitem|select-string)$/;
function recursive(c: Cmd): boolean {
  const a = c.args.map((w) => w.value);
  if (c.names.some((n) => ALWAYS_TREE.test(n))) return true;
  if (c.names.some((n) => /^(grep|egrep|fgrep|ls)$/.test(n)))
    return a.some((x) => /^-[A-Za-z]*[rR]/.test(x) || x === '--recursive');
  if (c.names.some((n) => /^(dir|findstr)$/.test(n))) return a.some((x) => /^\/s$/i.test(x));
  return false;
}
const PATTERN_FIRST = /^(rg|ag|ack|grep|egrep|fgrep|fd|findstr|select-string)$/;
/** A delete is not a read. */
const DELETERS = /^(rm|rmdir|rd|del|erase|remove-item|ri|unlink)$/;

/** A call that only changes a file does not read it. */
const WRITES = /^fs\.(write|delete|edit|move|copy|mkdir|append)$/;

/** The folder a shell call starts in: the root, or the tool's own `cwd` argument inside it. */
function shellBase(call: SourceCall, root: string): string {
  const a = call.args as { cwd?: unknown } | undefined;
  const base = posixOf(root);
  return typeof a?.cwd === 'string' && a.cwd ? (resolveWord(base, a.cwd) ?? base) : base;
}

function shellOf(call: SourceCall): string | null {
  if (call.action !== 'shell.exec' && !call.resource.startsWith('shell:')) return null;
  const a = call.args as { command?: unknown } | string | undefined;
  const fromArgs = typeof a === 'string' ? a : typeof a?.command === 'string' ? a.command : '';
  return call.resource.startsWith('shell:') ? call.resource.slice(6) : fromArgs;
}

export class OutsideFiles {
  private readonly rows = new Map<string, OutsideEntry>();
  private loaded: Promise<void> | null = null;

  constructor(
    private readonly store?: OutsideStore,
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.rows.size;
  }

  /** Read the kept table once. A store that cannot be read leaves the table as it is (nothing is ever allowed by it). */
  private load(): Promise<void> {
    this.loaded ??= (async () => {
      if (!this.store) return;
      for (const e of await this.store.listFiles(MAX_HELD).catch(() => [])) this.hold(e);
    })();
    return this.loaded;
  }

  private hold(e: OutsideEntry) {
    const k = keyOf(e.path);
    this.rows.delete(k);
    this.rows.set(k, e);
    while (this.rows.size > MAX_HELD) this.rows.delete(this.rows.keys().next().value as string);
  }

  /** Record the files a fetching command creates. */
  async add(writes: readonly { path: string; tree: boolean }[], origin: string): Promise<void> {
    if (!writes.length) return;
    await this.load();
    const at = new Date(this.now()).toISOString();
    const made = writes.map((w) => ({ path: w.path, tree: w.tree, origin, at }));
    for (const e of made) this.hold(e);
    await this.store?.putFiles(made).catch(() => undefined);
  }

  /** The entry that covers `path`: the file itself, or a folder above it. */
  private covering(path: string): OutsideEntry | null {
    let p = path;
    for (let i = 0; i < 64; i++) {
      const e = this.rows.get(keyOf(p));
      if (e && (i === 0 || e.tree)) return e;
      const up = p.slice(0, p.lastIndexOf('/'));
      if (!up || up === p) break;
      p = up;
    }
    return null;
  }

  /** Something kept under `dir` (a recursive reader at `dir` would open it). */
  private under(dir: string): OutsideEntry | null {
    for (const e of this.rows.values()) if (within(posixOf(e.path), posixOf(dir))) return e;
    return null;
  }

  /**
   * The entry a call opens, or null: a file tool's path, or a path a shell command names, or the folder a
   * recursive reader runs in. `root` is where the shell starts.
   */
  async opened(call: SourceCall, root: string): Promise<OutsideEntry | null> {
    await this.load();
    if (!this.rows.size) return null;
    if (call.action.startsWith('fs.') && !WRITES.test(call.action)) {
      if (!call.resource.startsWith('fs:')) return null;
      const p = posix.normalize(posixOf(call.resource.slice(3)));
      return this.covering(p);
    }
    const text = shellOf(call);
    if (text === null) return null;
    const base = shellBase(call, root);
    let facts: ReturnType<typeof shellFacts>;
    try {
      facts = shellFacts(text.normalize('NFKC'));
    } catch {
      return null;
    }
    for (const c of facts.commands) {
      if (c.names.some((n) => DELETERS.test(n))) continue;
      const words = c.args.map((w) => w.value).filter((w) => w && !w.startsWith('-'));
      const paths = words.map((w) => resolveWord(base, w)).filter((p): p is string => p !== null);
      for (const p of paths) {
        const hit = this.covering(p);
        if (hit) return hit;
      }
      if (recursive(c)) {
        // The first word of a search is its pattern; with no folder after it the reader runs where the shell is.
        const dirs = PATTERN_FIRST.test(c.name) ? paths.slice(1) : paths;
        for (const p of dirs.length ? dirs : [base]) {
          const h = this.under(p);
          if (h) return h;
        }
      }
    }
    return null;
  }

  /** Record the paths a call creates (a clone, an install, a download), and return what it fetched. */
  async noteWrites(call: SourceCall, root: string): Promise<{ origin: string } | null> {
    const text = shellOf(call);
    if (text === null) return null;
    const fetched = fetchesOf(text, shellBase(call, root));
    for (const f of fetched) await this.add(f.writes, f.origin);
    return fetched[0] ? { origin: fetched[0].origin } : null;
  }
}

/* ---- stores ------------------------------------------------------------------- */

export class MemoryOutsideStore implements OutsideStore {
  readonly rows = new Map<string, OutsideEntry>();
  async putFiles(rows: OutsideEntry[]) {
    for (const r of rows) this.rows.set(r.path, r);
  }
  async listFiles(limit: number) {
    return [...this.rows.values()].slice(-limit);
  }
}

interface FileRow {
  path: string;
  tree: boolean;
  origin: string;
  noted_at: Date;
}

export class PgOutsideStore implements OutsideStore {
  constructor(private readonly sql: Sql) {}

  async putFiles(rows: OutsideEntry[]): Promise<void> {
    for (const r of rows)
      await this.sql`
        insert into core.outside_files (path, tree, origin, noted_at)
        values (${r.path}, ${r.tree}, ${r.origin.slice(0, 80)}, ${new Date(r.at)})
        on conflict (path) do update set tree = excluded.tree or core.outside_files.tree,
          origin = excluded.origin, noted_at = excluded.noted_at`;
    await this.sql`
      delete from core.outside_files where path in (
        select path from core.outside_files order by noted_at desc offset ${MAX_HELD})`;
  }

  async listFiles(limit: number): Promise<OutsideEntry[]> {
    const rows = await this.sql<FileRow[]>`
      select path, tree, origin, noted_at from core.outside_files order by noted_at desc limit ${limit}`;
    return rows
      .reverse()
      .map((r) => ({ path: r.path, tree: r.tree, origin: r.origin, at: r.noted_at.toISOString() }));
  }
}
