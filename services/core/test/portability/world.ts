/**
 * ------------------------------------------------------------------
 *  Title    |  Test world for export and import
 *  Ref      |  0.2.0 row EX1
 *  ID       |  core-test
 * ------------------------------------------------------------------
 *  Purpose  |  Two empty workspaces made of Core's own in-memory
 *           |  repositories plus in-memory ports (sources, memory,
 *           |  settings, flows, automations), so the whole round trip
 *           |  runs without Postgres, Knowledge or git.
 * ------------------------------------------------------------------
 */

import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { ImageStore, MemoryImageRows } from '../../src/images/store';
import { MemoryNotebookRepo } from '../../src/notebooks/repo';
import type {
  AutomationItem,
  AutomationPort,
  FlowItem,
  FlowPort,
  MemoryPort,
  SettingsPort,
  SourceInfo,
  SourcePort,
} from '../../src/portability/ports';
import { PortabilityService } from '../../src/portability/service';
import { MemoryBranchStore } from '../../src/threads/branches';
import { MemoryThreadRepo } from '../../src/threads/repo';

export const WS = 'wsp_test';

export interface FakeSource extends SourceInfo {
  body: Buffer | string | null;
}

export class FakeSources implements SourcePort {
  readonly all = new Map<string, FakeSource>();
  private n = 0;
  async list(ids: string[] | null) {
    return [...this.all.values()].filter(
      (s) => ids === null || s.notebooks.some((nb) => ids.includes(nb.id)),
    );
  }
  async original(id: string) {
    const s = this.all.get(id);
    if (s?.kind !== 'file' || s.body === null) return null;
    return { name: s.title, body: Readable.from([Buffer.from(s.body as Buffer)]) };
  }
  async text(id: string) {
    const s = this.all.get(id);
    return s && typeof s.body === 'string' ? s.body : null;
  }
  private put(s: Omit<FakeSource, 'id'>) {
    const id = `src_${++this.n}`;
    this.all.set(id, { ...s, id });
    return id;
  }
  async addFile(f: {
    path: string;
    name: string;
    title: string;
    mime: string | null;
    notebookIds: string[];
  }) {
    const body = await readFile(f.path);
    return this.put({
      kind: 'file',
      title: f.title,
      uri: f.name,
      mime: f.mime,
      bytes: body.length,
      tags: [],
      notebooks: f.notebookIds.map((id) => ({ id, context_level: 'full' })),
      body,
    });
  }
  async addText(t: { title: string; text: string; notebookIds: string[] }) {
    return this.put({
      kind: 'text',
      title: t.title,
      uri: null,
      mime: 'text/markdown',
      bytes: Buffer.byteLength(t.text),
      tags: [],
      notebooks: t.notebookIds.map((id) => ({ id, context_level: 'full' })),
      body: t.text,
    });
  }
  async addUrl(u: { title: string; url: string; notebookIds: string[] }) {
    return this.put({
      kind: 'url',
      title: u.title,
      uri: u.url,
      mime: null,
      bytes: null,
      tags: [],
      notebooks: u.notebookIds.map((id) => ({ id, context_level: 'full' })),
      body: null,
    });
  }
  seed(s: Omit<FakeSource, 'id'> & { id: string }) {
    this.all.set(s.id, s);
  }
}

export class FakeMemory implements MemoryPort {
  readonly files_ = new Map<string, { content: string; notebook_id: string | null }>();
  readonly proposals: { text: string; filename: string; target: unknown }[] = [];
  constructor(private readonly privateIds: () => Set<string>) {}
  async files(o: { notebookId: string | null; includePrivate: boolean }) {
    return [...this.files_.entries()]
      .filter(([, f]) => (o.notebookId ? f.notebook_id === o.notebookId : true))
      .filter(([, f]) => o.includePrivate || !f.notebook_id || !this.privateIds().has(f.notebook_id))
      .map(([path, f]) => ({ path, ...f }));
  }
  async propose(o: { text: string; filename: string; target: unknown }) {
    this.proposals.push(o);
    return { proposed: o.text.split('\n').filter((l) => l.startsWith('- ')).length };
  }
}

export class FakeSettings implements SettingsPort {
  readonly m = new Map<string, unknown>();
  async all() {
    return [...this.m.entries()].map(([key, value]) => ({ key, value }));
  }
  async has(key: string) {
    return this.m.has(key);
  }
  async set(key: string, value: unknown) {
    this.m.set(key, value);
  }
}

export class FakeFlows implements FlowPort {
  readonly all: FlowItem[] = [];
  async list(ids: string[] | null) {
    return this.all.filter((f) => ids === null || (f.scope_ref !== null && ids.includes(f.scope_ref)));
  }
  async add(f: Omit<FlowItem, 'id'>) {
    if (this.all.some((x) => x.name === f.name && x.scope_ref === f.scope_ref)) return false;
    this.all.push({ ...f, id: `flow_${this.all.length + 1}` });
    return true;
  }
}

export class FakeAutomations implements AutomationPort {
  readonly all = new Map<string, AutomationItem & { enabled: boolean }>();
  async list() {
    return [...this.all.values()];
  }
  async add(a: AutomationItem) {
    if (this.all.has(a.id)) return false;
    this.all.set(a.id, { ...a, enabled: false });
    return true;
  }
}

export async function world(
  over: { batch?: number; statfs?: (p: string) => Promise<{ bavail: number; bsize: number }> } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'ancile-ex1-'));
  const threads = new MemoryThreadRepo();
  const notebooks = new MemoryNotebookRepo();
  const branches = new MemoryBranchStore();
  const images = new ImageStore(join(dir, 'images'), new MemoryImageRows());
  const sources = new FakeSources();
  const priv = new Set<string>();
  const memory = new FakeMemory(() => priv);
  const settings = new FakeSettings();
  const flows = new FakeFlows();
  const automations = new FakeAutomations();
  const calls = { messagesByIds: [] as number[], whole: 0 };
  const watched = new Proxy(threads, {
    get(t, k) {
      if (k === 'messagesByIds')
        return async (id: string, ids: string[]) => {
          calls.messagesByIds.push(ids.length);
          return t.messagesByIds(id, ids);
        };
      if (k === 'messages')
        return async (id: string) => {
          calls.whole += 1;
          return t.messages(id);
        };
      const v = Reflect.get(t, k) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  }) as MemoryThreadRepo;
  const service = new PortabilityService({
    workspaceId: WS,
    notebooks,
    threads: watched,
    branches,
    images,
    sources,
    memory,
    settings,
    flows,
    automations,
    isPrivate: async (id) => priv.has(id),
    makePrivate: async (id) => void priv.add(id),
    exportsDir: join(dir, 'exports'),
    batch: over.batch ?? 100,
    ...(over.statfs && { statfs: over.statfs }),
  });
  return {
    dir,
    threads,
    notebooks,
    branches,
    images,
    sources,
    priv,
    memory,
    settings,
    flows,
    automations,
    service,
    calls,
  };
}

export type World = Awaited<ReturnType<typeof world>>;

/**
 * Wait until the job leaves "running". The wait is a deadline, not a count of short sleeps: 400 sleeps of 5 ms made a 2 s
 * wall budget (a Windows timer rounds 5 ms up to about 16), which a slow shared runner passed or failed by its speed.
 * It returns the moment the job is done, so a long deadline costs a fast machine nothing; a job that hangs still fails
 * here, inside the test's own time limit, with this message.
 */
export async function finished(svc: PortabilityService, id: string) {
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    const j = svc.get(id);
    if (j.status !== 'running') return j;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('the job did not finish within 30 seconds');
}
