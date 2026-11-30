/**
 * NK2b: a notebook's notes are passages a turn can read, cited as "Note title, ¶3".
 * Through the real conductor (the in-memory harness), the real notes module over real git, the real
 * receipt route and the real citation check.
 */
import type { CitationStatus, ContextReceipt, Message, Part, SearchHit, ThreadPath } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { searchWithLinks } from '../../src/conductor/links';
import type { Retriever } from '../../src/conductor/retrieval';
import { NotesSource, notesIntegrity, notesRetriever } from '../../src/notes/source';
import { type Harness, harness } from '../support/harness';
import { type Rig, rig } from './support';

let r: Rig;
let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
  await r?.cleanup();
});

const PUMPS = 'nbk_pumps';

const PUMP_NOTE = [
  '# Pump decisions',
  '',
  'We chose the P-300 pump for the north site.',
  '',
  'The pump seal is replaced every 600 running hours, or yearly, whichever comes first.',
  '',
  'Pricing for the spare seal kit is forty dollars.',
].join('\n');

async function setup(opts: { files?: boolean } = {}) {
  r = await rig({
    notebooks: [
      { id: PUMPS, title: 'Pumps' },
      { id: 'nbk_other', title: 'Other' },
    ],
    ...opts,
  });
  const src = new NotesSource({ svc: r.svc });
  const make = async (notebook: string, title: string, content_md: string) =>
    (await (await r.call('POST', `/notebooks/${notebook}/notes`, { title, content_md })).json()) as {
      id: string;
    };
  return { src, make };
}

const inner = (hits: SearchHit[] = []): Retriever => ({
  search: async () => ({ hits, mode: 'hybrid', embedder: 'local/test', ms: 2 }),
});

const sourceHit = (score: number): SearchHit => ({
  kind: 'chunk',
  chunk_id: 'src_1:1:0',
  source_id: 'src_1',
  source_title: 'Pump manual',
  text: 'The P-300 pump moves 42 litres a minute.',
  heading_path: ['Specs'],
  page: 4,
  char_start: 0,
  char_end: 40,
  score,
  rerank_score: null,
  ranks: { vector: 1, text: 1 },
});

const ask = (n: Retriever, over: Partial<Parameters<Retriever['search']>[0]> = {}) =>
  n.search({
    workspaceId: 'wsp_test',
    notebookId: PUMPS,
    query: 'How often is the pump seal replaced?',
    k: 8,
    ...over,
  });

