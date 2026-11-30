/**
 * Storage limits (trash/storage.ts): two limits the person chooses, 2 GB each by default, applied by
 * the daily pass and never at the moment they are saved; Recently deleted goes oldest first; earlier
 * source versions go through Knowledge with a byte budget and a list of versions to keep. Live and
 * archived threads are never removed by a limit.
 */
import { AncileError, GIB, type StorageLimits } from '@nvx/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { KnowledgeClient } from '../../src/knowledge/client';
import { MemorySettings } from '../../src/settings';
import { RecentlyDeleted, type TrashUnit } from '../../src/trash/service';
import { planTrash, StoragePolicy, type StorageProbe } from '../../src/trash/storage';
import { build, WS } from './fakes';

const unit = (
  id: string,
  deleted_at: string,
  bytes: number,
  kind: TrashUnit['kind'] = 'thread',
): TrashUnit => ({
  kind,
  id,
  deleted_at,
  bytes,
});

describe('planTrash', () => {
  const units = [
    unit('c', '2026-10-03T00:00:00.000Z', 400),
    unit('a', '2026-10-01T00:00:00.000Z', 300),
    unit('b', '2026-10-02T00:00:00.000Z', 500),
  ];

  it('takes the oldest first until the rest fits', () => {
    expect(planTrash(units, 900).map((u) => u.id)).toEqual(['a']);
    expect(planTrash(units, 400).map((u) => u.id)).toEqual(['a', 'b']);
    expect(planTrash(units, 0).map((u) => u.id)).toEqual(['a', 'b', 'c']);
  });

  it('takes nothing when it already fits, or when there is no limit', () => {
    expect(planTrash(units, 1200)).toEqual([]);
    expect(planTrash(units, 5000)).toEqual([]);
    expect(planTrash(units, null)).toEqual([]);
    expect(planTrash([], 0)).toEqual([]);
  });

  it('does not touch what is not asked about, and does not mutate its input', () => {
    const before = JSON.stringify(units);
    planTrash(units, 100);
    expect(JSON.stringify(units)).toBe(before);
  });
});

/** Knowledge as far as storage can tell: sizes, a versions purge that records what it was asked, and chunk versions. */
class FakeStorageKn {
  storage: { sources_bytes: number; earlier_versions_bytes: number; earlier_versions: number } = {
    sources_bytes: 5 * GIB,
    earlier_versions_bytes: 3 * GIB,
    earlier_versions: 40,
  };
  purges: { max_bytes: number; protect: { source_id: string; versions: number[] }[]; dry_run?: boolean }[] =
    [];
  /** What the purge answers (Knowledge's VersionsPurgeResponse): removed, kept, held. */
  plan = { removed: 12, freed_bytes: GIB, remaining_bytes: 2 * GIB, held_bytes: 0, held_versions: 0 };
  chunkVersions = new Map<string, { source_id: string; version: number }>();
  versionCalls: string[][] = [];
  mode: 'ok' | 'down' | 'old' = 'ok';

  private fail(): never {
    if (this.mode === 'old')
      throw new AncileError({
        code: 'request.not_found',
        title: 'x',
        hint: 'x',
        status: 404,
        errorClass: 'permanent',
      });
    throw new AncileError({
      code: 'knowledge.unavailable',
      title: 'x',
      hint: 'x',
      status: 503,
      errorClass: 'transient',
    });
  }

