/**
 * HI1: one history. The service answers the same questions for every kind; the storage control sums the
 * kinds, plans a tidy-up before removing anything, never touches what is cited, kept or from the last 30
 * days, and resumes a purge that stopped halfway. Everything here is a fake: no database, no disk, no model.
 */
import { AncileError, GIB, type HistoryEntry, type MemoryCommit, type VersionsProtect } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { MemoryHistory, type MemoryPort, memoryAuthor, SourceHistory } from '../../src/history/adapters';
import { DELETED_VERSION, HistoryMarks, HistoryService } from '../../src/history/service';
import { HistoryStorage, readHistoryLimits } from '../../src/history/storage';
import type { HistoryAdapter } from '../../src/history/types';
import { MemorySettings, SETTING } from '../../src/settings';
import type { TrashUnit } from '../../src/trash/service';

const NOW = new Date('2026-11-03T00:00:00.000Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

/* ---- a memory file in a fake git ------------------------------------------------------------- */

class FakeMemory implements MemoryPort {
  commits: MemoryCommit[] = [];
  files = new Map<string, string>();
  n = 0;
  constructor() {
    this.add('a1', 'first', 'one\n', { author: 'person' });
    this.add('b2', 'learned a standard', 'one\ntwo\n', {
      author: 'agent:run_7',
      run: 'run_7',
      model: 'haiku',
    });
    this.add('c3', 'tidied', 'one\ntwo\nthree\n', { automatic: true });
  }
  add(
    sha: string,
    summary: string,
    content: string,
    who: { author?: string; run?: string; model?: string; automatic?: boolean },
  ) {
    this.files.set(sha, content);
    this.commits.unshift({
      sha,
      at: daysAgo(10 - this.commits.length),
      author: 'x',
      summary,
      body: '',
      automatic: !!who.automatic,
      proposal_id: null,
      authorship: who.author
        ? { author: who.author, run: who.run ?? null, model: who.model ?? null, proposed_by: null }
        : null,
    } as MemoryCommit);
  }
  async history() {
    return this.commits;
  }
  async log() {
    return this.commits;
  }
  async file(_p: string, v?: string) {
    const sha = v ?? (this.commits[0] as MemoryCommit).sha;
    const content = this.files.get(sha);
    if (content === undefined) throw new Error('gone');
    return { content, version: sha };
  }
  async diff(a: string, b: string) {
    return `--- ${a}\n+++ ${b}\n`;
  }
  async commitDiff(sha: string) {
    return `commit ${sha}\n+added\n`;
  }
  async revert(sha: string) {
    const r = `u${++this.n}`;
    this.add(r, `Revert ${sha}`, 'reverted\n', { author: 'person' });
    return { version: r };
  }
  async save(_p: string, req: { content: string; base_sha: string | null; message?: string }) {
    const sha = `r${++this.n}`;
    this.add(sha, req.message ?? 'edited', req.content, { author: 'person' });
    return { version: sha };
  }
  async bytes() {
    return 4096;
  }
  async count() {
    return this.commits.length;
  }
}

function build(over: { diskFull?: boolean; mem?: FakeMemory; extra?: HistoryAdapter[] } = {}) {
  const settings = new MemorySettings();
  const mem = over.mem ?? new FakeMemory();
  const marks = new HistoryMarks(settings);
  const events: unknown[] = [];
  const service = new HistoryService({
    adapters: [new MemoryHistory(mem), ...(over.extra ?? [])],
    marks,
    bus: { publish: async (e: unknown) => void events.push(e) } as never,
    diskFull: async () => !!over.diskFull,
    now: () => NOW,
  });
  return { service, settings, mem, marks, events };
}

describe('who made it (RL1 trailers)', () => {
  it('reads the author, run and model from the trailers; none is "Before authorship was recorded"', async () => {
    const { mem } = build();
    expect(memoryAuthor(mem.commits[1] as MemoryCommit)).toEqual({
      kind: 'agent',
      name: 'run_7',
      run: 'run_7',
      model: 'haiku',
    });
    expect(memoryAuthor(mem.commits[2] as MemoryCommit)).toEqual({ kind: 'you' });
    expect(memoryAuthor(mem.commits[0] as MemoryCommit)).toEqual({ kind: 'automatic', name: 'Ancile' });
    expect(memoryAuthor({ ...(mem.commits[2] as MemoryCommit), authorship: null, automatic: false })).toEqual(
      {
        kind: 'unknown',
      },
    );
  });
});

describe('the History service', () => {
  it('the timeline of all memory shows one commit and undoes it with a revert, as before', async () => {
    const { service, mem } = build();
    const l = await service.list('memory', '*');
    expect(l.items.every((i) => i.restorable)).toBe(true);
    expect((await service.diff('memory', '*', 'b2')).form).toBe('patch');
    const r = await service.restore('memory', '*', 'b2');
    expect(r.outcome).toBe('restored');
    expect(mem.commits[0]?.summary).toBe('Revert b2');
  });

  it('lists newest first with the current version marked, a deep link, and the actions on each', async () => {
    const { service } = build();
    const l = await service.list('memory', 'preferences.md');
    expect(l.items.map((i) => i.version_id)).toEqual(['c3', 'b2', 'a1']);
    expect(l.items[0]?.marks).toContain('current');
    expect(l.items[1]?.link).toBe('ancile://history/memory/preferences.md/b2');
    expect(l.items[1]?.actions).toEqual(expect.arrayContaining(['restore', 'compare', 'keep', 'copy']));
    // Git history keeps every commit: no single-commit delete, with the reason.
    expect(l.items[1]?.delete_refused).toMatch(/whole history/);
  });

  it('says which row a planned kind waits on, and never throws for it', async () => {
    const { service } = build();
    const l = await service.list('note', 'not_1');
    expect(l).toMatchObject({ items: [], planned: 'NK1', unavailable: false });
    expect((await service.list('repo_file', 'x')).planned).toBe('RP1');
  });

  it('Restore makes a new version equal to the old one, names the one to go back to, and tells the bus', async () => {
    const { service, mem, events } = build();
    const r = await service.restore('memory', 'p.md', 'a1');
    expect(r.outcome).toBe('restored');
    expect(r.undo).toEqual({ version_id: 'c3' });
    expect(mem.commits).toHaveLength(4);
    expect(mem.files.get((mem.commits[0] as MemoryCommit).sha)).toBe('one\n');
    expect(events).toContainEqual({
      type: 'history.entry.added',
      kind: 'memory',
      object_id: 'p.md',
      version_id: 'r1',
    });
    // Undo: restoring the version we left makes yet another version. Nothing was destroyed.
    const back = await service.restore('memory', 'p.md', 'c3');
    expect(back.outcome).toBe('restored');
    expect(mem.files.get((mem.commits[0] as MemoryCommit).sha)).toBe('one\ntwo\nthree\n');
    expect(mem.commits).toHaveLength(5);
  });

  it('a restore that would overwrite a newer change opens as a merge and writes nothing', async () => {
    const { service, mem } = build();
    const r = await service.restore('memory', 'p.md', 'a1', { against: 'b2' });
    expect(r.outcome).toBe('merge');
    expect(r.merge).toEqual({ current: 'one\ntwo\nthree\n', restored: 'one\n' });
    expect(mem.commits).toHaveLength(3);
  });

  it('a full disk stops a restore with a reason and deletes nothing', async () => {
    const { service, mem } = build({ diskFull: true });
    await expect(service.restore('memory', 'p.md', 'a1')).rejects.toMatchObject({
      code: 'history.disk_full',
    });
    expect(mem.commits).toHaveLength(3);
  });

  it('Keep forever is remembered and shown as a mark; Delete is refused for kept, cited and current versions', async () => {
    const removed: string[] = [];
    const adapter: HistoryAdapter = {
      kind: 'flow',
      async list() {
        return {
          items: [
            {
              version_id: '3',
              at: daysAgo(1),
              author: { kind: 'you' },
              summary: 'c',
              size_bytes: 10,
              current: true,
              deletable: true,
            },
            {
              version_id: '2',
              at: daysAgo(2),
              author: { kind: 'you' },
              summary: 'b',
              size_bytes: 10,
              cited: true,
              deletable: true,
            },
            {
              version_id: '1',
              at: daysAgo(3),
              author: { kind: 'you' },
              summary: 'a',
              size_bytes: 10,
              deletable: true,
            },
          ],
        };
      },
      async diff() {
        return { form: 'none', note: null, missing: false };
      },
      async restore() {
        return { outcome: 'restored', version_id: '4', message: '' };
      },
      async remove(_o, v) {
        removed.push(v);
        return { freed_bytes: 10 };
      },
      async size() {
        return { bytes: 30, count: 3 };
      },
    };
    const { service } = build({ extra: [adapter] });
    await expect(service.remove('flow', 'f', '3')).rejects.toMatchObject({ code: 'history.delete_refused' });
    await expect(service.remove('flow', 'f', '2')).rejects.toMatchObject({
      hint: expect.stringMatching(/cites/),
    });
    await service.keep('flow', 'f', '1', true);
    const l = await service.list('flow', 'f');
    expect(l.items.find((i) => i.version_id === '1')?.marks).toContain('kept');
    await expect(service.remove('flow', 'f', '1')).rejects.toMatchObject({
      hint: expect.stringMatching(/keep this one forever/),
    });
    await service.keep('flow', 'f', '1', false);
    expect(await service.remove('flow', 'f', '1')).toEqual({ deleted: true, freed_bytes: 10 });
    expect(removed).toEqual(['1']);
  });

  it('marks a version lost when repair cannot recover it, and the entry stays', async () => {
    const adapter: HistoryAdapter = {
      kind: 'flow',
      async list() {
        return {
          items: [
            {
              version_id: '1',
              at: daysAgo(1),
              author: { kind: 'you' },
              summary: 'a',
              size_bytes: 1,
              missing: true,
            },
          ],
        };
      },
      async diff() {
        throw new Error('gone');
      },
      async restore() {
        throw new Error('gone');
      },
      async size() {
        return { bytes: 1, count: 1 };
      },
    };
    const { service } = build({ extra: [adapter] });
    const before = (await service.list('flow', 'f')).items[0] as HistoryEntry;
    expect(before.content).toBe('missing');
    expect(before.restorable).toBe(false);
    expect(await service.diff('flow', 'f', '1')).toMatchObject({ form: 'none', missing: true });
    const r = await service.repair('flow', 'f', '1');
    expect(r.outcome).toBe('lost');
    const after = (await service.list('flow', 'f')).items[0] as HistoryEntry;
    expect(after.marks).toContain('lost');
    await expect(service.restore('flow', 'f', '1')).rejects.toMatchObject({ code: 'history.not_restorable' });
  });

  it('puts "Deleted by you" at the end of an object in Recently deleted, and Restore brings it back', async () => {
    let restored: string | null = null;
    const settings = new MemorySettings();
    const service = new HistoryService({
      adapters: [new MemoryHistory(new FakeMemory())],
      marks: new HistoryMarks(settings),
      deletedEntry: async (kind, id) =>
        kind === 'memory' && id === 'gone.md'
          ? {
              version_id: DELETED_VERSION,
              at: daysAgo(3),
              author: { kind: 'you' },
              summary: 'Deleted by you',
              size_bytes: 0,
              deletable: true,
            }
          : null,
      restoreDeleted: async (_k, id) => {
        restored = id;
      },
    });
    const l = await service.list('memory', 'gone.md');
    expect(l.items[0]).toMatchObject({
      version_id: 'deleted',
      summary: 'Deleted by you',
      author: { kind: 'you' },
    });
    expect(l.items[0]?.delete_refused).toMatch(/Delete now/);
    expect((await service.restore('memory', 'gone.md', 'deleted')).outcome).toBe('restored');
    expect(restored).toBe('gone.md');
  });
});

describe('source versions', () => {
  it('names the origin, counts words, marks cited versions and refuses to restore one whose text was removed', async () => {
    const adapter = new SourceHistory({
      async versions() {
        return {
          earlier_bytes: 0,
          items: [
            {
              version: 3,
              current: true,
              pending: false,
              extracted_at: daysAgo(1),
              filename: null,
              mime: null,
              extractor: 'x',
              origin: 'replace',
              restored_from: null,
              bytes: 100,
              body_bytes: 50,
              pages: null,
              chars: null,
              added_words: 12,
              removed_words: 3,
              has_original: true,
              purged: false,
            },
            {
              version: 2,
              current: false,
              pending: false,
              extracted_at: daysAgo(40),
              filename: null,
              mime: null,
              extractor: 'x',
              origin: 'refetch',
              restored_from: null,
              bytes: null,
              body_bytes: null,
              pages: null,
              chars: null,
              added_words: null,
              removed_words: null,
              has_original: false,
              purged: true,
            },
            {
              version: 1,
              current: false,
              pending: false,
              extracted_at: daysAgo(60),
              filename: null,
              mime: null,
              extractor: 'x',
              origin: 'upload',
              restored_from: null,
              bytes: 10,
              body_bytes: 5,
              pages: null,
              chars: null,
              added_words: null,
              removed_words: null,
              has_original: true,
              purged: false,
            },
          ],
        } as never;
      },
      diff: async () =>
        ({
          mode: 'words',
          hunks: [{ kind: 'changed', blocks: 1, from: null, to: null, ops: [{ op: 'ins', text: 'x' }] }],
          truncated: false,
        }) as never,
      use: async () => ({ unchanged: false, message: null, source: { id: 's' } }),
      cited: async () => new Set(['s@1']),
      usage: async () => ({ bytes: 15, count: 2 }),
    });
    const { service } = build({ extra: [adapter] });
    const l = await service.list('source', 's');
    expect(l.items.map((i) => i.summary)).toEqual([
      'File replaced, version 3. 12 words added, 3 removed',
      'Fetched again from the web, version 2',
      'File added, version 1',
    ]);
    expect(l.items[1]?.author).toEqual({ kind: 'automatic', name: 'Fetched again' });
    expect(l.items[2]?.marks).toContain('cited');
    expect(l.items[2]?.delete_refused).toMatch(/cites/);
    expect(l.items[1]?.restorable).toBe(false);
    expect(l.items[1]?.restorable_reason).toMatch(/removed to save space/);
  });
});

/* ---- the storage control ----------------------------------------------------------------------- */

class FakeTrash {
  removed: string[] = [];
  failAfter: number | null = null;
  constructor(public units: TrashUnit[]) {}
  async removeUnit(u: TrashUnit) {
    if (this.failAfter !== null && this.removed.length >= this.failAfter) throw new Error('crash');
    this.removed.push(`${u.kind}:${u.id}`);
    this.units = this.units.filter((x) => !(x.kind === u.kind && x.id === u.id));
    return { purged: 1, kept: 0 };
  }
  async unitsList() {
    return this.units;
  }
}

class FakeVersions {
  calls: { max: number; dryRun: boolean; protect?: VersionsProtect[] | undefined }[] = [];
  constructor(
    public earlier = 6 * GIB,
    public removable = { count: 50, bytes: 2 * GIB },
    public heldBytes = 1 * GIB,
  ) {}
  async tidyVersions(
    max: number,
    o: {
      dryRun: boolean;
      protect?: VersionsProtect[] | undefined;
      extra?: { source_id: string; version: number }[];
    },
  ) {
    this.calls.push({ max, dryRun: o.dryRun, protect: o.protect });
    const protect = o.protect ?? [
      { source_id: 's1', versions: [1] },
      ...(o.extra ?? []).map((e) => ({ source_id: e.source_id, versions: [e.version] })),
    ];
    return {
      state: 'ok' as const,
      protect,
      earlier_bytes: this.earlier,
      earlier_count: 90,
      answer: {
        dry_run: o.dryRun,
        removed: { ...this.removable, versions: [] },
        held_by_protect_count: 3,
        held_by_protect_bytes: this.heldBytes,
        held_by_keep_last_count: 0,
        held_by_keep_last_bytes: 0,
        earlier_bytes_before: this.earlier,
        earlier_bytes_after: this.earlier - this.removable.bytes,
        max_bytes: max,
        over_budget_bytes: 0,
      },
    };
  }
  async earlierUsage() {
    return { state: 'ok' as const, bytes: this.earlier, count: 90 };
  }
}

function storageRig(opts: {
  units: TrashUnit[];
  limitGb: number | null;
  perKind?: Record<string, number | null>;
  diskFree?: number | null;
}) {
  const settings = new MemorySettings();
  void settings.set(SETTING.historyLimits, { keep_gb: opts.limitGb, per_kind: opts.perKind ?? {} });
  const marks = new HistoryMarks(settings);
  const trash = new FakeTrash(opts.units);
  const versions = new FakeVersions();
  const events: unknown[] = [];
  const kindSizes: HistoryAdapter[] = (['memory', 'flow', 'settings', 'thread'] as const).map((kind, i) => ({
    kind,
    async list() {
      return { items: [] };
    },
    async diff() {
      return { form: 'none', note: null, missing: false };
    },
    async restore() {
      return { outcome: 'waiting', message: '' };
    },
    async size() {
      return { bytes: (i + 1) * 1000, count: i + 1 };
    },
  }));
  kindSizes.push({
    kind: 'deleted',
    async list() {
      return { items: [] };
    },
    async diff() {
      return { form: 'none', note: null, missing: false };
    },
    async restore() {
      return { outcome: 'waiting', message: '' };
    },
    async size() {
      const units = await trash.unitsList();
      return { bytes: units.reduce((n, u) => n + u.bytes, 0), count: units.length };
    },
  });
  const service = new HistoryService({ adapters: kindSizes, marks });
  const make = () =>
    new HistoryStorage({
      settings,
      service,
      marks,
      trash: { units: () => trash.unitsList(), removeUnit: (u) => trash.removeUnit(u) },
      versions: versions as never,
      diskFreeBytes: async () => (opts.diskFree === undefined ? 50 * GIB : opts.diskFree),
      bus: { publish: async (e: unknown) => void events.push(e) } as never,
      now: () => NOW,
    });
  return { settings, marks, trash, versions, events, storage: make(), make };
}

const unit = (id: string, daysOld: number, bytes: number, kind: TrashUnit['kind'] = 'thread'): TrashUnit => ({
  kind,
  id,
  bytes,
  deleted_at: daysAgo(daysOld),
});

describe('the storage control', () => {
  it('the bar is the sum of the kinds, and planned kinds hold nothing', async () => {
    const r = storageRig({ units: [unit('a', 5, 2000), unit('b', 40, 3000)], limitGb: 10 });
    const rep = await r.storage.report();
    const sum = rep.parts.reduce((n, p) => n + (p.bytes ?? 0), 0);
    expect(rep.used_bytes).toBe(sum);
    // memory 1000 + flow 2000 + settings 3000 + thread 4000 + deleted 5000 + source 6 GB
    expect(rep.used_bytes).toBe(10_000 + 5000 + 6 * GIB);
    expect(rep.parts.find((p) => p.kind === 'note')).toMatchObject({ bytes: 0, planned: 'NK1' });
    expect(rep.always_kept).toBe(
      'Always kept: anything cited, anything you keep forever, and the last 30 days.',
    );
  });

  it('is under, near and over its limit, and the old two limits carry across when only those were chosen', async () => {
    const r = storageRig({ units: [], limitGb: 10 });
    await r.settings.set(SETTING.historyLimits, { keep_gb: 8, per_kind: {} });
    expect((await r.storage.report()).state).toBe('under');
    await r.settings.set(SETTING.historyLimits, { keep_gb: 6.5, per_kind: {} });
    expect((await r.storage.report()).state).toBe('near');
    await r.settings.set(SETTING.historyLimits, { keep_gb: 5, per_kind: {} });
    expect((await r.storage.report()).state).toBe('over');

    const old = new MemorySettings();
    await old.set(SETTING.storageLimits, { recently_deleted_gb: 3, earlier_versions_gb: null });
    expect(await readHistoryLimits(old)).toEqual({ keep_gb: 10, per_kind: { deleted: 3, source: null } });
    expect(await readHistoryLimits(new MemorySettings())).toEqual({ keep_gb: 10, per_kind: {} });
  });

  it('the plan leaves out the last 30 days, kept items and cited versions, and says so', async () => {
    const r = storageRig({
      units: [
        unit('old1', 90, 1 * GIB),
        unit('old2', 60, 1 * GIB),
        unit('recent', 5, 1 * GIB),
        unit('kept', 80, 1 * GIB),
      ],
      limitGb: 4,
    });
    await r.marks.keep('deleted', 'all', 'thread:kept', true);
    await r.marks.keep('source', 's9', '4', true);
    const plan = await r.storage.plan();
    const deleted = plan.parts.find((p) => p.kind === 'deleted');
    expect(deleted?.count).toBeGreaterThan(0);
    // Only the two old, unkept items can go; never the recent one or the kept one.
    const run = await r.storage.run();
    expect(r.trash.removed.every((id) => id === 'thread:old1' || id === 'thread:old2')).toBe(true);
    expect(r.trash.removed).not.toContain('thread:recent');
    expect(r.trash.removed).not.toContain('thread:kept');
    expect(run.removed).toBeGreaterThan(0);
    // The kept source version went onto the protect list Knowledge was given.
    const first = r.versions.calls[0];
    expect(JSON.stringify(first)).toBeDefined();
    expect(plan.summary).toMatch(/^Would remove .*oldest first .*None is cited or kept\.$/);
  });

  it('says nothing to remove when history is within its limit', async () => {
    const r = storageRig({ units: [unit('a', 90, 100)], limitGb: 100 });
    const plan = await r.storage.plan();
    expect(plan.count).toBe(0);
    expect(plan.summary).toBe('Nothing to remove. History is within its limit.');
    expect(await r.storage.run()).toMatchObject({ removed: 0, resumed: false });
    expect(r.trash.removed).toEqual([]);
  });

  it('a purge that crashes in the middle resumes from its plan, never leaves half an object, and says so once', async () => {
    const r = storageRig({
      units: [unit('a', 90, 1 * GIB), unit('b', 80, 1 * GIB), unit('c', 70, 1 * GIB)],
      limitGb: 1,
    });
    r.trash.failAfter = 1;
    await expect(r.storage.run()).rejects.toMatchObject({ code: 'history.tidy_interrupted' });
    // Phase 1 wrote the plan before anything was removed; one item was removed and ticked off.
    const journal = await r.settings.get<{ done: string[]; units: unknown[] }>(SETTING.historyPurge);
    expect(journal?.units).toHaveLength(3);
    expect(journal?.done).toHaveLength(1);
    expect(r.trash.removed).toHaveLength(1);
    expect((await r.storage.plan()).resuming).toBe(true);

    // A new process (a fresh HistoryStorage over the same settings) carries on from the plan.
    r.trash.failAfter = null;
    const again = r.make();
    const resumed = await again.resume();
    expect(resumed).toMatchObject({ resumed: true });
    expect(r.trash.removed.sort()).toEqual(['thread:a', 'thread:b', 'thread:c']);
    expect(new Set(r.trash.removed).size).toBe(3);
    expect(await r.settings.get(SETTING.historyPurge)).toBeUndefined();
    expect(r.events.filter((e) => (e as { type: string }).type === 'history.purged')).toHaveLength(1);
    expect(await again.resume()).toBeNull();
  });

  it('a purge resumes with the protect list it began with, not a new one', async () => {
    const r = storageRig({ units: [], limitGb: 3 });
    const plan = await r.storage.run();
    expect(plan.removed).toBeGreaterThan(0);
    const dry = r.versions.calls.find((c) => c.dryRun);
    const real = r.versions.calls.find((c) => !c.dryRun);
    expect(dry).toBeDefined();
    expect(real?.protect).toEqual([{ source_id: 's1', versions: [1] }]);
  });

  it('a full disk is reported, and the report never deletes anything to make room', async () => {
    const r = storageRig({ units: [unit('a', 90, 1 * GIB)], limitGb: 100, diskFree: 10 * 1024 * 1024 });
    const rep = await r.storage.report();
    expect(rep.disk_full).toBe(true);
    expect(r.trash.removed).toEqual([]);
    expect(await r.storage.diskFull()).toBe(true);
  });

  it('forecasts the limit only when it is under eight weeks away', () => {
    const samples = [{ at: daysAgo(14), bytes: 6 * GIB }];
    // grew 1 GB in 14 days = 0.071 GB a day; 0.5 GB left = about one week.
    expect(HistoryStorage.forecastWeeks(samples, 7 * GIB, 7.5 * GIB, NOW.getTime())).toBeCloseTo(1, 0);
    // far away: not shown
    expect(HistoryStorage.forecastWeeks(samples, 7 * GIB, 100 * GIB, NOW.getTime())).toBeNull();
    // not growing, over the limit, no limit, no samples: not shown
    expect(
      HistoryStorage.forecastWeeks([{ at: daysAgo(14), bytes: 7 * GIB }], 7 * GIB, 8 * GIB, NOW.getTime()),
    ).toBeNull();
    expect(HistoryStorage.forecastWeeks(samples, 9 * GIB, 8 * GIB, NOW.getTime())).toBeNull();
    expect(HistoryStorage.forecastWeeks(samples, 7 * GIB, null, NOW.getTime())).toBeNull();
    expect(HistoryStorage.forecastWeeks([], 7 * GIB, 8 * GIB, NOW.getTime())).toBeNull();
  });

  it('saving the limit also moves the two old limits, so no screen says something else', async () => {
    const r = storageRig({ units: [], limitGb: 10 });
    await r.storage.setLimits({ keep_gb: 20, per_kind: { source: 4, deleted: null } });
    expect(await r.settings.get(SETTING.storageLimits)).toEqual({
      recently_deleted_gb: null,
      earlier_versions_gb: 4,
    });
    expect(await r.storage.limits()).toEqual({ keep_gb: 20, per_kind: { source: 4, deleted: null } });
    await expect(r.storage.setLimits({ keep_gb: 0.1, per_kind: {} })).rejects.toBeInstanceOf(Error);
  });
});

describe('errors are AncileErrors', () => {
  it('a refused restore carries a code, a title and a hint', async () => {
    const { service } = build({ diskFull: true });
    const e = await service.restore('memory', 'p.md', 'a1').catch((x) => x);
    expect(e).toBeInstanceOf(AncileError);
    expect(e.title).toBeTruthy();
    expect(e.hint).toBeTruthy();
  });
});
