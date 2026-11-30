/**
 * ------------------------------------------------------------------
 *  Title    |  Export and import on a real Postgres
 *  Ref      |  0.2.0 rows EX1, QF14 item 4
 *  ID       |  core-test
 * ------------------------------------------------------------------
 *  Purpose  |  EX1's adapters (pgSettings, pgAutomations) and the real
 *           |  thread, notebook, branch, image and flow stores, driven
 *           |  through the portability service: seed one database,
 *           |  export, import into a second empty one, compare.
 *  How      |  Two migrated databases on the throwaway server
 *           |  (CORE_TEST_DATABASE_URL); skipped without one. Sources
 *           |  (Knowledge) and memory (git) stay faked: neither has a
 *           |  Postgres side.
 * ------------------------------------------------------------------
 */

import { mkdtemp, readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ensureOwner, type Owner } from '../../src/db/bootstrap';
import { migrate } from '../../src/db/migrate';
import { PgFlowStore } from '../../src/flows/store';
import { ImageStore, PgImageRows } from '../../src/images/store';
import { PgNotebookRepo } from '../../src/notebooks/repo';
import { flowsPort, pgAutomations, pgSettings } from '../../src/portability/adapters';
import { PortabilityService } from '../../src/portability/service';
import { PgSettings } from '../../src/settings';
import { PgBranchStore } from '../../src/threads/branches';
import { PgThreadRepo } from '../../src/threads/repo';
import { FakeMemory, FakeSources, finished } from './world';

const url = inject('pgUrl');
const SECRET = 'sk-live-THIS-MUST-NEVER-LEAVE';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const SUFFIX = Math.random().toString(36).slice(2, 8);

interface Side {
  sql: Sql;
  owner: Owner;
  threads: PgThreadRepo;
  notebooks: PgNotebookRepo;
  branches: PgBranchStore;
  images: ImageStore;
  flows: PgFlowStore;
  sources: FakeSources;
  memory: FakeMemory;
  service: PortabilityService;
  dir: string;
}