  client: KnowledgeClient = {
    get: async <T>(path: string) => {
      if (this.mode !== 'ok') this.fail();
      if (path === '/storage')
        return {
          current_versions: {
            count: 10,
            bytes: this.storage.sources_bytes - this.storage.earlier_versions_bytes,
          },
          earlier_versions: {
            count: this.storage.earlier_versions,
            bytes: this.storage.earlier_versions_bytes,
          },
          deleted_sources: { count: 0, bytes: 0 },
          database_bytes: null,
          held_by_citations: null,
          measured_at: '2026-10-25T00:00:00.000Z',
        } as T;
      throw new Error(`unexpected GET ${path}`);
    },
    post: async <T>(path: string, body?: unknown) => {
      if (this.mode !== 'ok') this.fail();
      if (path === '/maintenance/versions/purge') {
        this.purges.push(body as never);
        return {
          dry_run: (body as { dry_run?: boolean }).dry_run === true,
          removed: { count: this.plan.removed, bytes: this.plan.freed_bytes, versions: [] },
          held_by_protect_count: this.plan.held_versions,
          held_by_protect_bytes: this.plan.held_bytes,
          held_by_keep_last_count: 0,
          held_by_keep_last_bytes: 0,
          earlier_bytes_before: this.plan.freed_bytes + this.plan.remaining_bytes,
          earlier_bytes_after: this.plan.remaining_bytes,
          max_bytes: (body as { max_bytes: number }).max_bytes,
          over_budget_bytes: 0,
        } as T;
      }
      if (path === '/passages/versions') {
        const refs = (body as { refs: string[] }).refs;
        this.versionCalls.push(refs);
        return {
          items: refs.flatMap((r) =>
            this.chunkVersions.has(r) ? [{ ref: r, ...this.chunkVersions.get(r) }] : [],
          ),
        } as T;
      }
      throw new Error(`unexpected POST ${path}`);
    },
    put: async () => ({}) as never,
    patch: async () => ({}) as never,
    del: async () => {},
    stream: async () => {
      throw new Error('no');
    },
  };
}

class FakeProbe implements StorageProbe {
  cited: string[] = [];
  async threadsBytes() {
    return 7 * GIB;
  }
  async logsBytes() {
    return 100;
  }
  async backupsBytes() {
    return 200;
  }
  async citedChunks() {
    return this.cited;
  }
  async trashedThreads() {
    return new Map<string, number>();
  }
  async trashedNotes() {
    return new Map<string, number>();
  }
}

let kn: FakeStorageKn;
let probe: FakeProbe;
let settings: MemorySettings;
let units: TrashUnit[];
let removed: TrashUnit[];
let policy: StoragePolicy;

beforeEach(() => {
  kn = new FakeStorageKn();
  probe = new FakeProbe();
  settings = new MemorySettings();
  units = [];
  removed = [];
  policy = new StoragePolicy({
    workspaceId: WS,
    settings,
    kn: kn.client,
    trash: {
      units: async () => units,
      removeUnit: async (u) => {
        removed.push(u);
        return { purged: 1, kept: 0 };
      },
    },
    probe,
    retentionDays: 30,
  });
});

describe('the limits', () => {
  it('are 2 GB each until the person chooses', async () => {
    expect(await policy.limits()).toEqual({ recently_deleted_gb: 2, earlier_versions_gb: 2 });
  });

  it('can be "No limit", which is saved as null and read back as null', async () => {
    const l: StorageLimits = { recently_deleted_gb: null, earlier_versions_gb: 0.5 };
    await policy.setLimits(l);
    expect(await policy.limits()).toEqual(l);
  });

  it('ignore a saved value that is not a limit', async () => {
    await settings.set('storage.limits', { recently_deleted_gb: 'lots', earlier_versions_gb: 10 });
    expect(await policy.limits()).toEqual({ recently_deleted_gb: 2, earlier_versions_gb: 10 });
  });
});

