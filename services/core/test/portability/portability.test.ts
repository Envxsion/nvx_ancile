/**
 * EX1: export everything (or one notebook) to open formats and read it back.
 * A fixture workspace is exported, imported into an empty one and compared; the
 * same export is imported twice; private notebooks and secrets stay out; a
 * tampered, newer or foreign folder is refused or reported; a large thread is
 * never held whole; Cancel and a full disk leave nothing behind.
 */
import { appendFile, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AncileError, PortabilityJob } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { mboxEntry, mboxMessages, readFrontMatter } from '../../src/portability/format';
import { finished, type World, WS, world } from './world';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const SECRET = 'sk-live-THIS-MUST-NEVER-LEAVE';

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

async function seed(w: World) {
  await w.notebooks.create({
    id: 'nb_a',
    workspace_id: WS,
    title: 'Design notes',
    description: 'Public work',
  });
  await w.notebooks.create({ id: 'nb_p', workspace_id: WS, title: 'Diary' });
  w.priv.add('nb_p');
  await w.notebooks.createNote({
    id: 'note_1',
    notebook_id: 'nb_a',
    kind: 'human',
    title: 'Colours',
    content_md: 'Slate and a little gold.',
  });
  await w.notebooks.createNote({
    id: 'note_p',
    notebook_id: 'nb_p',
    kind: 'human',
    title: 'Secret thoughts',
    content_md: 'Dear diary',
  });

  // A thread with a branch and an image.
  await w.threads.createThread({ id: 'thr_1', workspace_id: WS, title: 'Palette', notebook_id: 'nb_a' });
  const put = await w.images.put({ threadId: 'thr_1', bytes: PNG, source: 'attached', alt: 'swatch' });
  await w.threads.insertMessages([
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
  await w.threads.patchThread('thr_1', { root_message_id: 'm1', active_head_id: 'm4' });
  await w.branches.create({
    id: 'br_1',
    thread_id: 'thr_1',
    name: 'Other take',
    color: 'jade',
    head_message_id: 'm5',
    fork_message_id: 'm3',
    created_by: 'user',
  });
  await w.branches.addSummary({
    id: 'sum_1',
    thread_id: 'thr_1',
    upto_message_id: 'm2',
    kind: 'tldr',
    content: 'Palette chosen',
    tokens: 4,
    model_id: 'fake-1',
  });

  // An unfiled thread, and one in the private notebook.
  await w.threads.createThread({ id: 'thr_2', workspace_id: WS, title: 'Loose end', notebook_id: null });
  await w.threads.insertMessages([msg('n1', 'thr_2', null, 'user', 'Anything')]);
  await w.threads.patchThread('thr_2', { root_message_id: 'n1', active_head_id: 'n1' });
  await w.threads.createThread({ id: 'thr_p', workspace_id: WS, title: 'Private chat', notebook_id: 'nb_p' });
  await w.threads.insertMessages([msg('p1', 'thr_p', null, 'user', 'Nobody sees this')]);
  await w.threads.patchThread('thr_p', { root_message_id: 'p1', active_head_id: 'p1' });
  await w.threads.setFields(WS, 'thr_1', { tags: ['design'] });

  // Sources: a file, text, a link, and mail whose body has a line that starts with "From ".
  const eml = 'From: ana@example.com\r\nSubject: Hello\r\n\r\nline one\r\nFrom the top\r\n>From quoted\r\n';
  w.sources.seed({
    id: 'src_f',
    kind: 'file',
    title: 'brief.pdf',
    uri: 'brief.pdf',
    mime: 'application/pdf',
    bytes: 5,
    tags: ['x'],
    notebooks: [{ id: 'nb_a', context_level: 'full' }],
    body: Buffer.from('%PDF-'),
  });
  w.sources.seed({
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
  w.sources.seed({
    id: 'src_u',
    kind: 'url',
    title: 'A page',
    uri: 'https://example.com/page',
    mime: null,
    bytes: null,
    tags: [],
    notebooks: [{ id: 'nb_a', context_level: 'full' }],
    body: null,
  });
  w.sources.seed({
    id: 'src_m',
    kind: 'file',
    title: 'hello.eml',
    uri: 'hello.eml',
    mime: 'message/rfc822',
    bytes: eml.length,
    tags: [],
    notebooks: [{ id: 'nb_a', context_level: 'full' }],
    body: Buffer.from(eml, 'latin1'),
  });
  w.sources.seed({
    id: 'src_p',
    kind: 'text',
    title: 'Diary page',
    uri: null,
    mime: 'text/markdown',
    bytes: 5,
    tags: [],
    notebooks: [{ id: 'nb_p', context_level: 'full' }],
    body: 'diary',
  });

  w.memory.files_.set('PROJECTS/design-notes.md', {
    content: '# Design notes\n\n- Prefers slate and gold\n- Writes in British English\n',
    notebook_id: 'nb_a',
  });
  w.memory.files_.set('PROJECTS/diary.md', { content: '- Private fact\n', notebook_id: 'nb_p' });
  w.memory.files_.set('USER.md', { content: '- Name is Ana\n', notebook_id: null });

  w.settings.m.set('ui.density', 'dense');
  w.settings.m.set('provider.api_key', SECRET);
  w.settings.m.set('models.custom', [{ id: 'x', headers: { authorization: SECRET } }]);
  w.settings.m.set('permissions.preset', 'open');
  w.flows.all.push({
    id: 'flow_1',
    name: 'Route cheap',
    description: '',
    scope: 'notebook',
    scope_ref: 'nb_a',
    graph: { nodes: [], edges: [] },
  });
  w.flows.all.push({
    id: 'flow_2',
    name: 'Workspace flow',
    description: '',
    scope: 'workspace',
    scope_ref: null,
    graph: { nodes: [], edges: [] },
  });
  await w.automations.add({
    id: 'auto_1',
    kind: 'ask',
    title: 'Morning brief',
    cron: '0 8 * * *',
    config: { prompt: 'hi' },
  });
}

async function exportAll(w: World, include_private = false) {
  const j = w.service.startExport({ scope: { kind: 'workspace' }, include_private });
  const done = await finished(w.service, j.id);
  expect(done.status, JSON.stringify(done.error)).toBe('done');
  return done;
}

async function importInto(target: World, path: string, into?: string) {
  const j = target.service.startImport({ path, ...(into && { into_notebook_id: into }) });
  return finished(target.service, j.id);
}

const threadIds = async (w: World) =>
  (await w.threads.statesOf(WS, ['thr_1', 'thr_2', 'thr_p'])).map((t) => t.id).sort();

describe('round trip', () => {
  it('exports a workspace and imports it into an empty one with the same content and no secrets', async () => {
    const a = await world();
    await seed(a);
    const out = await exportAll(a);
    expect(out.counts).toMatchObject({
      notebooks: 1,
      threads: 2,
      messages: 6,
      branches: 1,
      notes: 1,
      images: 1,
      flows: 2,
      automations: 1,
    });
    expect(out.left_out.map((l) => l.what).join('|')).toMatch(/1 private notebook/);
    expect(out.left_out.map((l) => l.what).join('|')).toMatch(/hold a key or token/);

    // Nothing secret is anywhere in the folder.
    const all = await readdir(out.path as string, { recursive: true });
    for (const f of all) {
      const abs = join(out.path as string, f);
      if ((await stat(abs)).isFile()) expect((await readFile(abs)).includes(SECRET)).toBe(false);
    }

    const b = await world();
    const inn = await importInto(b, out.path as string);
    expect(inn.status, JSON.stringify(inn.error ?? inn.skipped)).toBe('done');
    expect(inn.skipped.map((s) => s.what).join('|')).toMatch(/permission and privacy setting/);

    expect(await b.notebooks.get('nb_a')).toMatchObject({
      title: 'Design notes',
      description: 'Public work',
    });
    expect(await b.notebooks.get('nb_p')).toBeUndefined();
    expect(await threadIds(b)).toEqual(['thr_1', 'thr_2']);
    const thr = await b.threads.getThread('thr_1');
    expect(thr).toMatchObject({
      title: 'Palette',
      notebook_id: 'nb_a',
      active_head_id: 'm4',
      root_message_id: 'm1',
      tags: ['design'],
    });
    const msgs = await b.threads.messages('thr_1');
    expect(msgs.map((m) => m.id).sort()).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
    expect(msgs.find((m) => m.id === 'm2')).toMatchObject({
      parent_id: 'm1',
      model_id: 'fake-1',
      provenance: { model_family: 'fake' },
    });
    expect((await b.branches.list('thr_1')).map((x) => x.name)).toEqual(['Other take']);
    expect((await b.branches.summaries('thr_1')).map((x) => x.content)).toEqual(['Palette chosen']);
    // The image came with its thread and the message names the new image.
    const imgs = await b.images.forThread('thr_1');
    expect(imgs).toHaveLength(1);
    expect(JSON.stringify(msgs.find((m) => m.id === 'm3')?.parts)).toContain(imgs[0]?.id);
    expect((await b.notebooks.notes('nb_a')).map((n) => [n.id, n.title, n.content_md])).toEqual([
      ['note_1', 'Colours', 'Slate and a little gold.'],
    ]);

    // Sources: file, text, link and mail (the mail's "From " lines survived).
    const kinds = [...b.sources.all.values()].map((s) => `${s.kind}:${s.title}`).sort();
    expect(kinds).toEqual(['file:brief.pdf', 'file:hello.eml', 'text:Pasted', 'url:A page']);
    expect(b.sources.all.size).toBe(4);
    const mail = [...b.sources.all.values()].find((s) => s.title === 'hello.eml');
    expect(Buffer.from(mail?.body as Buffer).toString('latin1')).toBe(
      'From: ana@example.com\r\nSubject: Hello\r\n\r\nline one\r\nFrom the top\r\n>From quoted\r\n',
    );
    expect([...b.sources.all.values()].every((s) => s.notebooks.every((n) => n.id === 'nb_a'))).toBe(true);

    // Settings: kept, except secrets and permissions. Automations arrive switched off.
    expect(b.settings.m.get('ui.density')).toBe('dense');
    expect([...b.settings.m.keys()].sort()).toEqual(['ui.density']);
    expect(b.automations.all.get('auto_1')).toMatchObject({ enabled: false, title: 'Morning brief' });
    expect(b.flows.all.map((f) => f.name).sort()).toEqual(['Route cheap', 'Workspace flow']);

    // Memory only ever becomes proposals.
    expect(b.memory.proposals.map((p) => p.filename).sort()).toEqual(['USER.md', 'design-notes.md']);
    expect(b.memory.proposals.find((p) => p.filename === 'design-notes.md')?.target).toEqual({
      kind: 'notebook',
      notebook_id: 'nb_a',
    });
  });

  it('writes thread Markdown with front matter, the branch you were on and a relative image link', async () => {
    const a = await world();
    await seed(a);
    const out = await exportAll(a);
    const dir = join(out.path as string, 'notebooks', 'design-notes', 'threads', 'thr_1');
    const { fields, body } = readFrontMatter(await readFile(join(dir, 'thread.md'), 'utf8'));
    expect(fields).toMatchObject({ id: 'thr_1', title: 'Palette', notebook: 'design-notes', messages: 5 });
    expect(body).toContain('Slate and gold');
    expect(body).toContain('Here it is');
    expect(body).not.toContain('A different take');
    expect(body).toMatch(/!\[swatch\]\(\.\.\/\.\.\/\.\.\/\.\.\/images\/[0-9a-f]{64}\.png\)/);
    const manifest = JSON.parse(await readFile(join(out.path as string, 'manifest.json'), 'utf8'));
    expect(manifest).toMatchObject({
      format: 'ancile-export',
      version: 1,
      scope: { kind: 'workspace' },
      include_private: false,
    });
    expect(await readFile(join(out.path as string, 'README.md'), 'utf8')).toContain('open formats');
  });

  it('leaves private notebooks out by default and includes them, still private, when chosen', async () => {
    const a = await world();
    await seed(a);
    const plain = await exportAll(a);
    expect(await readdir(join(plain.path as string, 'notebooks'))).toEqual(['design-notes']);
    const text = (await readdir(plain.path as string, { recursive: true })).join('\n');
    expect(text).not.toContain('thr_p');

    const full = await exportAll(a, true);
    expect(full.counts.notebooks).toBe(2);
    expect(full.left_out.map((l) => l.what).join('|')).not.toMatch(/private notebook/);
    const b = await world();
    expect((await importInto(b, full.path as string)).status).toBe('done');
    expect(await b.notebooks.get('nb_p')).toBeDefined();
    expect(b.priv.has('nb_p')).toBe(true);
    expect(await threadIds(b)).toEqual(['thr_1', 'thr_2', 'thr_p']);
    expect(b.memory.proposals.map((p) => p.filename)).toContain('diary.md');
  });

  it('exports one notebook only, and says what it did not take', async () => {
    const a = await world();
    await seed(a);
    const j = a.service.startExport({
      scope: { kind: 'notebook', notebook_id: 'nb_a' },
      include_private: false,
    });
    const out = await finished(a.service, j.id);
    expect(out.counts).toMatchObject({
      notebooks: 1,
      threads: 1,
      notes: 1,
      sources: 4,
      mail: 1,
      flows: 1,
      settings: 0,
    });
    expect(out.left_out.map((l) => l.what)).toContain('Threads outside this notebook');
    expect(out.left_out.map((l) => l.what)).toContain('Settings and automations');
  });

  it('imports into a chosen notebook instead of recreating the exported ones', async () => {
    const a = await world();
    await seed(a);
    const out = await exportAll(a);
    const b = await world();
    await b.notebooks.create({ id: 'nb_here', workspace_id: WS, title: 'Landing' });
    const inn = await importInto(b, out.path as string, 'nb_here');
    expect(inn.status).toBe('done');
    expect(await b.notebooks.get('nb_a')).toBeUndefined();
    expect((await b.threads.getThread('thr_1'))?.notebook_id).toBe('nb_here');
    expect((await b.notebooks.notes('nb_here')).map((n) => n.id)).toEqual(['note_1']);
    expect([...b.sources.all.values()].every((s) => s.notebooks.every((n) => n.id === 'nb_here'))).toBe(true);
    expect(b.memory.proposals.find((p) => p.filename === 'design-notes.md')?.target).toEqual({
      kind: 'notebook',
      notebook_id: 'nb_here',
    });
  });
});

describe('idempotent import', () => {
  it('importing the same export twice makes no duplicates', async () => {
    const a = await world();
    await seed(a);
    const out = await exportAll(a);
    const b = await world();
    const first = await importInto(b, out.path as string);
    const sources = b.sources.all.size;
    const second = await importInto(b, out.path as string);
    expect(second.status).toBe('done');
    expect(second.counts).toMatchObject({
      notebooks: 0,
      threads: 0,
      notes: 0,
      sources: 0,
      mail: 0,
      flows: 0,
      automations: 0,
      settings: 0,
    });
    expect(second.already_here).toBeGreaterThan(5);
    expect(b.sources.all.size).toBe(sources);
    expect((await b.threads.messages('thr_1')).length).toBe(5);
    expect(await b.branches.list('thr_1')).toHaveLength(1);
    expect(first.counts.threads).toBe(2);
    expect(b.flows.all).toHaveLength(2);
  });

  it('importing into the workspace it came from changes nothing', async () => {
    const a = await world();
    await seed(a);
    const out = await exportAll(a);
    const before = a.sources.all.size;
    const inn = await importInto(a, out.path as string);
    expect(inn.counts).toMatchObject({ threads: 0, notes: 0, sources: 0, mail: 0 });
    expect(a.sources.all.size).toBe(before);
  });
});

describe('bad input', () => {
  async function exported() {
    const a = await world();
    await seed(a);
    const out = await exportAll(a);
    return { a, path: out.path as string };
  }
  const reason = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as AncileError;
    }
    throw new Error('expected a refusal');
  };

  it('refuses a newer format with a plain message and writes nothing', async () => {
    const { path } = await exported();
    const m = JSON.parse(await readFile(join(path, 'manifest.json'), 'utf8'));
    await writeFile(join(path, 'manifest.json'), JSON.stringify({ ...m, version: 2 }));
    const b = await world();
    const e = await reason(b.service.check(path));
    expect(e.code).toBe('portability.format_newer');
    expect(e.title).toMatch(/newer NVX Ancile/);
    const job = await importInto(b, path);
    expect(job.status).toBe('failed');
    expect(job.error?.code).toBe('portability.format_newer');
    expect(await b.notebooks.list(WS)).toHaveLength(0);
  });

  it('refuses a folder that is not an export, and a swapped file list', async () => {
    const { path } = await exported();
    const b = await world();
    expect((await reason(b.service.check(b.dir))).code).toBe('portability.not_an_export');
    await appendFile(
      join(path, 'files.jsonl'),
      `${JSON.stringify({ path: 'x', bytes: 0, sha256: '0'.repeat(64) })}\n`,
    );
    expect((await reason(b.service.check(path))).code).toBe('portability.index_tampered');
  });

  it('reports a tampered file, skips only that thread and keeps nothing half-written', async () => {
    const { path } = await exported();
    const file = join(path, 'notebooks', 'design-notes', 'threads', 'thr_1', 'messages.jsonl');
    await appendFile(file, ' ');
    const b = await world();
    const inn = await importInto(b, path);
    expect(inn.status).toBe('done');
    expect(inn.skipped.some((s) => s.what.endsWith('messages.jsonl') && /hash/.test(s.why))).toBe(true);
    expect(await b.threads.statesOf(WS, ['thr_1'])).toHaveLength(0);
    expect((await b.threads.statesOf(WS, ['thr_2'])).length).toBe(1);
    expect(await b.images.forThread('thr_1')).toHaveLength(0);
  });

  it('takes a thread back whole when it fails half way', async () => {
    const { path, a } = await exported();
    const file = join(path, 'notebooks', 'design-notes', 'threads', 'thr_1', 'messages.jsonl');
    const lines = (await readFile(file, 'utf8')).split('\n').filter(Boolean);
    // A broken line, with the file's hash and the index repaired so only the parse fails.
    lines[2] = '{ not json';
    const bad = `${lines.join('\n')}\n`;
    await writeFile(file, bad);
    const { createHash } = await import('node:crypto');
    const idx = (await readFile(join(path, 'files.jsonl'), 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { path: string; bytes: number; sha256: string });
    const rel = 'notebooks/design-notes/threads/thr_1/messages.jsonl';
    const e = idx.find((f) => f.path === rel);
    if (!e) throw new Error('index line missing');
    e.bytes = Buffer.byteLength(bad);
    e.sha256 = createHash('sha256').update(bad).digest('hex');
    const text = `${idx.map((x) => JSON.stringify(x)).join('\n')}\n`;
    await writeFile(join(path, 'files.jsonl'), text);
    const man = JSON.parse(await readFile(join(path, 'manifest.json'), 'utf8'));
    man.files_sha256 = createHash('sha256').update(text).digest('hex');
    await writeFile(join(path, 'manifest.json'), JSON.stringify(man));
    void a;
    const b = await world();
    const inn = await importInto(b, path);
    expect(inn.status).toBe('done');
    expect(inn.skipped.some((s) => /Nothing of it was kept/.test(s.why))).toBe(true);
    expect(await b.threads.statesOf(WS, ['thr_1'])).toHaveLength(0);
    expect(await b.images.forThread('thr_1')).toHaveLength(0);
  });
});

describe('streaming, cancel and disk', () => {
  it('reads a long thread in small batches and never loads it whole', async () => {
    const a = await world({ batch: 7 });
    await a.threads.createThread({ id: 'thr_big', workspace_id: WS, title: 'Long', notebook_id: null });
    const ms = Array.from({ length: 100 }, (_, i) =>
      msg(
        `big${String(i).padStart(3, '0')}`,
        'thr_big',
        i === 0 ? null : `big${String(i - 1).padStart(3, '0')}`,
        i % 2 ? 'assistant' : 'user',
        `turn ${i}`,
      ),
    );
    await a.threads.insertMessages(ms);
    await a.threads.patchThread('thr_big', { root_message_id: 'big000', active_head_id: 'big099' });
    const out = await exportAll(a);
    expect(out.counts.messages).toBe(100);
    expect(a.calls.whole).toBe(0);
    expect(Math.max(...a.calls.messagesByIds)).toBeLessThanOrEqual(7);
    expect(a.calls.messagesByIds.length).toBeGreaterThanOrEqual(15);
    const jsonl = await readFile(
      join(out.path as string, 'unfiled', 'threads', 'thr_big', 'messages.jsonl'),
      'utf8',
    );
    expect(jsonl.split('\n').filter(Boolean)).toHaveLength(100);
  });

  it('pages through more threads than one page, archived ones too, and exports each once', async () => {
    const a = await world();
    for (let i = 0; i < 230; i++) {
      const id = `thr_p${String(i).padStart(3, '0')}`;
      await a.threads.createThread({ id, workspace_id: WS, title: `Thread ${i}`, notebook_id: null });
      await a.threads.insertMessages([msg(`pm${i}`, id, null, 'user', `hello ${i}`)]);
      await a.threads.patchThread(id, {
        root_message_id: `pm${i}`,
        active_head_id: `pm${i}`,
        ...(i % 10 === 0 && { archived: true }),
      });
    }
    const out = await exportAll(a);
    expect(out.counts.threads).toBe(230);
    expect((await readdir(join(out.path as string, 'unfiled', 'threads'))).length).toBe(230);
  });

  it('cancels and removes the folder it was writing', async () => {
    const a = await world();
    await seed(a);
    const real = a.threads.messagesByIds.bind(a.threads);
    let job: PortabilityJob | undefined;
    // Cancel as soon as the first batch of messages is read.
    (a.service as unknown as { d: { threads: typeof a.threads } }).d.threads.messagesByIds = async (
      t,
      ids,
    ) => {
      if (job) a.service.cancel(job.id);
      return real(t, ids);
    };
    job = a.service.startExport({ scope: { kind: 'workspace' }, include_private: false });
    const done = await finished(a.service, job.id);
    expect(done.status).toBe('cancelled');
    const left = await readdir(join(a.dir, 'exports')).catch(() => []);
    expect(left).toEqual([]);
  });

  it('refuses before writing when there is not enough free space', async () => {
    const a = await world({ statfs: async () => ({ bavail: 10, bsize: 1024 }) });
    await seed(a);
    const j = a.service.startExport({ scope: { kind: 'workspace' }, include_private: false });
    const done = await finished(a.service, j.id);
    expect(done.status).toBe('failed');
    expect(done.error?.code).toBe('system.disk_full');
    expect(await readdir(join(a.dir, 'exports'))).toEqual([]);
  });

  it('runs one job at a time', async () => {
    const a = await world();
    await seed(a);
    const first = a.service.startExport({ scope: { kind: 'workspace' }, include_private: false });
    expect(() => a.service.startExport({ scope: { kind: 'workspace' }, include_private: false })).toThrow(
      /already running/,
    );
    await finished(a.service, first.id);
    expect((await a.service.listExports()).items).toHaveLength(1);
  });
});

describe('open formats', () => {
  it('writes mbox so a body line starting with From cannot start a message, and reads it back exactly', async () => {
    const a = await world();
    await seed(a);
    const out = await exportAll(a);
    const box = join(out.path as string, 'mail', 'mail.mbox');
    const raw = await readFile(box, 'latin1');
    expect(raw.startsWith('From ancile@export ')).toBe(true);
    expect(raw.match(/^From /gm)).toHaveLength(1); // only the From_ line; body lines are escaped
    const got: string[] = [];
    for await (const m of mboxMessages(box)) got.push(m.eml);
    expect(got).toEqual([
      'From: ana@example.com\r\nSubject: Hello\r\n\r\nline one\r\nFrom the top\r\n>From quoted\r\n',
    ]);
    const e = mboxEntry('a\nb', '2026-11-14T00:00:00.000Z');
    expect(e.text.endsWith('a\nb\n\n')).toBe(true);
  });
});