describe('notes as passages', () => {
  it('finds the paragraph that answers, with the note, the paragraph and where it sits', async () => {
    const { src, make } = await setup();
    const note = await make(PUMPS, 'Pump notes', PUMP_NOTE);
    const res = await ask(notesRetriever(inner(), src));
    expect(res.hits).toHaveLength(1);
    const [hit] = res.hits;
    expect(hit).toMatchObject({
      kind: 'chunk',
      chunk_id: `note:${note.id}:2`,
      source_id: note.id,
      source_title: 'Pump notes',
      page: null,
      heading_path: ['Pump decisions', '¶2'],
    });
    expect(hit?.text).toBe(
      'The pump seal is replaced every 600 running hours, or yearly, whichever comes first.',
    );
    // The span is where the paragraph sits in the note's own text.
    expect(PUMP_NOTE.slice(hit?.char_start, hit?.char_end)).toBe(hit?.text);
  });

  it('ranks a note below a better source passage, and above a weaker one', async () => {
    const { src, make } = await setup();
    await make(PUMPS, 'Pump notes', PUMP_NOTE);
    const res = await ask(
      notesRetriever(inner([sourceHit(0.9), { ...sourceHit(0.1), chunk_id: 'src_1:1:1' }]), src),
    );
    const order = res.hits.map((x) => x.source_title);
    expect(order).toEqual(['Pump manual', 'Pump notes', 'Pump manual']);
    const note = res.hits.find((x) => x.source_title === 'Pump notes');
    expect(note?.score ?? 0).toBeLessThan(0.9);
    expect(note?.score ?? 0).toBeGreaterThan(0.9 * 0.55 - 1e-9);
  });

  it('reads no note for a question the notes do not answer', async () => {
    const { src, make } = await setup();
    await make(PUMPS, 'Pump notes', PUMP_NOTE);
    const res = await ask(notesRetriever(inner(), src), { query: 'What is the weather in Perth tomorrow?' });
    expect(res.hits).toEqual([]);
  });

  it('is on in its own notebook, off in another, until the notebook lets linked ones read it', async () => {
    const { src, make } = await setup();
    await make(PUMPS, 'Pump notes', PUMP_NOTE);
    const n = notesRetriever(inner(), src);
    // The notebook's own turn.
    expect((await ask(n)).hits).toHaveLength(1);
    // Read through a context link from another notebook: off by default.
    expect((await ask(n, { linked: true })).hits).toEqual([]);
    await r.svc.deps.index.setNoteContext(PUMPS, 'linked');
    expect((await ask(n, { linked: true })).hits).toHaveLength(1);
    expect((await ask(n)).hits).toHaveLength(1);
    // Off is off for everyone, its own notebook included.
    await r.svc.deps.index.setNoteContext(PUMPS, 'off');
    expect((await ask(n)).hits).toEqual([]);
    expect((await ask(n, { linked: true })).hits).toEqual([]);
  });

  it("reads a linked notebook's notes through the turn's own link search only when that notebook allows it", async () => {
    const { src, make } = await setup();
    await make('nbk_other', 'Seal notes', 'The pump seal is replaced every 600 running hours.');
    const retriever = notesRetriever(inner(), src);
    const search = () =>
      searchWithLinks({
        retriever,
        workspaceId: 'wsp_test',
        query: 'How often is the pump seal replaced?',
        limits: { k: 8, perSource: 4 },
        own: { notebookId: PUMPS },
        linked: [{ linkId: 'lnk_1', notebookId: 'nbk_other', title: 'Other', sourceIds: undefined } as never],
      });
    expect((await search()).response.hits).toEqual([]);
    await r.svc.deps.index.setNoteContext('nbk_other', 'linked');
    const got = await search();
    expect(got.response.hits.map((h) => h.source_title)).toEqual(['Seal notes']);
    // It names the notebook it came from, like every passage read through a link does.
    expect([...got.via.values()][0]).toMatchObject({ notebook_id: 'nbk_other', notebook_title: 'Other' });
  });

  it("never gives a private notebook's notes to a reader that is not on this computer", async () => {
    const { src, make } = await setup();
    await make(PUMPS, 'Pump notes', PUMP_NOTE);
    r.priv.add(PUMPS);
    const n = notesRetriever(inner(), src);
    expect((await ask(n)).hits).toEqual([]);
    expect((await ask(n, { localOnly: false })).hits).toEqual([]);
    // A reader that keeps its data here may read them.
    expect((await ask(n, { localOnly: true })).hits).toHaveLength(1);
    // A privacy lookup that fails counts as private.
    const broken = new NotesSource({
      svc: Object.assign(Object.create(r.svc), {
        deps: {
          ...r.svc.deps,
          isPrivate: async () => {
            throw new Error('scope store down');
          },
        },
      }),
    });
    expect((await ask(notesRetriever(inner(), broken))).hits).toEqual([]);
  });

  it('reads no notes when the person narrowed the search to sources they @-mentioned', async () => {
    const { src, make } = await setup();
    await make(PUMPS, 'Pump notes', PUMP_NOTE);
    const res = await ask(notesRetriever(inner(), src), { sourceIds: ['src_1'] });
    expect(res.hits).toEqual([]);
  });

  it('leaves out a note an agent made until you keep it, and a note in the bin', async () => {
    const { src, make } = await setup();
    const note = await make(PUMPS, 'Pump notes', PUMP_NOTE);
    // Put it in the Inbox as an agent's note would be.
    const file = await r.svc.deps.index.file(note.id);
    if (!file) throw new Error('no file');
    await r.svc.deps.index.putFile({ ...file, inbox: true });
    const n = notesRetriever(inner(), src);
    expect((await ask(n)).hits).toEqual([]);
    await r.svc.deps.index.putFile({ ...file, inbox: false });
    expect((await ask(n)).hits).toHaveLength(1);
    await r.call('DELETE', `/notes/${note.id}`);
    expect((await ask(n)).hits).toEqual([]);
  });

  it('answers from the notes when the sources cannot be searched, and fails as before when there are none', async () => {
    const { src, make } = await setup();
    const down: Retriever = {
      search: async () => {
        throw new Error('knowledge down');
      },
    };
    await expect(ask(notesRetriever(down, src))).rejects.toThrow('knowledge down');
    await make(PUMPS, 'Pump notes', PUMP_NOTE);
    const res = await ask(notesRetriever(down, src));
    expect(res.hits).toHaveLength(1);
    expect(res.mode).toBe('text');
  });

  it('gives each note at most two paragraphs, and few enough to fit k', async () => {
    const { src, make } = await setup();
    const many = Array.from(
      { length: 6 },
      (_, i) => `The pump seal check number ${i} is done every hour.`,
    ).join('\n\n');
    await make(PUMPS, 'Seal log', many);
    const res = await ask(notesRetriever(inner(), src));
    expect(res.hits).toHaveLength(2);
    const small = await ask(notesRetriever(inner(), src), { k: 1 });
    expect(small.hits).toHaveLength(1);
  });
});