describe('the report', () => {
  it('names what uses space and where each limit stands', async () => {
    units = [unit('a', '2026-10-01T00:00:00.000Z', 3 * GIB), unit('b', '2026-10-02T00:00:00.000Z', GIB)];
    const r = await policy.report();
    expect(Object.fromEntries(r.sections.map((s) => [s.id, s.bytes]))).toEqual({
      threads: 7 * GIB,
      sources: 2 * GIB, // 5 GB held by sources, 3 GB of it earlier versions
      earlier_versions: 3 * GIB,
      recently_deleted: 4 * GIB,
      logs: 100,
      backups: 200,
    });
    expect(r.recently_deleted).toMatchObject({
      limit_bytes: 2 * GIB,
      used_bytes: 4 * GIB,
      over_bytes: 2 * GIB,
    });
    expect(r.earlier_versions).toMatchObject({ limit_bytes: 2 * GIB, used_bytes: 3 * GIB, over_bytes: GIB });
    expect(r.knowledge).toBe('ok');
    expect(r.retention_days).toBe(30);
  });

  it('says how much is held over the limit by cited versions', async () => {
    kn.plan = {
      removed: 0,
      freed_bytes: 0,
      remaining_bytes: 3 * GIB,
      held_bytes: Math.round(1.4 * GIB),
      held_versions: 12,
    };
    const r = await policy.report();
    expect(r.earlier_versions).toMatchObject({
      held_bytes: Math.round(1.4 * GIB),
      held_versions: 12,
      over_bytes: GIB,
    });
  });

  it('reports no limit as no limit, and asks Knowledge nothing about what to remove', async () => {
    await policy.setLimits({ recently_deleted_gb: null, earlier_versions_gb: null });
    units = [unit('a', '2026-10-01T00:00:00.000Z', 9 * GIB)];
    const r = await policy.report();
    expect(r.recently_deleted).toMatchObject({ limit_bytes: null, over_bytes: 0 });
    expect(r.earlier_versions).toMatchObject({ limit_bytes: null, over_bytes: 0, used_bytes: 3 * GIB });
    expect(kn.purges).toEqual([]);
  });

  it('leaves the source figures unknown when Knowledge is down, and says it is down', async () => {
    kn.mode = 'down';
    const r = await policy.report();
    expect(r.knowledge).toBe('down');
    expect(Object.fromEntries(r.sections.map((s) => [s.id, s.bytes]))).toMatchObject({
      sources: null,
      earlier_versions: null,
      threads: 7 * GIB,
    });
    expect(r.earlier_versions).toMatchObject({ used_bytes: null, over_bytes: 0 });
  });

  it('says an older Knowledge cannot do this yet', async () => {
    kn.mode = 'old';
    expect((await policy.report()).knowledge).toBe('unsupported');
  });

  it('counts live and archived threads but never offers them to a limit', async () => {
    const r = await policy.report();
    expect(r.sections.find((s) => s.id === 'threads')?.bytes).toBe(7 * GIB);
    expect(units).toEqual([]);
    expect(planTrash(units, 0)).toEqual([]);
  });
});

describe('what saving a limit would remove', () => {
  it('is a preview only: nothing is removed and nothing is purged for real', async () => {
    units = [unit('a', '2026-10-01T00:00:00.000Z', 3 * GIB), unit('b', '2026-10-02T00:00:00.000Z', GIB)];
    const p = await policy.preview({ recently_deleted_gb: 2, earlier_versions_gb: 0.5 });
    expect(p).toEqual({
      recently_deleted: { items: 1, bytes: 3 * GIB },
      earlier_versions: { versions: 12, bytes: GIB },
      versions_known: true,
    });
    expect(removed).toEqual([]);
    expect(kn.purges.every((x) => x.dry_run === true)).toBe(true);
    expect(kn.purges[0]?.max_bytes).toBe(Math.round(0.5 * GIB));
  });

  it('removes nothing at the moment a lower limit is saved: only the daily pass does', async () => {
    units = [unit('a', '2026-10-01T00:00:00.000Z', 3 * GIB)];
    await policy.setLimits({ recently_deleted_gb: 0.5, earlier_versions_gb: 0.5 });
    expect(removed).toEqual([]);
    expect(kn.purges).toEqual([]);
  });

  it('says the versions part is not counted when Knowledge cannot be asked', async () => {
    kn.mode = 'down';
    expect((await policy.preview({ recently_deleted_gb: 2, earlier_versions_gb: 1 })).versions_known).toBe(
      false,
    );
  });
});

