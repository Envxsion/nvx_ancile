/**
 * Fakes for the Recently deleted tests: a Knowledge that holds deleted sources and answers the
 * routes Core uses (list, restore, purge, link), and a builder that wires the service over the
 * memory repos with every outside effect recorded.
 */
import { AncileError, type DeletedSource } from '@nvx/contracts';
import type { DismissedFolder } from '../../src/claudecode/store';
import { MemoryEventBus } from '../../src/events/bus';
import type { KnowledgeClient } from '../../src/knowledge/client';
import { MemoryTombstoneStore } from '../../src/knowledge/integrity';
import { MemoryLinkStore } from '../../src/links/store';
import { MemoryNotebookRepo } from '../../src/notebooks/repo';
import type { ProRemoval, ProTrashEvent } from '../../src/pro/types';
import { MemorySettings } from '../../src/settings';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { RecentlyDeleted, type TrashServiceDeps } from '../../src/trash/service';
import { ThreadBackedScopes } from '../notebooks/delete-fakes';

export const WS = 'wsp_trash';

export const knowledgeDown = () =>
  new AncileError({
    code: 'knowledge.unavailable',
    title: 'The knowledge service is not answering',
    hint: 'Check Health.',
    status: 503,
    errorClass: 'transient',
    retryable: true,
  });

/** Knowledge as far as Recently deleted can tell: deleted sources, their links, and what Core asked of it. */
export class FakeKnowledge {
  deleted = new Map<string, DeletedSource>();
  live = new Set<string>();
  links: { notebook_id: string; source_id: string; context_level: string }[] = [];
  calls: string[] = [];
  down = false;
  /** Sources a restore finds already purged (404). */
  missing = new Set<string>();

  addDeleted(s: Partial<DeletedSource> & { id: string }) {
    this.deleted.set(s.id, {
      title: s.id,
      kind: 'text',
      deleted_at: '2026-10-10T00:00:00.000Z',
      deleted_reason: 'deleted',
      links: [],
      bytes: 100,
      ...s,
    });
  }

  private guard(path: string) {
    this.calls.push(path);
    if (this.down) throw knowledgeDown();
  }

  client: KnowledgeClient = {
    get: async <T>(path: string) => {
      this.guard(`GET ${path}`);
      if (path.startsWith('/sources/deleted')) return [...this.deleted.values()] as T;
      throw new Error(`unexpected GET ${path}`);
    },
    post: async <T>(path: string, body?: unknown) => {
      this.guard(`POST ${path}`);
      const restore = /^\/sources\/([^/]+)\/restore$/.exec(path);
      if (restore) {
        const id = decodeURIComponent(restore[1] as string);
        const s = this.deleted.get(id);
        if (!s || this.missing.has(id))
          throw new AncileError({
            code: 'request.not_found',
            title: 'Gone',
            hint: 'Refresh.',
            status: 404,
            errorClass: 'permanent',
          });
        const want = new Set((body as { notebook_ids: string[] }).notebook_ids);
        const linked = s.links.filter((l) => want.has(l.notebook_id)).map((l) => l.notebook_id);
        for (const l of s.links.filter((x) => want.has(x.notebook_id)))
          this.links.push({ notebook_id: l.notebook_id, source_id: id, context_level: l.context_level });
        this.deleted.delete(id);
        this.live.add(id);
        return { id, linked } as T;
      }
      if (path === '/sources/purge') {
        const ids = (body as { ids: string[] }).ids.filter((i) => this.deleted.has(i));
        for (const i of ids) this.deleted.delete(i);
        return { purged: ids, folders_left: 0 } as T;
      }
      throw new Error(`unexpected POST ${path}`);
    },
    put: async <T>(path: string, body?: unknown) => {
      this.guard(`PUT ${path}`);
      const m = /^\/notebooks\/([^/]+)\/sources\/([^/]+)$/.exec(path);
      if (!m) throw new Error(`unexpected PUT ${path}`);
      this.links.push({
        notebook_id: m[1] as string,
        source_id: m[2] as string,
        context_level: (body as { context_level?: string })?.context_level ?? 'full',
      });
      return {} as T;
    },
    patch: async () => {
      throw new Error('unexpected PATCH');
    },
    del: async (p) => {
      this.guard(`DELETE ${p}`);
    },
    stream: async () => {
      throw new Error('unexpected stream');
    },
  };
}

