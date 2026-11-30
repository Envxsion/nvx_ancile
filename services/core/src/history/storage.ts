/**
 * ------------------------------------------------------------------
 *  Title    |  One storage control for history
 *  Ref      |  HI1 sections 4 and 5 · docs/history.md · trash/storage.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say what all history uses (one bar, split by kind), keep
 *           |  it inside one limit, and show a tidy-up plan before
 *           |  anything is removed.
 *  How      |  Sizes are the sum of the kinds' adapters. The plan takes
 *           |  the overage (and any per-kind limit's overage) from the
 *           |  kinds a tidy-up may touch, oldest first, never a cited
 *           |  version, a kept one, or anything from the last 30 days.
 *           |  A purge is two-phase: the plan is written to settings
 *           |  first, then each removal is ticked off, then the record
 *           |  is made. A crash in the middle resumes from the plan on
 *           |  the next start or the next Run now, and never leaves
 *           |  half an object. The daily pass runs the same code.
 *  Note     |  Disk full is not the limit: when the disk itself is out
 *           |  of room, history stops growing (restore and new
 *           |  versions are refused with a reason) and keeps what it
 *           |  has. Nothing here deletes history to make room.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  DEFAULT_HISTORY_LIMITS,
  GIB,
  HISTORY_ALWAYS_KEPT_DAYS,
  HISTORY_ALWAYS_KEPT_LINE,
  HISTORY_FORECAST_MAX_WEEKS,
  HISTORY_KIND_INFO,
  HISTORY_KINDS,
  HISTORY_NEAR_FRACTION,
  type HistoryKind,
  HistoryLimits,
  type HistoryPart,
  type HistoryStorageReport,
  type HistoryTidyPart,
  type HistoryTidyPlan,
  type HistoryTidyRunResult,
  type SourceVersionRef,
  type StorageLimits,
  tidySummary,
  type VersionsProtect,
} from '@nvx/contracts';
import type { EventBus } from '../events/bus';
import { log } from '../obs/logger';
import { SETTING, type SettingsStore } from '../settings';
import { readLimits } from '../trash/limits';
import type { TrashUnit } from '../trash/service';
import type { StoragePolicy } from '../trash/storage';
import type { HistoryMarks, HistoryService } from './service';

const DAY_MS = 86_400_000;
/** The disk is "full" below this much free space. */
export const DISK_FULL_BYTES = 256 * 1024 * 1024;

/** The saved limits, or the old two limits carried across when only those were ever chosen. */
export async function readHistoryLimits(settings: Pick<SettingsStore, 'get'>): Promise<HistoryLimits> {
  const saved = HistoryLimits.safeParse(await settings.get<unknown>(SETTING.historyLimits));
  if (saved.success) return saved.data;
  const old = await settings.get<Partial<Record<keyof StorageLimits, unknown>>>(SETTING.storageLimits);
  if (!old) return DEFAULT_HISTORY_LIMITS;
  const per_kind: HistoryLimits['per_kind'] = {};
  const carry = (kind: HistoryKind, v: unknown) => {
    if (v === null) per_kind[kind] = null;
    else if (typeof v === 'number' && Number.isFinite(v) && v >= 0.5) per_kind[kind] = v;
  };
  carry('deleted', old.recently_deleted_gb);
  carry('source', old.earlier_versions_gb);
  return { ...DEFAULT_HISTORY_LIMITS, per_kind };
}

export interface TidyDeps {
  settings: SettingsStore;
  service: Pick<HistoryService, 'adapters'>;
  marks: HistoryMarks;
  trash: {
    units(): Promise<TrashUnit[]>;
    removeUnit(u: TrashUnit): Promise<{ purged: number; kept: number }>;
  };
  versions: Pick<StoragePolicy, 'tidyVersions' | 'earlierUsage'>;
  /** Free bytes on the disk the data lives on; null when it cannot be told. */
  diskFreeBytes: () => Promise<number | null>;
  bus?: Pick<EventBus, 'publish'>;
  now?: () => Date;
}

/** A purge written before anything is removed. */
interface Journal {
  id: string;
  at: string;
  units: { kind: TrashUnit['kind']; id: string; bytes: number; deleted_at: string }[];
  done: string[];
  versions: { max_bytes: number; protect: VersionsProtect[] } | null;
  versions_done: boolean;
}

interface Planned {
  units: Journal['units'];
  versions: { max_bytes: number; protect: VersionsProtect[]; removed: number; bytes: number } | null;
  held_bytes: number;
  unknown: HistoryKind[];
}

const unitKey = (u: { kind: string; id: string }) => `${u.kind}:${u.id}`;

export class HistoryStorage {
  constructor(private readonly deps: TidyDeps) {}

  private now = () => (this.deps.now ?? (() => new Date()))();

