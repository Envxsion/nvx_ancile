/**
 * ------------------------------------------------------------------
 *  Title    |  Storage limits
 *  Ref      |  docs/storage.md (Limits) · packages/contracts/src/
 *           |  storage.ts · NB2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let the person choose how many GB NVX Ancile keeps: one
 *           |  limit for Recently deleted, one for earlier versions of
 *           |  sources. Say what uses space, and what the next daily
 *           |  pass would remove at a limit, before it is saved.
 *  How      |  The limits live in the settings store (2 GB each by
 *           |  default, 0.5 to 100, or no limit). A lower limit never
 *           |  removes anything at once: the daily pass does, after the
 *           |  age rule. Recently deleted goes oldest first until it
 *           |  fits. Earlier versions are removed by Knowledge, oldest
 *           |  first, with a byte budget and a list of versions it must
 *           |  keep: those still cited by any answer, trashed threads
 *           |  included (citedVersions). If the kept ones alone are over
 *           |  the limit the report says so.
 *  Note     |  Live and archived threads are never removed by a limit;
 *           |  they are only counted. A Knowledge that is down or older
 *           |  than these routes leaves the versions part unknown, never
 *           |  guessed. Sizes of threads are measured as the stored size
 *           |  of their messages (pg_column_size), which is cheap and
 *           |  close to what a backup holds.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  GIB,
  type KnowledgeStorage,
  type PassageVersionsResponse,
  type SourceVersionRef,
  type StorageLimits,
  type StoragePreview,
  type StorageReport,
  type StorageSection,
  type StorageUsage,
  type VersionsProtect,
  type VersionsPurgeResponse,
  type VersionsPurgeResult,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import type { KnowledgeClient } from '../knowledge/client';
import { log } from '../obs/logger';
import { SETTING, type SettingsStore } from '../settings';
import { readLimits } from './limits';
import type { RecentlyDeleted, TrashSizes, TrashUnit } from './service';

/** What the policy reads from the database and the disk. */
export interface StorageProbe extends TrashSizes {
  /** Bytes of messages in live and archived threads (never removed by a limit). */
  threadsBytes(workspaceId: string): Promise<number>;
  logsBytes(): Promise<number>;
  backupsBytes(): Promise<number>;
  /** Chunk ids cited by any answer, including answers in threads in Recently deleted. */
  citedChunks(workspaceId: string): Promise<string[]>;
}

export class PgStorageProbe implements StorageProbe {
  constructor(
    private readonly sql: Sql,
    private readonly backups: () => Promise<number> = async () => 0,
  ) {}

  async threadsBytes(workspaceId: string) {
    const [r] = await this.sql<{ n: string }[]>`
      select coalesce(sum(pg_column_size(m.parts) + coalesce(pg_column_size(m.provenance), 0)), 0)::text as n
      from core.messages m join core.threads t on t.id = m.thread_id
      where t.workspace_id = ${workspaceId} and t.deleted_at is null`;
    return Number(r?.n ?? 0);
  }

  async trashedThreads(workspaceId: string) {
    const rows = await this.sql<{ id: string; n: string }[]>`
      select t.id, coalesce(sum(pg_column_size(m.parts) + coalesce(pg_column_size(m.provenance), 0)), 0)::text as n
      from core.threads t left join core.messages m on m.thread_id = t.id
      where t.workspace_id = ${workspaceId} and t.deleted_at is not null
      group by t.id`;
    return new Map(rows.map((r) => [r.id, Number(r.n)] as const));
  }

  async trashedNotes(workspaceId: string) {
    const rows = await this.sql<{ notebook_id: string; n: string }[]>`
      select n.notebook_id, sum(octet_length(n.content_md) + octet_length(n.title))::text as n
      from core.notes n join core.notebooks b on b.id = n.notebook_id
      where b.workspace_id = ${workspaceId} and b.deleted_at is not null and n.deleted_at = b.deleted_at
      group by n.notebook_id`;
    return new Map(rows.map((r) => [r.notebook_id, Number(r.n)] as const));
  }

  async logsBytes() {
    const [r] = await this.sql<{ n: string }[]>`
      select coalesce(sum(pg_total_relation_size(c.oid)), 0)::text as n
      from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = 'core' and c.relkind in ('r', 'p') and c.relname ~ '^(logs|spans|run_events)(_[0-9]+)?$'`;
    return Number(r?.n ?? 0);
  }