export interface Built {
  svc: RecentlyDeleted;
  notebooks: MemoryNotebookRepo;
  threads: MemoryThreadRepo;
  scopes: ThreadBackedScopes;
  links: MemoryLinkStore;
  kn: FakeKnowledge;
  tombstones: MemoryTombstoneStore;
  settings: MemorySettings;
  bus: MemoryEventBus;
  /** Clock the service reads; tests move it. */
  clock: { now: Date };
  /** Threads a run is answering in. */
  busy: Set<string>;
  /** Whether any run is active (the daily pass waits). */
  anyRun: { active: boolean };
  removed: ProRemoval[];
  restored: ProTrashEvent[];
  retention: { days: number | null | 'throw' };
  folders: { restored: { id: string; folders: DismissedFolder[] }[]; taken: number };
  flows: { id: string; reattached: { id: string; active: boolean }[] }[];
  resumed: string[];
  afterPurge: string[];
}

export function build(over: Partial<TrashServiceDeps> = {}): Built {
  const threads = new MemoryThreadRepo();
  const notebooks = new MemoryNotebookRepo();
  const scopes = new ThreadBackedScopes(threads, notebooks);
  const links = new MemoryLinkStore();
  notebooks.wire({ threads, scopes, links });
  const kn = new FakeKnowledge();
  const tombstones = new MemoryTombstoneStore();
  const settings = new MemorySettings();
  const bus = new MemoryEventBus();
  const clock = { now: new Date('2026-10-22T12:00:00.000Z') };
  const busy = new Set<string>();
  const anyRun = { active: false };
  const removed: ProRemoval[] = [];
  const restored: ProTrashEvent[] = [];
  const retention: Built['retention'] = { days: null };
  const folders: Built['folders'] = { restored: [], taken: 0 };
  const flows: Built['flows'] = [];
  const resumed: string[] = [];
  const afterPurge: string[] = [];
  const svc = new RecentlyDeleted({
    workspaceId: WS,
    notebooks,
    threads,
    kn: kn.client,
    tombstones,
    scopes,
    settings,
    runs: {
      activeForThread: async (id) => (busy.has(id) ? [{} as never] : []),
      withStatus: async (s) => (anyRun.active && s === 'running' ? [{} as never] : []),
    },
    flowStore: {
      reattach: async (id, fl) => {
        flows.push({ id, reattached: fl });
        return fl.length;
      },
    },
    claudeCode: {
      restoreNotebook: async (id, f) => {
        folders.restored.push({ id, folders: f });
        return { restored: f.length - folders.taken, taken: folders.taken };
      },
    },
    automations: {
      resumeFor: async (t) => {
        resumed.push(t);
        return 1;
      },
    },
    bus,
    pro: {
      removed: (e) => void removed.push(e),
      restored: (e) => void restored.push(e),
      retentionDays: () => {
        if (retention.days === 'throw') throw new Error('pro is down');
        return retention.days;
      },
    },
    afterThreadPurge: async (id) => void afterPurge.push(id),
    now: () => clock.now,
    ...over,
  });
  return {
    svc,
    notebooks,
    threads,
    scopes,
    links,
    kn,
    tombstones,
    settings,
    bus,
    clock,
    busy,
    anyRun,
    removed,
    restored,
    retention,
    folders,
    flows,
    resumed,
    afterPurge,
  };
}

export const daysAgo = (clock: { now: Date }, n: number) =>
  new Date(clock.now.getTime() - n * 86_400_000).toISOString();