  limits(): Promise<HistoryLimits> {
    return readHistoryLimits(this.deps.settings);
  }

  async setLimits(l: HistoryLimits): Promise<HistoryLimits> {
    const next = HistoryLimits.parse(l);
    await this.deps.settings.set(SETTING.historyLimits, next);
    // The old two limits follow, so a screen that still reads them says the same thing.
    const old = await readLimits(this.deps.settings);
    const pick = (kind: HistoryKind, was: number | null) =>
      kind in next.per_kind ? (next.per_kind[kind] ?? null) : was;
    await this.deps.settings.set(SETTING.storageLimits, {
      recently_deleted_gb: pick('deleted', old.recently_deleted_gb),
      earlier_versions_gb: pick('source', old.earlier_versions_gb),
    });
    return next;
  }

  /* ---- what history uses --------------------------------------------------------------- */

  private async parts(): Promise<{ parts: HistoryPart[]; knowledge: 'ok' | 'down' | 'unsupported' }> {
    const sizes = new Map<HistoryKind, { bytes: number | null; count: number | null }>();
    await Promise.all(
      this.deps.service.adapters().map(async (a) => {
        sizes.set(a.kind, await a.size().catch(() => ({ bytes: null, count: null })));
      }),
    );
    const earlier = await this.deps.versions.earlierUsage();
    sizes.set('source', { bytes: earlier.bytes, count: earlier.count });
    const parts = HISTORY_KINDS.map((kind): HistoryPart => {
      const info = HISTORY_KIND_INFO[kind];
      const s = sizes.get(kind);
      return {
        kind,
        label: info.part,
        bytes: info.planned ? 0 : (s?.bytes ?? null),
        count: info.planned ? null : (s?.count ?? null),
        planned: info.planned,
      };
    });
    return { parts, knowledge: earlier.state };
  }

  /** Daily size samples for the forecast. At most one a day. */
  private async sample(bytes: number): Promise<{ at: string; bytes: number }[]> {
    const have =
      (await this.deps.settings.get<{ at: string; bytes: number }[]>(SETTING.historySamples)) ?? [];
    const list = Array.isArray(have)
      ? have.filter((s) => typeof s?.at === 'string' && typeof s?.bytes === 'number')
      : [];
    const last = list.at(-1);
    if (!last || this.now().getTime() - Date.parse(last.at) >= 20 * 3_600_000) {
      list.push({ at: this.now().toISOString(), bytes });
      if (list.length > 90) list.splice(0, list.length - 90);
      await this.deps.settings.set(SETTING.historySamples, list);
    }
    return list;
  }

  /** Weeks until the limit at the rate of the last four weeks; null when unknown, not growing, or far off. */
  static forecastWeeks(
    samples: { at: string; bytes: number }[],
    used: number,
    limit: number | null,
    nowMs: number,
  ): number | null {
    if (limit === null || used >= limit) return null;
    const recent = samples.filter((s) => nowMs - Date.parse(s.at) <= 28 * DAY_MS);
    const first = recent[0];
    if (!first) return null;
    const days = (nowMs - Date.parse(first.at)) / DAY_MS;
    if (days < 1) return null;
    const perDay = (used - first.bytes) / days;
    if (perDay <= 0) return null;
    const weeks = (limit - used) / perDay / 7;
    return weeks < HISTORY_FORECAST_MAX_WEEKS ? Math.max(0.1, Math.round(weeks * 10) / 10) : null;
  }

  async report(): Promise<HistoryStorageReport> {
    const [limits, { parts, knowledge }, free, plan] = await Promise.all([
      this.limits(),
      this.parts(),
      this.deps.diskFreeBytes().catch(() => null),
      this.compute().catch(() => null),
    ]);
    const used = parts.reduce((n, p) => n + (p.bytes ?? 0), 0);
    const limit = limits.keep_gb === null ? null : Math.round(limits.keep_gb * GIB);
    const samples = await this.sample(used).catch(() => []);
    const state =
      limit === null || used < limit * HISTORY_NEAR_FRACTION ? 'under' : used > limit ? 'over' : 'near';
    return {
      limits,
      used_bytes: used,
      limit_bytes: limit,
      parts,
      always_kept_bytes: plan?.held_bytes ?? 0,
      state,
      forecast_weeks: HistoryStorage.forecastWeeks(samples, used, limit, this.now().getTime()),
      disk_full: free !== null && free < DISK_FULL_BYTES,
      knowledge,
      always_kept: HISTORY_ALWAYS_KEPT_LINE,
    };
  }

  async diskFull(): Promise<boolean> {
    const free = await this.deps.diskFreeBytes().catch(() => null);
    return free !== null && free < DISK_FULL_BYTES;
  }

