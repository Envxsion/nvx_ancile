/**
 * ------------------------------------------------------------------
 *  Title    |  Claude Code bindings
 *  Ref      |  docs/claude-code.md · migrations/0013_claude_code.sql,
 *           |  0014_claude_code_mapper.sql, 0020_claude_code_fork_lookup.sql,
 *           |  0023_claude_code_reliability.sql
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Which notebook a folder's sessions go to, which thread
 *           |  each session was brought into (and by which version of
 *           |  the mapping), which transcript entries a thread already
 *           |  holds, and the raw text of entries this version of NVX
 *           |  Ancile cannot show yet (kept so a later version can).
 *  How      |  ClaudeCodeStore is the interface; PgClaudeCodeStore is
 *           |  real, MemoryClaudeCodeStore backs tests (over the memory
 *           |  thread repo). Folders are compared with cwdKey: on
 *           |  Windows case and slash direction do not matter.
 *  Note     |  cwdKey is also what is stored in cwd_key, so it is not
 *           |  changed for macOS (existing rows would no longer be
 *           |  found). cwdWithin, which is only ever compared, also
 *           |  ignores case and Unicode form on macOS
 *           |  (files/pathrules.ts), so an excluded folder cannot be
 *           |  reached by changing its capitals. cwdInside is for
 *           |  letting a path in: it ignores case only for a volume
 *           |  known to.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import { type CaseMode, comparisonKey, defaultCaseMode, foldsCase } from '../files/pathrules';
import type { MemoryThreadRepo } from '../threads/repo';
import type { CcProvenance, MirrorState, UnknownRaw } from './map';

/** A folder as the OS compares it. */
export function cwdKey(cwd: string, platform: NodeJS.Platform = process.platform): string {
  let k = cwd.trim();
  if (platform === 'win32' || /^[a-zA-Z]:[\\/]/.test(k)) {
    k = k.replace(/\//g, '\\').replace(/\\+$/, '');
    if (/^[a-zA-Z]:$/.test(k)) k += '\\';
    return k.toLowerCase();
  }
  return k.length > 1 ? k.replace(/\/+$/, '') : k;
}

function within(cwd: string, root: string, platform: NodeJS.Platform, fold: boolean): boolean {
  const a = comparisonKey(cwdKey(cwd, platform), platform, fold);
  const b = comparisonKey(cwdKey(root, platform), platform, fold);
  if (!b) return false;
  if (a === b) return true;
  const sep = b.includes('\\') || platform === 'win32' ? '\\' : '/';
  return a.startsWith(b.endsWith(sep) ? b : `${b}${sep}`);
}

/**
 * Is `cwd` the folder `root` or inside it (whole path segments only)? For keeping folders out
 * (excluded folders): it ignores case wherever the platform does, without asking the disk.
 */
export function cwdWithin(cwd: string, root: string, platform: NodeJS.Platform = process.platform): boolean {
  return within(cwd, root, platform, foldsCase(defaultCaseMode(platform), 'protect'));
}

/**
 * Is `cwd` the folder `root` or inside it, for deciding what may be reached (a read that needs no
 * asking)? `mode` is what is known about `root`'s volume; unknown means an exact match, so a
 * different capital is outside until the volume is known to ignore case.
 */
export function cwdInside(cwd: string, root: string, platform: NodeJS.Platform, mode: CaseMode): boolean {
  return within(cwd, root, platform, foldsCase(mode, 'allow'));
}

/** A folder as a deleted notebook had it bound (kept so Restore can bind it again). */
export interface DismissedFolder {
  cwd: string;
  cwd_key: string;
  created_notebook: boolean;
}

export interface ProjectBinding {
  cwd: string;
  cwd_key: string;
  notebook_id: string;
  /** The notebook was made for this folder (not adopted or chosen). */
  created_notebook: boolean;
}

export interface SessionBinding {
  session_id: string;
  thread_id: string;
  /** The title Ancile last gave the thread. */
  title: string | null;
  cwd: string | null;
  /** Transcript modified time (ms) at the last sync. */
  last_modified: number;
  synced_at: string;
  /** map.ts MAPPER_VERSION the thread was built with. */
  mapper_version: number;
}

export interface ClaudeCodeStore {
  projects(workspaceId: string): Promise<ProjectBinding[]>;
  putProject(
    workspaceId: string,
    cwd: string,
    notebookId: string,
    created?: boolean,
  ): Promise<ProjectBinding>;
  removeProject(workspaceId: string, cwd: string): Promise<boolean>;
  /**
   * A notebook was deleted: every folder bound to it is marked dismissed (and unbound), so a sync
   * neither makes the notebook again nor brings the folder's sessions back. Returns the folders as
   * they were bound, which is what Restore needs to bind them again.
   */
  dismissNotebook(workspaceId: string, notebookId: string): Promise<DismissedFolder[]>;
  /**
   * The notebook came back from Recently deleted: bind these folders to it again and clear their
   * dismissal, except a folder another notebook has taken since (that one stays with the other).
   */
  restoreFolders(
    workspaceId: string,
    notebookId: string,
    folders: DismissedFolder[],
  ): Promise<{ restored: number; taken: number }>;
  /** The folders (as cwdKey) a sync leaves alone until they are added again. */
  dismissed(workspaceId: string): Promise<Set<string>>;
  /** The person added the folder again: sync may bring it in. False when it was not dismissed. */
  undismiss(workspaceId: string, cwd: string): Promise<boolean>;
  /** Sessions whose thread still exists (archived threads included). */
  sessions(workspaceId: string): Promise<SessionBinding[]>;
  putSession(workspaceId: string, s: SessionBinding): Promise<void>;
  removeSession(workspaceId: string, sessionId: string): Promise<boolean>;
  /** What a thread already mirrors. */
  mirror(threadId: string): Promise<MirrorState>;
  /**
   * The thread (not deleted) that already holds the most of these Claude
   * Code entry uuids, if any: a session forked in a terminal (/branch)
   * shares its entries with the session it came from.
   */
  threadHolding(workspaceId: string, uuids: string[]): Promise<string | null>;
  /**
   * Keep the raw text of entries this version cannot show (once per
   * session and entry; a later read of the same entry changes nothing).
   * Returns how many were new.
   */
  keepUnknown(
    workspaceId: string,
    a: { sessionId: string; threadId: string; cliVersion: string | null; items: UnknownRaw[] },
  ): Promise<number>;
  /** The kept entries of a thread (newest version of NVX Ancile can read them again). */
  unknownFor(threadId: string): Promise<(UnknownRaw & { session_id: string; truncated: boolean })[]>;
}

/** How many of a session's first entries are looked up to tell a fork. */
export const FORK_PROBE = 50;

/** One kept line is at most this many characters (a longer one is cut, and says so). */
export const UNKNOWN_RAW_CAP = 1_000_000;

const capRaw = (raw: string) =>
  raw.length > UNKNOWN_RAW_CAP
    ? { raw: raw.slice(0, UNKNOWN_RAW_CAP), truncated: true }
    : { raw, truncated: false };

interface MirrorRow {
  id: string;
  parent_id: string | null;
  role: string;
  cc: (CcProvenance & Record<string, unknown>) | null;
}

function buildMirror(rows: MirrorRow[]): MirrorState {
  const byUuid = new Map<string, string>();
  const messages: MirrorState['messages'] = new Map();
  const parents = new Set(rows.map((r) => r.parent_id).filter((p): p is string => !!p));
  for (const r of rows) {
    if (!r.cc || !Array.isArray(r.cc.uuids)) continue;
    for (const u of r.cc.uuids) if (typeof u === 'string') byUuid.set(u, r.id);
    messages.set(r.id, {
      role: r.role,
      lastUuid: String(r.cc.uuid ?? r.cc.uuids.at(-1) ?? ''),
      hasChildren: parents.has(r.id),
      lastApiId: typeof r.cc.last_api_id === 'string' ? r.cc.last_api_id : null,
      kind: typeof r.cc.kind === 'string' ? r.cc.kind : null,
    });
  }
  return { byUuid, messages };
}

export class PgClaudeCodeStore implements ClaudeCodeStore {
  constructor(
    private readonly sql: Sql,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  async projects(workspaceId: string) {
    return this.sql<ProjectBinding[]>`
      select p.cwd, p.cwd_key, p.notebook_id, p.created_notebook from core.claude_code_projects p
      join core.notebooks n on n.id = p.notebook_id and n.deleted_at is null
      where p.workspace_id = ${workspaceId} order by p.cwd`.then((r) => [...r]);
  }

  async putProject(workspaceId: string, cwd: string, notebookId: string, created = false) {
    const key = cwdKey(cwd, this.platform);
    await this.sql`
      insert into core.claude_code_projects (workspace_id, cwd_key, cwd, notebook_id, created_notebook)
      values (${workspaceId}, ${key}, ${cwd}, ${notebookId}, ${created})
      on conflict (workspace_id, cwd_key) do update set cwd = excluded.cwd, notebook_id = excluded.notebook_id,
        created_notebook = excluded.created_notebook, updated_at = now()`;
    return { cwd, cwd_key: key, notebook_id: notebookId, created_notebook: created };
  }

  async removeProject(workspaceId: string, cwd: string) {
    const r = await this.sql`
      delete from core.claude_code_projects where workspace_id = ${workspaceId} and cwd_key = ${cwdKey(cwd, this.platform)}
      returning cwd`;
    return r.length > 0;
  }

  async dismissNotebook(workspaceId: string, notebookId: string) {
    return this.sql.begin(async (tx) => {
      await tx`
        insert into core.claude_code_dismissed (workspace_id, cwd_key, cwd)
        select workspace_id, cwd_key, cwd from core.claude_code_projects
        where workspace_id = ${workspaceId} and notebook_id = ${notebookId}
        on conflict (workspace_id, cwd_key) do update set cwd = excluded.cwd, dismissed_at = now()`;
      const rows = await tx<DismissedFolder[]>`
        delete from core.claude_code_projects
        where workspace_id = ${workspaceId} and notebook_id = ${notebookId}
        returning cwd, cwd_key, created_notebook`;
      return rows.map((r) => ({ cwd: r.cwd, cwd_key: r.cwd_key, created_notebook: r.created_notebook }));
    });
  }

  async restoreFolders(workspaceId: string, notebookId: string, folders: DismissedFolder[]) {
    let restored = 0;
    let taken = 0;
    for (const f of folders) {
      const rows = await this.sql<{ cwd_key: string }[]>`
        insert into core.claude_code_projects (workspace_id, cwd_key, cwd, notebook_id, created_notebook)
        values (${workspaceId}, ${f.cwd_key}, ${f.cwd}, ${notebookId}, ${f.created_notebook})
        on conflict (workspace_id, cwd_key) do nothing
        returning cwd_key`;
      if (rows.length) {
        restored++;
        await this.sql`
          delete from core.claude_code_dismissed where workspace_id = ${workspaceId} and cwd_key = ${f.cwd_key}`;
      } else {
        // Another notebook has the folder now: it was added again, so it is not dismissed any more either.
        const [mine] = await this.sql<{ notebook_id: string }[]>`
          select notebook_id from core.claude_code_projects
          where workspace_id = ${workspaceId} and cwd_key = ${f.cwd_key}`;
        if (mine?.notebook_id === notebookId) restored++;
        else taken++;
      }
    }
    return { restored, taken };
  }

  async dismissed(workspaceId: string) {
    const rows = await this.sql<{ cwd_key: string }[]>`
      select cwd_key from core.claude_code_dismissed where workspace_id = ${workspaceId}`;
    return new Set(rows.map((r) => r.cwd_key));
  }

  async undismiss(workspaceId: string, cwd: string) {
    const rows = await this.sql`
      delete from core.claude_code_dismissed
      where workspace_id = ${workspaceId} and cwd_key = ${cwdKey(cwd, this.platform)} returning cwd`;
    return rows.length > 0;
  }

  async sessions(workspaceId: string) {
    const rows = await this.sql<
      (Omit<SessionBinding, 'last_modified' | 'synced_at'> & { last_modified: string; synced_at: Date })[]
    >`
      select s.session_id, s.thread_id, s.title, s.cwd, s.last_modified, s.synced_at, s.mapper_version
      from core.claude_code_sessions s join core.threads t on t.id = s.thread_id and t.deleted_at is null
      where s.workspace_id = ${workspaceId}`;
    return rows.map((r) => ({
      ...r,
      last_modified: Number(r.last_modified),
      synced_at: r.synced_at.toISOString(),
      mapper_version: Number(r.mapper_version),
    }));
  }

  async putSession(workspaceId: string, s: SessionBinding) {
    await this.sql`
      insert into core.claude_code_sessions (workspace_id, session_id, thread_id, title, cwd, last_modified, synced_at, mapper_version)
      values (${workspaceId}, ${s.session_id}, ${s.thread_id}, ${s.title}, ${s.cwd}, ${s.last_modified}, ${s.synced_at}, ${s.mapper_version})
      on conflict (workspace_id, session_id) do update set thread_id = excluded.thread_id, title = excluded.title,
        cwd = excluded.cwd, last_modified = excluded.last_modified, synced_at = excluded.synced_at,
        mapper_version = excluded.mapper_version`;
  }

  async removeSession(workspaceId: string, sessionId: string) {
    const r = await this.sql`
      delete from core.claude_code_sessions where workspace_id = ${workspaceId} and session_id = ${sessionId}
      returning session_id`;
    return r.length > 0;
  }

  async mirror(threadId: string) {
    const rows = await this.sql<MirrorRow[]>`
      select id, parent_id, role, provenance->'claude_code' as cc
      from core.messages where thread_id = ${threadId} and deleted_at is null`;
    return buildMirror([...rows]);
  }

  async threadHolding(workspaceId: string, uuids: string[]) {
    if (!uuids.length) return null;
    const rows = await this.sql<{ thread_id: string }[]>`
      select m.thread_id, count(*)::int as n from core.messages m
      join core.threads t on t.id = m.thread_id and t.deleted_at is null
      where t.workspace_id = ${workspaceId} and m.deleted_at is null and m.provenance ? 'claude_code'
        and (m.provenance->'claude_code'->'uuids') ?| ${uuids}::text[]
      group by m.thread_id order by n desc, m.thread_id limit 1`;
    return rows[0]?.thread_id ?? null;
  }

  async keepUnknown(
    workspaceId: string,
    a: { sessionId: string; threadId: string; cliVersion: string | null; items: UnknownRaw[] },
  ) {
    let n = 0;
    for (const it of a.items) {
      const { raw, truncated } = capRaw(it.raw);
      const r = await this.sql`
        insert into core.claude_code_unknown_entries
          (workspace_id, session_id, uuid, thread_id, entry_type, cli_version, raw, truncated)
        values (${workspaceId}, ${a.sessionId}, ${it.uuid}, ${a.threadId}, ${it.type}, ${a.cliVersion}, ${raw}, ${truncated})
        on conflict (workspace_id, session_id, uuid) do nothing
        returning uuid`;
      n += r.length;
    }
    return n;
  }

  async unknownFor(threadId: string) {
    const rows = await this.sql<
      { session_id: string; uuid: string; entry_type: string; raw: string; truncated: boolean }[]
    >`
      select session_id, uuid, entry_type, raw, truncated from core.claude_code_unknown_entries
      where thread_id = ${threadId} order by first_seen, uuid`;
    return rows.map((r) => ({
      session_id: r.session_id,
      uuid: r.uuid,
      type: r.entry_type,
      raw: r.raw,
      truncated: r.truncated,
    }));
  }
}

export class MemoryClaudeCodeStore implements ClaudeCodeStore {
  private readonly proj = new Map<string, ProjectBinding & { ws: string }>();
  private readonly sess = new Map<string, SessionBinding & { ws: string }>();

  constructor(
    private readonly threads: MemoryThreadRepo,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  async projects(workspaceId: string) {
    return [...this.proj.values()]
      .filter((p) => p.ws === workspaceId)
      .map(({ ws: _w, ...p }) => p)
      .sort((a, b) => a.cwd.localeCompare(b.cwd));
  }

  async putProject(workspaceId: string, cwd: string, notebookId: string, created = false) {
    const key = cwdKey(cwd, this.platform);
    const b = { cwd, cwd_key: key, notebook_id: notebookId, created_notebook: created };
    this.proj.set(`${workspaceId}|${key}`, { ...b, ws: workspaceId });
    return b;
  }

  async removeProject(workspaceId: string, cwd: string) {
    return this.proj.delete(`${workspaceId}|${cwdKey(cwd, this.platform)}`);
  }

  private readonly gone = new Set<string>();

  async dismissNotebook(workspaceId: string, notebookId: string) {
    const folders: DismissedFolder[] = [];
    for (const [k, p] of [...this.proj]) {
      if (p.ws !== workspaceId || p.notebook_id !== notebookId) continue;
      this.gone.add(`${workspaceId}|${p.cwd_key}`);
      this.proj.delete(k);
      folders.push({ cwd: p.cwd, cwd_key: p.cwd_key, created_notebook: p.created_notebook });
    }
    return folders;
  }

  async restoreFolders(workspaceId: string, notebookId: string, folders: DismissedFolder[]) {
    let restored = 0;
    let taken = 0;
    for (const f of folders) {
      const key = `${workspaceId}|${f.cwd_key}`;
      const have = this.proj.get(key);
      if (!have) {
        this.proj.set(key, {
          cwd: f.cwd,
          cwd_key: f.cwd_key,
          notebook_id: notebookId,
          created_notebook: f.created_notebook,
          ws: workspaceId,
        });
        this.gone.delete(key);
        restored++;
      } else if (have.notebook_id === notebookId) restored++;
      else taken++;
    }
    return { restored, taken };
  }

  async dismissed(workspaceId: string) {
    return new Set(
      [...this.gone]
        .filter((k) => k.startsWith(`${workspaceId}|`))
        .map((k) => k.slice(workspaceId.length + 1)),
    );
  }

  async undismiss(workspaceId: string, cwd: string) {
    return this.gone.delete(`${workspaceId}|${cwdKey(cwd, this.platform)}`);
  }

  async sessions(workspaceId: string) {
    const out: SessionBinding[] = [];
    for (const s of this.sess.values()) {
      if (s.ws !== workspaceId || !(await this.threads.getThread(s.thread_id))) continue;
      const { ws: _w, ...rest } = s;
      out.push(rest);
    }
    return out;
  }

  async putSession(workspaceId: string, s: SessionBinding) {
    this.sess.set(`${workspaceId}|${s.session_id}`, { ...s, ws: workspaceId });
  }

  async removeSession(workspaceId: string, sessionId: string) {
    return this.sess.delete(`${workspaceId}|${sessionId}`);
  }

  async mirror(threadId: string) {
    const msgs = await this.threads.messages(threadId);
    return buildMirror(
      msgs.map((m) => ({
        id: m.id,
        parent_id: m.parent_id,
        role: m.role,
        cc: (m.provenance?.claude_code as MirrorRow['cc']) ?? null,
      })),
    );
  }

  async threadHolding(workspaceId: string, uuids: string[]) {
    if (!uuids.length) return null;
    const want = new Set(uuids);
    const counts = new Map<string, number>();
    const all = [
      ...(await this.threads.listThreads(workspaceId, { limit: 10_000 })),
      ...(await this.threads.listThreads(workspaceId, { limit: 10_000, archived: true })),
    ];
    for (const t of all) {
      for (const m of await this.threads.messages(t.id)) {
        const cc = m.provenance?.claude_code as { uuids?: unknown } | undefined;
        if (!Array.isArray(cc?.uuids)) continue;
        const n = cc.uuids.filter((u) => typeof u === 'string' && want.has(u)).length;
        if (n) counts.set(t.id, (counts.get(t.id) ?? 0) + n);
      }
    }
    let best: string | null = null;
    for (const [id, n] of counts) if (!best || n > (counts.get(best) ?? 0)) best = id;
    return best;
  }

  /** Kept unknown entries, by `${workspace}|${session}|${uuid}` (tests read it). */
  readonly unknown = new Map<
    string,
    UnknownRaw & { session_id: string; thread_id: string; cli_version: string | null; truncated: boolean }
  >();

  async keepUnknown(
    workspaceId: string,
    a: { sessionId: string; threadId: string; cliVersion: string | null; items: UnknownRaw[] },
  ) {
    let n = 0;
    for (const it of a.items) {
      const key = `${workspaceId}|${a.sessionId}|${it.uuid}`;
      if (this.unknown.has(key)) continue;
      this.unknown.set(key, {
        ...it,
        ...capRaw(it.raw),
        session_id: a.sessionId,
        thread_id: a.threadId,
        cli_version: a.cliVersion,
      });
      n++;
    }
    return n;
  }

  async unknownFor(threadId: string) {
    return [...this.unknown.values()]
      .filter((u) => u.thread_id === threadId)
      .map(({ session_id, uuid, type, raw, truncated }) => ({ session_id, uuid, type, raw, truncated }));
  }
}