  backupsBytes() {
    return this.backups();
  }

  async citedChunks(workspaceId: string) {
    const rows = await this.sql<{ ref: string }[]>`
      select distinct p.value->>'chunk_id' as ref
      from core.messages m
        join core.threads t on t.id = m.thread_id,
        jsonb_array_elements(m.parts) as p(value)
      where t.workspace_id = ${workspaceId}
        and m.parts @> '[{"type": "citation_ref"}]'::jsonb
        and p.value->>'type' = 'citation_ref'`;
    return rows.map((r) => r.ref).filter(Boolean);
  }
}

/** The oldest units that have to go for the rest to fit `limitBytes`. Null limit: none. Never touches a unit that fits. */
export function planTrash(units: TrashUnit[], limitBytes: number | null): TrashUnit[] {
  if (limitBytes === null) return [];
  let used = units.reduce((n, u) => n + u.bytes, 0);
  const out: TrashUnit[] = [];
  for (const u of [...units].sort(
    (a, b) => a.deleted_at.localeCompare(b.deleted_at) || a.id.localeCompare(b.id),
  )) {
    if (used <= limitBytes) break;
    out.push(u);
    used -= u.bytes;
  }
  return out;
}

const bytesOf = (gb: number | null) => (gb === null ? null : Math.round(gb * GIB));

export interface StorageDeps {
  workspaceId: string;
  settings: SettingsStore;
  kn: KnowledgeClient;
  trash: Pick<RecentlyDeleted, 'units' | 'removeUnit'>;
  probe: StorageProbe;
  retentionDays: number;
}

/** Cited versions as Knowledge's purge wants them: per source, the versions to keep. */
function protectGroups(refs: SourceVersionRef[]): VersionsProtect[] {
  const bySource = new Map<string, Set<number>>();
  for (const r of refs) bySource.set(r.source_id, (bySource.get(r.source_id) ?? new Set()).add(r.version));
  return [...bySource].map(([source_id, versions]) => ({
    source_id,
    versions: [...versions].sort((a, b) => a - b),
  }));
}

interface VersionsView {
  state: 'ok' | 'down' | 'unsupported';
  used: number | null;
  /** What a pass at this limit would remove, and what it must keep. */
  plan: VersionsPurgeResult | null;
  storage: KnowledgeStorage | null;
}

export class StoragePolicy {
  constructor(private readonly deps: StorageDeps) {}

  limits(): Promise<StorageLimits> {
    return readLimits(this.deps.settings);
  }

  async setLimits(l: StorageLimits): Promise<void> {
    await this.deps.settings.set(SETTING.storageLimits, l);
  }

  /** Versions an answer still cites, which no limit may remove. */
  async citedVersions(): Promise<SourceVersionRef[]> {
    const { probe, kn, workspaceId } = this.deps;
    const refs = await probe.citedChunks(workspaceId);
    const seen = new Map<string, SourceVersionRef>();
    for (let i = 0; i < refs.length; i += 500) {
      const r = await kn.post<PassageVersionsResponse>('/passages/versions', {
        workspace_id: workspaceId,
        refs: refs.slice(i, i + 500),
      });
      for (const it of r.items)
        seen.set(`${it.source_id}@${it.version}`, { source_id: it.source_id, version: it.version });
    }
    return [...seen.values()];
  }