  /* ---- the plan ------------------------------------------------------------------------- */

  private async keptRefs(): Promise<{ sources: SourceVersionRef[]; deleted: Set<string> }> {
    const sources: SourceVersionRef[] = [];
    const deleted = new Set<string>();
    for (const k of await this.deps.marks.keeps()) {
      const [kind, obj, ver] = k.split('|');
      if (kind === 'source' && obj && ver && /^\d+$/.test(ver))
        sources.push({ source_id: obj, version: Number(ver) });
      if (kind === 'deleted' && ver) deleted.add(ver);
    }
    return { sources, deleted };
  }

  private async compute(): Promise<Planned> {
    const limits = await this.limits();
    const { parts } = await this.parts();
    const used = parts.reduce((n, p) => n + (p.bytes ?? 0), 0);
    const limit = limits.keep_gb === null ? null : Math.round(limits.keep_gb * GIB);
    const overall = limit === null ? 0 : Math.max(0, used - limit);
    const bytesOf = (k: HistoryKind) => parts.find((p) => p.kind === k)?.bytes ?? 0;
    const cap = (k: HistoryKind) => {
      const g = limits.per_kind[k];
      return g === undefined || g === null ? null : Math.round(g * GIB);
    };

    const now = this.now().getTime();
    const cutoff = now - HISTORY_ALWAYS_KEPT_DAYS * DAY_MS;
    const kept = await this.keptRefs();
    const out: Planned = { units: [], versions: null, held_bytes: 0, unknown: [] };

    // What each kind could give up at most: its eligible bytes.
    const units = await this.deps.trash.units().catch(() => null);
    if (units === null) out.unknown.push('deleted');
    const eligible = (units ?? [])
      .filter((u) => Date.parse(u.deleted_at) <= cutoff && !kept.deleted.has(unitKey(u)))
      .sort((a, b) => a.deleted_at.localeCompare(b.deleted_at) || a.id.localeCompare(b.id));
    const recentUnits = (units ?? []).filter(
      (u) => Date.parse(u.deleted_at) > cutoff || kept.deleted.has(unitKey(u)),
    );
    out.held_bytes += recentUnits.reduce((n, u) => n + u.bytes, 0);
    const eligibleDeleted = eligible.reduce((n, u) => n + u.bytes, 0);
    const eligibleSource = Math.max(0, bytesOf('source'));
    const share = (mine: number) => {
      const total = eligibleDeleted + eligibleSource;
      return total === 0 ? 0 : Math.round((overall * mine) / total);
    };

    const needDeleted = Math.max(
      share(eligibleDeleted),
      cap('deleted') !== null ? Math.max(0, bytesOf('deleted') - (cap('deleted') as number)) : 0,
    );
    let freed = 0;
    for (const u of eligible) {
      if (freed >= needDeleted) break;
      out.units.push({ kind: u.kind, id: u.id, bytes: u.bytes, deleted_at: u.deleted_at });
      freed += u.bytes;
    }

    const sourceCap = cap('source');
    const needSource = Math.max(
      share(eligibleSource),
      sourceCap !== null ? Math.max(0, bytesOf('source') - sourceCap) : 0,
    );
    if (needSource > 0 && bytesOf('source') > 0) {
      const max = Math.max(0, bytesOf('source') - needSource);
      const v = await this.deps.versions.tidyVersions(max, {
        dryRun: true,
        extra: kept.sources,
        recentDays: HISTORY_ALWAYS_KEPT_DAYS,
        now,
      });
      if (v.state !== 'ok' || !v.answer) out.unknown.push('source');
      else {
        out.held_bytes += v.answer.held_by_protect_bytes;
        if (v.answer.removed.count > 0)
          out.versions = {
            max_bytes: max,
            protect: v.protect,
            removed: v.answer.removed.count,
            bytes: v.answer.removed.bytes,
          };
      }
    }
    return out;
  }

  private toParts(p: Planned): HistoryTidyPart[] {
    const deleted = p.units;
    return [
      { kind: 'deleted', count: deleted.length, bytes: deleted.reduce((n, u) => n + u.bytes, 0) },
      { kind: 'source', count: p.versions?.removed ?? 0, bytes: p.versions?.bytes ?? 0 },
    ];
  }

  /** What a tidy-up would remove, before anything is. */
  async plan(): Promise<HistoryTidyPlan> {
    const journal = await this.deps.settings.get<Journal>(SETTING.historyPurge);
    const p = await this.compute();
    const parts = this.toParts(p);
    const bytesLabel = (n: number) =>
      n >= GIB ? `${(n / GIB).toFixed(1)} GB` : `${Math.max(0.1, n / 1048576).toFixed(1)} MB`;
    return {
      parts,
      count: parts.reduce((n, x) => n + x.count, 0),
      bytes: parts.reduce((n, x) => n + x.bytes, 0),
      summary: tidySummary(parts, bytesLabel),
      resuming: !!journal,
      unknown: p.unknown,
    };
  }