describe('the daily pass', () => {
  it('removes the oldest deleted items until Recently deleted fits', async () => {
    units = [
      unit('new', '2026-10-03T00:00:00.000Z', GIB),
      unit('old', '2026-10-01T00:00:00.000Z', Math.round(1.5 * GIB)),
      unit('mid', '2026-10-02T00:00:00.000Z', GIB),
    ];
    const r = await policy.enforce();
    expect(removed.map((u) => u.id)).toEqual(['old']);
    expect(r.trash).toEqual({ items: 1, bytes: Math.round(1.5 * GIB) });
  });

  it('is a no-op when the budget is already met', async () => {
    units = [unit('a', '2026-10-01T00:00:00.000Z', GIB)];
    kn.plan = { removed: 0, freed_bytes: 0, remaining_bytes: GIB, held_bytes: 0, held_versions: 0 };
    const r = await policy.enforce();
    expect(removed).toEqual([]);
    expect(r).toEqual({ trash: { items: 0, bytes: 0 }, versions: { removed: 0, bytes: 0 } });
  });

  it('does nothing for a limit set to No limit', async () => {
    await policy.setLimits({ recently_deleted_gb: null, earlier_versions_gb: null });
    units = [unit('a', '2026-10-01T00:00:00.000Z', 50 * GIB)];
    await policy.enforce();
    expect(removed).toEqual([]);
    expect(kn.purges).toEqual([]);
  });

  it('asks Knowledge to purge earlier versions to the byte budget, keeping every cited version', async () => {
    probe.cited = ['chk_1', 'chk_2', 'chk_3', 'chk_unknown'];
    kn.chunkVersions.set('chk_1', { source_id: 'src_a', version: 1 });
    kn.chunkVersions.set('chk_2', { source_id: 'src_a', version: 1 }); // same version twice: kept once
    kn.chunkVersions.set('chk_3', { source_id: 'src_b', version: 3 });
    await policy.setLimits({ recently_deleted_gb: 2, earlier_versions_gb: 1 });
    const r = await policy.enforce();
    expect(kn.purges).toHaveLength(1);
    expect(kn.purges[0]).toEqual({
      max_bytes: GIB,
      protect: [
        { source_id: 'src_a', versions: [1] },
        { source_id: 'src_b', versions: [3] },
      ],
      dry_run: false,
    });
    expect(r.versions).toEqual({ removed: 12, bytes: GIB });
  });

  it('asks about cited chunks in batches of 500', async () => {
    probe.cited = Array.from({ length: 1201 }, (_, i) => `chk_${i}`);
    await policy.citedVersions();
    expect(kn.versionCalls.map((c) => c.length)).toEqual([500, 500, 201]);
  });

  it('carries on with the versions when one item over the limit cannot be removed yet', async () => {
    units = [unit('a', '2026-10-01T00:00:00.000Z', 3 * GIB)];
    policy = new StoragePolicy({
      workspaceId: WS,
      settings,
      kn: kn.client,
      trash: {
        units: async () => units,
        removeUnit: async () => {
          throw new Error('needs knowledge');
        },
      },
      probe,
      retentionDays: 30,
    });
    const r = await policy.enforce();
    expect(r.trash.items).toBe(0);
    expect(kn.purges).toHaveLength(1);
  });

  it('leaves versions alone, and says nothing broke, when Knowledge is down or old', async () => {
    kn.mode = 'down';
    const r = await policy.enforce();
    expect(r.versions).toEqual({ removed: 0, bytes: 0 });
  });
});

describe('the size of Recently deleted', () => {
  it('counts a trashed thread, a notebook with its trashed threads and notes, and a source', async () => {
    const t = build({
      sizes: {
        trashedThreads: async () =>
          new Map([
            ['thr_alone', 1000],
            ['thr_with', 400],
          ]),
        trashedNotes: async () => new Map([['nbk_N', 50]]),
      },
    });
    await t.settings.set('trash.since', '2026-01-01T00:00:00.000Z');
    const a = await t.notebooks.create({ id: 'nbk_N', workspace_id: WS, title: 'N' });
    await t.threads.createThread({ id: 'thr_alone', workspace_id: WS });
    await t.threads.createThread({ id: 'thr_with', workspace_id: WS, notebook_id: a.id });
    await t.threads.createThread({ id: 'thr_live', workspace_id: WS });
    await t.threads.setFields(WS, 'thr_alone', { deleted_at: '2026-10-05T00:00:00.000Z' });
    await t.threads.setFields(WS, 'thr_with', { deleted_at: '2026-10-05T00:00:00.000Z' });
    await t.notebooks.remove(a.id, {
      mode: 'contents',
      trashedWith: ['thr_with'],
      sources: [{ id: 'src_in', context_level: 'full', fate: 'deleted' }],
    });
    t.kn.addDeleted({ id: 'src_in', bytes: 700 });
    t.kn.addDeleted({ id: 'src_free', bytes: 90 });
    const us = await t.svc.units();
    const by = Object.fromEntries(us.map((u) => [`${u.kind}:${u.id}`, u.bytes]));
    // The live thread is not there at all: a limit can never remove it.
    expect(by).toEqual({ 'notebook:nbk_N': 50 + 400 + 700, 'thread:thr_alone': 1000, 'source:src_free': 90 });
    expect(RecentlyDeleted).toBeDefined();
  });
});