describe.skipIf(!url)('export and import on Postgres', () => {
  const admins: Sql[] = [];
  const dbs: string[] = [];
  let admin: Sql;
  let base: URL;

  async function side(name: string): Promise<Side> {
    const db = `ancile_coretest_ex1_${name}_${SUFFIX}`;
    await admin.unsafe(`create database ${db}`);
    dbs.push(db);
    const u = new URL(base);
    u.pathname = `/${db}`;
    const sql = postgres(u.toString(), { max: 4, onnotice: () => {} });
    admins.push(sql);
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    await sql.unsafe(
      readFileSync(fileURLToPath(new URL('../../../../infra/db/init.sql', import.meta.url)), 'utf8'),
    );
    await migrate(sql);
    const owner = await ensureOwner(sql);
    const dir = await mkdtemp(join(tmpdir(), 'ancile-ex1pg-'));
    const threads = new PgThreadRepo(sql);
    const notebooks = new PgNotebookRepo(sql);
    const branches = new PgBranchStore(sql);
    const images = new ImageStore(join(dir, 'images'), new PgImageRows(sql));
    const flows = new PgFlowStore(sql, owner.workspaceId);
    const sources = new FakeSources();
    const memory = new FakeMemory(() => new Set());
    const settings = new PgSettings(sql);
    const service = new PortabilityService({
      workspaceId: owner.workspaceId,
      notebooks,
      threads,
      branches,
      images,
      sources,
      memory,
      settings: pgSettings(sql, settings),
      flows: flowsPort({
        flows,
        notebookIds: async () => (await notebooks.list(owner.workspaceId)).map((n) => n.id),
      }),
      automations: pgAutomations(sql),
      isPrivate: async (id) =>
        (await sql<{ private: boolean }[]>`select private from core.notebooks where id = ${id}`)[0]
          ?.private === true,
      makePrivate: async (id) => void (await sql`update core.notebooks set private = true where id = ${id}`),
      exportsDir: join(dir, 'exports'),
    });
    return { sql, owner, threads, notebooks, branches, images, flows, sources, memory, service, dir };
  }

  beforeAll(async () => {
    base = new URL(url as string);
    admin = postgres(url as string, { max: 1, onnotice: () => {} });
  });
  afterAll(async () => {
    for (const s of admins) await s.end({ timeout: 5 });
    for (const db of dbs)
      await admin.unsafe(`drop database if exists ${db} with (force)`).catch(() => undefined);
    await admin.end({ timeout: 5 });
  });

  const msg = (
    id: string,
    thread: string,
    parent: string | null,
    role: 'user' | 'assistant',
    text: string,
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    thread_id: thread,
    parent_id: parent,
    role,
    parts: [{ type: 'text' as const, text }],
    status: 'complete' as const,
    trace_id: 'a'.repeat(32),
    created_at: `2026-11-0${1 + (id.length % 5)}T10:0${id.length % 10}:00.000Z`,
    provenance: { model_family: 'fake' },
    ...extra,
  });

  async function seed(a: Side) {
    const ws = a.owner.workspaceId;
    await a.notebooks.create({
      id: 'nb_a',
      workspace_id: ws,
      title: 'Design notes',
      description: 'Public work',
    });
    await a.notebooks.create({ id: 'nb_p', workspace_id: ws, title: 'Diary' });
    await a.sql`update core.notebooks set private = true where id = 'nb_p'`;
    await a.notebooks.createNote({
      id: 'note_1',
      notebook_id: 'nb_a',
      kind: 'human',
      title: 'Colours',
      content_md: 'Slate and a little gold.',
    });
    await a.threads.createThread({ id: 'thr_1', workspace_id: ws, title: 'Palette', notebook_id: 'nb_a' });
    const put = await a.images.put({ threadId: 'thr_1', bytes: PNG, source: 'attached', alt: 'swatch' });
    await a.threads.insertMessages([
      msg('m1', 'thr_1', null, 'user', 'Pick a palette'),
      msg('m2', 'thr_1', 'm1', 'assistant', 'Slate and gold', { model_id: 'fake-1' }),
      {
        ...msg('m3', 'thr_1', 'm2', 'user', 'Show it'),
        parts: [
          { type: 'text' as const, text: 'Show it' },
          {
            type: 'image' as const,
            url: `/api/v1/images/${put.id}`,
            mime: 'image/png',
            image_id: put.id,
            alt: 'swatch',
          },
        ],
      },
      msg('m4', 'thr_1', 'm3', 'assistant', 'Here it is'),
      msg('m5', 'thr_1', 'm3', 'assistant', 'A different take'),
    ]);
    await a.threads.patchThread('thr_1', { root_message_id: 'm1', active_head_id: 'm4' });
    await a.branches.create({
      id: 'br_1',
      thread_id: 'thr_1',
      name: 'Other take',
      color: 'jade',
      head_message_id: 'm5',
      fork_message_id: 'm3',
      created_by: 'user',
    });
    await a.branches.addSummary({
      id: 'sum_1',
      thread_id: 'thr_1',
      upto_message_id: 'm2',
      kind: 'tldr',
      content: 'Palette chosen',
      tokens: 4,
      model_id: 'fake-1',
    });
    await a.threads.createThread({
      id: 'thr_p',
      workspace_id: ws,
      title: 'Private chat',
      notebook_id: 'nb_p',
    });
    await a.threads.insertMessages([msg('p1', 'thr_p', null, 'user', 'Nobody sees this')]);
    await a.threads.patchThread('thr_p', { root_message_id: 'p1', active_head_id: 'p1' });
    await a.threads.setFields(ws, 'thr_1', { tags: ['design'] });

    await a.sql`insert into core.settings (key, value) values ('ui.density', ${a.sql.json('dense')})`;
    await a.sql`insert into core.settings (key, value) values ('provider.api_key', ${a.sql.json(SECRET)})`;
    await a.sql`insert into core.settings (key, value) values ('permissions.preset', ${a.sql.json('open')})`;
    await a.flows.create({
      name: 'Route cheap',
      description: '',
      scope: 'notebook',
      scope_ref: 'nb_a',
      graph: { nodes: [], edges: [] },
      active: true,
    } as never);
    await a.flows.create({
      name: 'Workspace flow',
      description: '',
      scope: 'workspace',
      scope_ref: null,
      graph: { nodes: [], edges: [] },
      active: true,
    } as never);
    await a.sql`insert into core.automations (id, kind, origin, title, cron, config, enabled)
      values ('auto_1', 'ask', 'user', 'Morning brief', '0 8 * * *', ${a.sql.json({ prompt: 'hi' })}, true)`;
    a.sources.seed({
      id: 'src_t',
      kind: 'text',
      title: 'Pasted',
      uri: null,
      mime: 'text/markdown',
      bytes: 6,
      tags: [],
      notebooks: [{ id: 'nb_a', context_level: 'full' }],
      body: 'Pasted',
    });
  }

  const run = async (s: Side, o: Parameters<PortabilityService['startExport']>[0]) => {
    const j = s.service.startExport(o);
    const done = await finished(s.service, j.id);
    expect(done.status, JSON.stringify(done.error)).toBe('done');
    return done;
  };
  const load = async (s: Side, path: string) => {
    const j = s.service.startImport({ path });
    return finished(s.service, j.id);
  };

  const counts = async (s: Side) => ({
    notebooks: Number((await s.sql`select count(*) from core.notebooks`)[0]?.count),
    notes: Number((await s.sql`select count(*) from core.notes`)[0]?.count),
    threads: Number((await s.sql`select count(*) from core.threads`)[0]?.count),
    messages: Number((await s.sql`select count(*) from core.messages`)[0]?.count),
    branches: Number((await s.sql`select count(*) from core.branches`)[0]?.count),
    flows: Number((await s.sql`select count(*) from core.flows`)[0]?.count),
    automations: Number((await s.sql`select count(*) from core.automations where origin = 'user'`)[0]?.count),
    images: Number((await s.sql`select count(*) from core.images`)[0]?.count),
    settings: Number((await s.sql`select count(*) from core.settings`)[0]?.count),
  });

  it('round trips a seeded database into an empty one, with no secrets and automations off', async () => {
    const a = await side('a');
    await seed(a);
    const out = await run(a, { scope: { kind: 'workspace' }, include_private: false });
    for (const f of await readdir(out.path as string, { recursive: true })) {
      const abs = join(out.path as string, f);
      if ((await stat(abs)).isFile()) expect((await readFile(abs)).includes(SECRET)).toBe(false);
    }

    const b = await side('b');
    const inn = await load(b, out.path as string);
    expect(inn.status, JSON.stringify(inn.error ?? inn.skipped)).toBe('done');

    expect(await b.notebooks.get('nb_a')).toMatchObject({
      title: 'Design notes',
      description: 'Public work',
    });
    expect(await b.notebooks.get('nb_p')).toBeUndefined();
    expect(await b.threads.getThread('thr_1')).toMatchObject({
      title: 'Palette',
      notebook_id: 'nb_a',
      active_head_id: 'm4',
      root_message_id: 'm1',
      tags: ['design'],
    });
    expect(await b.threads.getThread('thr_p')).toBeUndefined();
    const msgs = await b.threads.messages('thr_1');
    expect(msgs.map((m) => m.id).sort()).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
    expect(msgs.find((m) => m.id === 'm2')).toMatchObject({ parent_id: 'm1', model_id: 'fake-1' });
    expect((await b.branches.list('thr_1')).map((x) => x.name)).toEqual(['Other take']);
    expect((await b.branches.summaries('thr_1')).map((x) => x.content)).toEqual(['Palette chosen']);
    const imgs = await b.images.forThread('thr_1');
    expect(imgs).toHaveLength(1);
    expect(JSON.stringify(msgs.find((m) => m.id === 'm3')?.parts)).toContain(imgs[0]?.id);
    expect((await b.notebooks.notes('nb_a')).map((n) => [n.title, n.content_md])).toEqual([
      ['Colours', 'Slate and a little gold.'],
    ]);
    // Settings: kept, except secrets and permissions. Flows and automations arrive off.
    expect((await b.sql`select key from core.settings order by key`).map((r) => r.key)).toEqual([
      'ui.density',
    ]);
    expect((await b.sql`select value from core.settings where key = 'ui.density'`)[0]?.value).toBe('dense');
    const autos =
      await b.sql`select id, title, cron, config, enabled from core.automations where origin = 'user'`;
    expect(autos).toHaveLength(1);
    expect(autos[0]).toMatchObject({
      id: 'auto_1',
      title: 'Morning brief',
      cron: '0 8 * * *',
      enabled: false,
    });
    expect(autos[0]?.config).toEqual({ prompt: 'hi' });
    expect(
      (await b.sql`select name, active from core.flows order by name`).map((f) => [f.name, f.active]),
    ).toEqual([
      ['Route cheap', false],
      ['Workspace flow', false],
    ]);
    expect([...b.sources.all.values()].map((s) => s.title)).toEqual(['Pasted']);
  });

  it('importing the same export again duplicates nothing', async () => {
    const a = await side('c');
    await seed(a);
    const out = await run(a, { scope: { kind: 'workspace' }, include_private: false });
    const b = await side('d');
    await load(b, out.path as string);
    const before = await counts(b);
    const sources = b.sources.all.size;
    const second = await load(b, out.path as string);
    expect(second.status, JSON.stringify(second.error)).toBe('done');
    expect(await counts(b)).toEqual(before);
    expect(b.sources.all.size).toBe(sources);
  });

  it('leaves a private notebook out by default and brings it back private when included', async () => {
    const a = await side('e');
    await seed(a);
    const without = await run(a, { scope: { kind: 'workspace' }, include_private: false });
    expect(without.left_out.map((l) => l.what).join('|')).toMatch(/1 private notebook/);
    const withIt = await run(a, { scope: { kind: 'workspace' }, include_private: true });

    const b = await side('f');
    const inn = await load(b, withIt.path as string);
    expect(inn.status, JSON.stringify(inn.error)).toBe('done');
    const nb = await b.sql`select private from core.notebooks where id = 'nb_p'`;
    expect(nb[0]?.private).toBe(true);
    expect(await b.threads.getThread('thr_p')).toBeDefined();
  });
});