  private async versions(limitBytes: number | null, dryRun: boolean): Promise<VersionsView> {
    const { kn } = this.deps;
    let storage: KnowledgeStorage;
    try {
      // Knowledge's StorageUsage (SR2), in the terms this policy works with.
      const usage = await kn.get<StorageUsage>('/storage');
      storage = {
        sources_bytes: usage.current_versions.bytes + usage.earlier_versions.bytes,
        earlier_versions_bytes: usage.earlier_versions.bytes,
        earlier_versions: usage.earlier_versions.count,
      };
    } catch (err) {
      return {
        state: err instanceof AncileError && err.status === 404 ? 'unsupported' : 'down',
        used: null,
        plan: null,
        storage: null,
      };
    }
    if (limitBytes === null)
      return { state: 'ok', used: storage.earlier_versions_bytes, plan: null, storage };
    try {
      const protect = await this.citedVersions();
      const answer = await kn.post<VersionsPurgeResponse>(
        '/maintenance/versions/purge',
        { max_bytes: limitBytes, protect: protectGroups(protect), dry_run: dryRun },
        { timeoutMs: 10 * 60_000 },
      );
      const plan: VersionsPurgeResult = {
        removed: answer.removed.count,
        freed_bytes: answer.removed.bytes,
        remaining_bytes: answer.earlier_bytes_after,
        held_bytes: answer.held_by_protect_bytes,
        held_versions: answer.held_by_protect_count,
      };
      return { state: 'ok', used: storage.earlier_versions_bytes, plan, storage };
    } catch (err) {
      const unsupported = err instanceof AncileError && err.status === 404;
      log.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'earlier versions could not be planned',
      );
      return {
        state: unsupported ? 'unsupported' : 'down',
        used: storage.earlier_versions_bytes,
        plan: null,
        storage,
      };
    }
  }

  /**
   * HI1: plan or run a removal of earlier source versions down to `maxBytes`. Cited versions, versions the
   * person keeps (`extra`) and versions made in the last `recentDays` days are never touched. Knowledge
   * answers which versions would go (the first 200), and the recent ones among those are added to the
   * protect list and asked again, so the list is complete when it is acted on. `protect` given: act on
   * exactly that list (a purge that stopped halfway resumes with the list it began with).
   */
  async tidyVersions(
    maxBytes: number,
    opts: {
      dryRun: boolean;
      extra?: SourceVersionRef[];
      recentDays: number;
      now: number;
      protect?: VersionsProtect[];
    },
  ): Promise<{
    state: 'ok' | 'down' | 'unsupported';
    answer: VersionsPurgeResponse | null;
    protect: VersionsProtect[];
    earlier_bytes: number | null;
    earlier_count: number | null;
  }> {
    const { kn } = this.deps;
    const none = (state: 'down' | 'unsupported') => ({
      state,
      answer: null,
      protect: opts.protect ?? [],
      earlier_bytes: null,
      earlier_count: null,
    });
    let usage: StorageUsage;
    try {
      usage = await kn.get<StorageUsage>('/storage');
    } catch (err) {
      return none(err instanceof AncileError && err.status === 404 ? 'unsupported' : 'down');
    }
    try {
      let groups = opts.protect;
      if (!groups) {
        const refs = [...(await this.citedVersions()), ...(opts.extra ?? [])];
        const cutoff = opts.now - opts.recentDays * 86_400_000;
        const seen = new Set<string>();
        groups = protectGroups(refs);
        for (let round = 0; round < 3; round++) {
          const dry = await kn.post<VersionsPurgeResponse>(
            '/maintenance/versions/purge',
            { max_bytes: maxBytes, protect: groups, dry_run: true },
            { timeoutMs: 10 * 60_000 },
          );
          let added = false;
          for (const id of new Set(dry.removed.versions.map((v) => v.source_id))) {
            if (seen.has(id)) continue;
            seen.add(id);
            const list = await kn.get<{ items: { version: number; extracted_at: string }[] }>(
              `/sources/${encodeURIComponent(id)}/versions`,
            );
            for (const v of list.items)
              if (Date.parse(v.extracted_at) >= cutoff) {
                refs.push({ source_id: id, version: v.version });
                added = true;
              }
          }
          if (!added) break;
          groups = protectGroups(refs);
        }
      }
      const answer = await kn.post<VersionsPurgeResponse>(
        '/maintenance/versions/purge',
        { max_bytes: maxBytes, protect: groups, dry_run: opts.dryRun },
        { timeoutMs: 10 * 60_000 },
      );
      return {
        state: 'ok',
        answer,
        protect: groups,
        earlier_bytes: usage.earlier_versions.bytes,
        earlier_count: usage.earlier_versions.count,
      };
    } catch (err) {
      log.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'earlier versions could not be tidied',
      );
      return none(err instanceof AncileError && err.status === 404 ? 'unsupported' : 'down');
    }
  }

  /** What earlier source versions use, for the History part of Storage. */
  async earlierUsage(): Promise<{
    state: 'ok' | 'down' | 'unsupported';
    bytes: number | null;
    count: number | null;
  }> {
    try {
      const u = await this.deps.kn.get<StorageUsage>('/storage');
      return { state: 'ok', bytes: u.earlier_versions.bytes, count: u.earlier_versions.count };
    } catch (err) {
      return {
        state: err instanceof AncileError && err.status === 404 ? 'unsupported' : 'down',
        bytes: null,
        count: null,
      };
    }
  }

  async report(): Promise<StorageReport> {
    const { probe, workspaceId, trash } = this.deps;
    const limits = await this.limits();
    const [threads, logs, backups, units, v] = await Promise.all([
      probe.threadsBytes(workspaceId).catch(() => null),
      probe.logsBytes().catch(() => null),
      probe.backupsBytes().catch(() => null),
      trash.units().catch(() => [] as TrashUnit[]),
      this.versions(bytesOf(limits.earlier_versions_gb), true),
    ]);
    const trashUsed = units.reduce((n, u) => n + u.bytes, 0);
    const trashLimit = bytesOf(limits.recently_deleted_gb);
    const vLimit = bytesOf(limits.earlier_versions_gb);
    const sections: StorageSection[] = [
      { id: 'threads', bytes: threads },
      {
        id: 'sources',
        bytes: v.storage ? Math.max(0, v.storage.sources_bytes - v.storage.earlier_versions_bytes) : null,
      },
      { id: 'earlier_versions', bytes: v.storage ? v.storage.earlier_versions_bytes : null },
      { id: 'recently_deleted', bytes: trashUsed },
      { id: 'logs', bytes: logs },
      { id: 'backups', bytes: backups },
    ];
    return {
      limits,
      sections,
      recently_deleted: {
        limit_bytes: trashLimit,
        used_bytes: trashUsed,
        over_bytes: trashLimit === null ? 0 : Math.max(0, trashUsed - trashLimit),
        held_bytes: 0,
        held_versions: 0,
      },
      earlier_versions: {
        limit_bytes: vLimit,
        used_bytes: v.used,
        over_bytes: vLimit === null || v.used === null ? 0 : Math.max(0, v.used - vLimit),
        held_bytes: v.plan?.held_bytes ?? 0,
        held_versions: v.plan?.held_versions ?? 0,
      },
      knowledge: v.state,
      retention_days: this.deps.retentionDays,
    };
  }

  /** What the next pass would remove at these limits (nothing is removed or saved). */
  async preview(limits: StorageLimits): Promise<StoragePreview> {
    const units = await this.deps.trash.units().catch(() => [] as TrashUnit[]);
    const drop = planTrash(units, bytesOf(limits.recently_deleted_gb));
    const v = await this.versions(bytesOf(limits.earlier_versions_gb), true);
    return {
      recently_deleted: { items: drop.length, bytes: drop.reduce((n, u) => n + u.bytes, 0) },
      earlier_versions: { versions: v.plan?.removed ?? 0, bytes: v.plan?.freed_bytes ?? 0 },
      versions_known: v.state === 'ok',
    };
  }

  /** The daily pass, after the age rule: bring both under their limits. Returns what went. */
  async enforce(): Promise<{
    trash: { items: number; bytes: number };
    versions: { removed: number; bytes: number };
  }> {
    const limits = await this.limits();
    const out = { trash: { items: 0, bytes: 0 }, versions: { removed: 0, bytes: 0 } };
    try {
      const units = await this.deps.trash.units();
      for (const u of planTrash(units, bytesOf(limits.recently_deleted_gb))) {
        try {
          const r = await this.deps.trash.removeUnit(u);
          if (r.purged) {
            out.trash.items += 1;
            out.trash.bytes += u.bytes;
          }
        } catch (err) {
          log.warn(
            { err: err instanceof Error ? err.message : String(err), kind: u.kind },
            'an item over the limit waits for the next pass',
          );
        }
      }
    } catch (err) {
      log.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'the Recently deleted limit could not be applied',
      );
    }
    const limit = bytesOf(limits.earlier_versions_gb);
    if (limit !== null) {
      const v = await this.versions(limit, false);
      if (v.plan) out.versions = { removed: v.plan.removed, bytes: v.plan.freed_bytes };
    }
    if (out.trash.items || out.versions.removed) log.info(out, 'storage limits applied');
    return out;
  }
}
