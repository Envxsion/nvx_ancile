/**
 * ------------------------------------------------------------------
 *  Title    |  History: wiring
 *  Ref      |  HI1 · history/adapters.ts · history/storage.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the history service and its storage control from
 *           |  the services Core already has, so main.ts adds one call.
 *  How      |  Each port is a few lines over an existing service. Sizes
 *           |  of git-backed kinds are read from the repository folder;
 *           |  the disk's free space comes from the filesystem.
 * ------------------------------------------------------------------
 */

import { readdir, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import type { Flow, MemoryCommit, SourceDiff, SourceVersions, TrashKind } from '@nvx/contracts';
import type { Sql } from 'postgres';
import type { EventBus } from '../events/bus';
import type { KnowledgeClient } from '../knowledge/client';
import type { SettingsStore } from '../settings';
import type { RecentlyDeleted } from '../trash/service';
import type { StoragePolicy } from '../trash/storage';
import {
  type BranchRow,
  DeletedHistory,
  FlowHistory,
  MemoryHistory,
  type MemoryPort,
  SettingsHistory,
  type SettingsPort,
  SourceHistory,
  ThreadHistory,
} from './adapters';
import { pluggedHistory } from './plug';
import { HistoryMarks, HistoryService } from './service';
import { HistoryStorage } from './storage';

/** Bytes under a folder (0 when it is not there). Symlinks are not followed. */
export async function dirBytes(dir: string): Promise<number> {
  let total = 0;
  let entries: import('node:fs').Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) total += await dirBytes(p);
    else if (e.isFile()) total += (await stat(p).catch(() => null))?.size ?? 0;
  }
  return total;
}