  /* ---- the purge: plan, remove, record ------------------------------------------------------ */

  /** Run the plan, or pick up one that stopped halfway. */
  async run(): Promise<HistoryTidyRunResult> {
    let journal = await this.deps.settings.get<Journal>(SETTING.historyPurge);
    const resumed = !!journal;
    if (!journal) {
      const p = await this.compute();
      if (p.units.length === 0 && !p.versions)
        return {
          removed: 0,
          freed_bytes: 0,
          record: 'Nothing to remove. History is within its limit.',
          resumed: false,
        };
      // Phase 1: the plan, written before anything is removed.
      journal = {
        id: `hp_${this.now().getTime().toString(36)}`,
        at: this.now().toISOString(),
        units: p.units,
        done: [],
        versions: p.versions ? { max_bytes: p.versions.max_bytes, protect: p.versions.protect } : null,
        versions_done: false,
      };
      await this.deps.settings.set(SETTING.historyPurge, journal);
    }
    return this.execute(journal, resumed);
  }

  /** Called at start: a purge that stopped halfway carries on. */
  async resume(): Promise<HistoryTidyRunResult | null> {
    const journal = await this.deps.settings.get<Journal>(SETTING.historyPurge);
    if (!journal) return null;
    return this.execute(journal, true);
  }

  private async execute(j: Journal, resumed: boolean): Promise<HistoryTidyRunResult> {
    let removed = 0;
    let freed = 0;
    // Phase 2: remove, ticking each item off the plan as it goes.
    for (const u of j.units) {
      const key = unitKey(u);
      if (j.done.includes(key)) continue;
      try {
        const r = await this.deps.trash.removeUnit({
          kind: u.kind,
          id: u.id,
          bytes: u.bytes,
          deleted_at: u.deleted_at,
        });
        if (r.purged > 0) {
          removed += 1;
          freed += u.bytes;
        }
        j.done.push(key);
        await this.deps.settings.set(SETTING.historyPurge, j);
      } catch (err) {
        // The plan stays: the next Run now or start picks it up from here.
        log.warn(
          { err: err instanceof Error ? err.message : String(err), kind: u.kind },
          'a tidy-up item waits',
        );
        throw new AncileError({
          code: 'history.tidy_interrupted',
          title: 'The tidy-up stopped part way',
          hint: 'Nothing was left half removed. Run it again and it carries on from where it stopped.',
          status: 503,
          errorClass: 'transient',
        });
      }
    }
    if (j.versions && !j.versions_done) {
      const v = await this.deps.versions.tidyVersions(j.versions.max_bytes, {
        dryRun: false,
        recentDays: HISTORY_ALWAYS_KEPT_DAYS,
        now: this.now().getTime(),
        protect: j.versions.protect,
      });
      if (v.state !== 'ok' || !v.answer)
        throw new AncileError({
          code: 'history.tidy_interrupted',
          title: 'The tidy-up stopped part way',
          hint: 'Earlier versions could not be reached. Nothing was left half removed; run it again when the knowledge service is back.',
          status: 503,
          errorClass: 'transient',
        });
      removed += v.answer.removed.count;
      freed += v.answer.removed.bytes;
      j.versions_done = true;
      await this.deps.settings.set(SETTING.historyPurge, j);
    }
    // Phase 3: the record of it, then the plan is cleared.
    const words = [
      j.units.length ? `${j.units.length} deleted ${j.units.length === 1 ? 'item' : 'items'}` : null,
      j.versions ? 'earlier source versions' : null,
    ].filter(Boolean);
    const record = removed
      ? `Tidy-up removed ${words.join(' and ')} (${removed} in all).`
      : 'Tidy-up found nothing left to remove.';
    await this.deps.settings.set(SETTING.historyPurge, null);
    if (removed > 0)
      await this.deps.bus
        ?.publish({ type: 'history.purged', count: removed, bytes: freed })
        .catch(() => undefined);
    return { removed, freed_bytes: freed, record, resumed };
  }

  /** The daily pass: the same code as Run now. A failure waits for the next pass and keeps its plan. */
  async enforce(): Promise<{
    trash: { items: number; bytes: number };
    versions: { removed: number; bytes: number };
  }> {
    const empty = { trash: { items: 0, bytes: 0 }, versions: { removed: 0, bytes: 0 } };
    try {
      const r = await this.run();
      return { ...empty, trash: { items: r.removed, bytes: r.freed_bytes } };
    } catch (err) {
      log.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'the history limit could not be applied',
      );
      return empty;
    }
  }
}