describe('a real turn that reads a note', () => {
  async function lastAssistant(threadId: string): Promise<Message> {
    const path = (await h?.call<ThreadPath>('GET', `/threads/${threadId}/path`))?.body;
    return path?.messages.at(-1) as Message;
  }

  it('cites "Note title, ¶2", which names the note and the paragraph, and the receipt lists it', async () => {
    const { src, make } = await setup();
    const note = await make(PUMPS, 'Pump notes', PUMP_NOTE);
    h = await harness({
      retriever: notesRetriever(inner(), src),
      contextCompiler: true,
      integrity: notesIntegrity(undefined, src),
    });
    const t = await h.newThread({ notebook_id: PUMPS });
    const sent = await h.send(t, 'How often is the pump seal replaced?');
    await h.settle(sent.run_id);
    const m = await lastAssistant(t);

    const ref = m.parts.find((p): p is Extract<Part, { type: 'citation_ref' }> => p.type === 'citation_ref');
    expect(ref).toMatchObject({
      chunk_id: `note:${note.id}:2`,
      source_id: note.id,
      source_title: 'Pump notes',
      note_id: note.id,
      paragraph: 2,
    });
    expect(ref?.quote).toContain('600 running hours');

    // What the model was given says where the words are from.
    const req = h.provider.calls.at(-1)?.req;
    const wire = `${req?.system ?? ''}\n${(req?.messages ?? []).map((x) => x.content).join('\n')}`;
    expect(wire).toContain('Pump notes');
    expect(wire).toContain('¶2');
    expect(wire).toContain('600 running hours');

    // M11's receipt lists the paragraph like any other passage.
    const receipt = (await h.call<ContextReceipt>('GET', `/messages/${sent.assistant_message_id}/context`))
      .body;
    const line = receipt.items.find((i) => i.section === 'evidence');
    expect(line).toMatchObject({ included: true, source: 'Pump notes, ¶2' });

    // The citation check says the paragraph is as it was cited.
    const status = (await h.call<CitationStatus>('GET', `/messages/${sent.assistant_message_id}/citations`))
      .body;
    expect(status.items[0]).toMatchObject({ state: 'current', source_title: 'Pump notes' });
  });

  it('says changed when the paragraph was rewritten, current when it only moved, removed when the note is gone', async () => {
    const { src, make } = await setup();
    const note = await make(PUMPS, 'Pump notes', PUMP_NOTE);
    h = await harness({
      retriever: notesRetriever(inner(), src),
      contextCompiler: true,
      integrity: notesIntegrity(undefined, src),
    });
    const t = await h.newThread({ notebook_id: PUMPS });
    const sent = await h.send(t, 'How often is the pump seal replaced?');
    await h.settle(sent.run_id);
    const check = async () =>
      (await h?.call<CitationStatus>('GET', `/messages/${sent.assistant_message_id}/citations`))?.body
        .items[0]?.state;

    // A new paragraph above it moves it to ¶3: the same words, so still current.
    await r.call('PATCH', `/notes/${note.id}`, {
      content_md: PUMP_NOTE.replace('# Pump decisions\n', '# Pump decisions\n\nA new line above.\n'),
      base_revision: 1,
    });
    expect(await check()).toBe('current');
    // Rewritten words: changed.
    await r.call('PATCH', `/notes/${note.id}`, {
      content_md: PUMP_NOTE.replace(
        'every 600 running hours, or yearly, whichever comes first',
        'every 900 hours',
      ),
      base_revision: 2,
    });
    expect(await check()).toBe('changed');
    await r.call('DELETE', `/notes/${note.id}`);
    expect(await check()).toBe('removed');
  });

  it('reads nothing from a notebook set to off, and the answer is the same turn without passages', async () => {
    const { src, make } = await setup();
    await make(PUMPS, 'Pump notes', PUMP_NOTE);
    await r.svc.deps.index.setNoteContext(PUMPS, 'off');
    h = await harness({ retriever: notesRetriever(inner(), src), contextCompiler: true });
    const t = await h.newThread({ notebook_id: PUMPS });
    const sent = await h.send(t, 'How often is the pump seal replaced?');
    await h.settle(sent.run_id);
    const m = await lastAssistant(t);
    expect(m.parts.some((p) => p.type === 'citation_ref')).toBe(false);
  });
});