/** Free bytes on the disk that holds `dir`; null when the platform cannot say. */
export async function diskFreeBytes(dir: string): Promise<number | null> {
  try {
    const s = await statfs(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

const TRASH_KIND_OF: Partial<Record<string, TrashKind>> = {
  source: 'source',
  thread: 'thread',
  note: 'note',
};

export interface HistoryWireDeps {
  sql: Sql;
  workspaceId: string;
  dataDir: string;
  settings: SettingsStore;
  kn: KnowledgeClient;
  memory: Pick<
    import('../memory/service').MemoryService,
    'history' | 'log' | 'file' | 'diff' | 'commitDiff' | 'save' | 'revert'
  >;
  flowStore: import('../flows/store').FlowStore;
  preferences: {
    changes: SettingsPort['changes'];
    undo(id: string, ctx: never): Promise<{ change: { id: string } }>;
  };
  branches: {
    list(
      threadId: string,
      o: { archived: boolean },
    ): Promise<
      {
        id: string;
        name: string;
        created_by: 'user' | 'suggestion';
        created_at: string;
        archived_at: string | null;
      }[]
    >;
    patch(id: string, p: { archived: boolean }): Promise<unknown>;
  };
  trash: RecentlyDeleted;
  storagePolicy: StoragePolicy;
  marks?: HistoryMarks;
  bus?: Pick<EventBus, 'publish'>;
  now?: () => Date;
}

export function createHistory(d: HistoryWireDeps) {
  const marks = d.marks ?? new HistoryMarks(d.settings);
  const memoryPort: MemoryPort = {
    history: (p, n) => d.memory.history(p, n) as Promise<MemoryCommit[]>,
    log: (n) => d.memory.log(n) as Promise<MemoryCommit[]>,
    file: async (p, v) => {
      const f = await d.memory.file(p, v);
      return { content: f.content, version: f.version };
    },
    diff: (a, b, p) => d.memory.diff(a, b, p),
    commitDiff: async (sha) => (await d.memory.commitDiff(sha)).patch,
    revert: (sha) => d.memory.revert(sha),
    save: (p, req) => d.memory.save(p, req),
    bytes: async () => dirBytes(join(d.dataDir, 'memory', '.git')),
    count: async () => (await d.memory.log(500)).length,
  };

  const enc = encodeURIComponent;
  const sourcePort = {
    versions: (id: string) => d.kn.get<SourceVersions>(`/sources/${enc(id)}/versions`),
    diff: (id: string, from: number, to: number) =>
      d.kn.get<SourceDiff>(`/sources/${enc(id)}/diff?from=${from}&to=${to}`),
    use: (id: string, v: number) =>
      d.kn.post<{ unchanged: boolean; message: string | null; source: { id: string } }>(
        `/sources/${enc(id)}/versions/${v}/use`,
        { workspace_id: d.workspaceId },
      ),
    cited: async () =>
      new Set((await d.storagePolicy.citedVersions()).map((r) => `${r.source_id}@${r.version}`)),
    usage: async () => {
      const u = await d.storagePolicy.earlierUsage();
      return { bytes: u.bytes, count: u.count };
    },
  };

  const flowPort = {
    versions: (id: string) => d.flowStore.versions(id),
    nodes: async (id: string, version?: number) => {
      const f: Flow | undefined =
        version === undefined ? await d.flowStore.get(id) : await d.flowStore.getVersion(id, version);
      if (!f) return null;
      return f.nodes.map((n) => {
        const x = n as unknown as { id: string; label?: string; data?: { label?: string }; kind?: string };
        return { id: x.id, label: x.label ?? x.data?.label ?? x.kind ?? x.id };
      });
    },
    restore: async (id: string, version: number) => {
      const f = await d.flowStore.get(id);
      const v = await d.flowStore.getVersion(id, version);
      if (!f || !v) throw new Error('flow version not found');
      const saved = await d.flowStore.save(
        id,
        {
          name: v.name,
          description: f.description,
          graph: {
            nodes: v.nodes,
            edges: v.edges,
            settings: v.settings,
            ...(v.viewport && { viewport: v.viewport }),
          },
          message: `Restored version ${version}`,
        },
        f.version,
      );
      return { version: saved.version };
    },
    bytes: async () => {
      const [r] = await d.sql<{ n: string; c: string }[]>`
        select coalesce(sum(pg_column_size(v.graph)), 0)::text as n, count(*)::text as c
        from core.flow_versions v join core.flows f on f.id = v.flow_id
        where f.workspace_id = ${d.workspaceId}`;
      return { bytes: Number(r?.n ?? 0), count: Number(r?.c ?? 0) };
    },
  };

  const settingsPort: SettingsPort = {
    changes: (q) => d.preferences.changes(q),
    undo: (id, ctx) => d.preferences.undo(id, ctx as never),
    bytes: () => dirBytes(join(d.dataDir, 'settings')),
  };

  const threadPort = {
    branches: async (threadId: string): Promise<BranchRow[]> =>
      (await d.branches.list(threadId, { archived: true })).map((b) => ({
        id: b.id,
        name: b.name,
        created_by: b.created_by,
        created_at: b.created_at,
        archived_at: b.archived_at,
      })),
    unarchive: async (id: string) => {
      await d.branches.patch(id, { archived: false });
    },
    count: async () => {
      const [r] = await d.sql<{ c: string }[]>`
        select count(*)::text as c from core.branches b join core.threads t on t.id = b.thread_id
        where t.workspace_id = ${d.workspaceId}`;
      return Number(r?.c ?? 0);
    },
  };

  const deleted = new DeletedHistory({
    list: () => d.trash.list(),
    restore: (k, id) => d.trash.restore(k, id),
    deleteNow: (k, id) => d.trash.deleteNow(k, id),
    units: () => d.trash.units(),
  });

  const service = new HistoryService({
    adapters: [
      deleted,
      new SourceHistory(sourcePort),
      new MemoryHistory(memoryPort),
      new FlowHistory(flowPort),
      new SettingsHistory(settingsPort),
      new ThreadHistory(threadPort),
      // Kinds whose storage lives elsewhere (Undo's checkpoints) plugged themselves in when they were wired.
      ...pluggedHistory(),
    ],
    marks,
    deletedEntry: async (kind, id) => {
      const tk = TRASH_KIND_OF[kind];
      return tk ? deleted.entryFor(tk, id) : null;
    },
    restoreDeleted: async (kind, id) => {
      const tk = TRASH_KIND_OF[kind];
      if (tk) await d.trash.restore(tk, id);
    },
    diskFull: async () => {
      const free = await diskFreeBytes(d.dataDir);
      return free !== null && free < 256 * 1024 * 1024;
    },
    ...(d.bus && { bus: d.bus }),
    ...(d.now && { now: d.now }),
  });

  for (const a of pluggedHistory()) a.attach?.(marks);

  const storage = new HistoryStorage({
    settings: d.settings,
    service,
    marks,
    trash: d.trash,
    versions: d.storagePolicy,
    diskFreeBytes: () => diskFreeBytes(d.dataDir),
    ...(d.bus && { bus: d.bus }),
    ...(d.now && { now: d.now }),
  });

  return { service, storage, marks };
}
