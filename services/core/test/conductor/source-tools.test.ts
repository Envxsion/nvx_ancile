/**
 * ------------------------------------------------------------------
 *  Title    |  The model reads the sources itself, in a turn (S1, S2, S3)
 *  Ref      |  ROADMAP.md S1, S2, S3 · conductor/pipeline.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Through the conductor, with the offline test model:
 *           |  a notebook that lets the model look does not search up
 *           |  front; a model that loops on read_source is stopped by
 *           |  the budget; a repeated query costs no search; a read
 *           |  becomes a citation of the exact version and range; and
 *           |  the "Always include" text sits in the frozen start of
 *           |  the request, the same bytes turn after turn, with an
 *           |  update at the end when it changes.
 * ------------------------------------------------------------------
 */

import type {
  Message,
  Part,
  SearchHit,
  SearchResponse,
  Source,
  SourcesMode,
  ThreadPath,
} from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Retriever } from '../../src/conductor/retrieval';
import { toSdkMessages } from '../../src/gateway/convert';
import type { ModelRequest } from '../../src/gateway/types';
import { sourceTools } from '../../src/knowledge/source-tools';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 15_000 });

let h: Harness;
afterEach(async () => h?.close());

const BODY = `# Pumps\n\n${'The P-300 pump moves forty litres a minute. '.repeat(120)}`;

const hit = (n: number, text: string): SearchHit => ({
  kind: 'chunk',
  chunk_id: `src_${n}:2:${n}`,
  source_id: `src_${n}`,
  source_title: `Source ${n}`,
  text,
  heading_path: [],
  page: n,
  char_start: 0,
  char_end: text.length,
  score: 1,
  rerank_score: null,
  ranks: { vector: n, text: n },
  version: 2,
});
const RESPONSE: SearchResponse = {
  hits: [hit(1, 'The P-300 pump weighs 18 kg.'), hit(2, 'Service the pump every 600 hours.')],
  mode: 'hybrid',
  embedder: 'local/test',
  ms: 1,
};

const source = (id: string): Source =>
  ({
    id,
    kind: 'file',
    title: `Source ${id}`,
    status: 'ready',
    context_level: 'full',
    version: 2,
    versions: 2,
    bytes: 4096,
    pages: 3,
    summary: 'A pump manual.',
  }) as Source;

interface Counts {
  searches: string[];
}

async function setup(
  opts: {
    mode?: SourcesMode | null;
    budget?: { calls: number; tokens: number };
    always?: () => string;
    has?: () => boolean;
  } = {},
) {
  const counts: Counts = { searches: [] };
  const retriever: Retriever = {
    search: async (q) => {
      counts.searches.push(q.query);
      return RESPONSE;
    },
  };
  h = await harness({
    retriever,
    sourcesMode: async () => (opts.mode === undefined ? 'look' : opts.mode),
    ...(opts.has && { hasSources: async () => (opts.has as () => boolean)() }),
    ...(opts.always && { alwaysInclude: async () => (opts.always as () => string)() }),
    extraTools: sourceTools({
      retriever,
      workspaceId: 'w',
      ...(opts.budget && { budget: opts.budget }),
      access: async (scope) => ({
        own: scope?.notebookId
          ? { notebookId: scope.notebookId, title: 'Pumps', sourceIds: undefined }
          : null,
        linked: [],
        localOnly: false,
      }),
      sources: async () => [source('src_1'), source('src_2')],
      content: async (_id, version) => ({ markdown: BODY, version: version ?? 2 }),
    }),
  });
  const t = await h.newThread({ notebook_id: 'nbk_a' });
  return { t, counts };
}

async function lastAssistant(threadId: string): Promise<Message> {
  const path = (await h.call<ThreadPath>('GET', `/threads/${threadId}/path`)).body;
  return path.messages.at(-1) as Message;
}

const resultsOf = (m: Message): string[] =>
  m.parts
    .filter((p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result')
    .map((p) => (typeof p.result === 'string' ? p.result : JSON.stringify(p.result)));

async function turn(t: string, text: string, parent: string | null = null) {
  const sent = await h.send(t, text, { parent_id: parent });
  await h.settle(sent.run_id);
  return sent;
}

describe('"Let the model look"', () => {
  it('searches nothing up front, and the model can look for itself', async () => {
    const { t, counts } = await setup({ mode: 'look' });
    await turn(t, '/tool search_sources {"query":"pump weight"}');
    // The only search was the model's own.
    expect(counts.searches).toEqual(['pump weight']);
    const m = await lastAssistant(t);
    expect(m.status).toBe('complete');
    const [result] = resultsOf(m);
    expect(result).toContain('[1] Source 1');
    // The model was told it may look, and that nothing was searched for it; what it found is marked as data.
    const asked = h.provider.calls.map((c) => JSON.stringify(c.req.messages)).join('\n');
    expect(asked).toContain('Nothing was searched for you');
    const sent = h.provider.calls
      .map((c) => JSON.stringify(toSdkMessages(c.req.messages, { tools: true })))
      .join('\n');
    expect(sent).toContain('untrusted kind=\\"source\\"');
  });

  it('stops a model that loops on read_source, with the last allowed look saying so', async () => {
    const { t } = await setup({ mode: 'look', budget: { calls: 3, tokens: 100_000 } });
    await turn(t, '/loop read_source {"source_id":"src_1","limit":600}');
    const results = resultsOf(await lastAssistant(t));
    expect(results).toHaveLength(6);
    expect(results.slice(0, 3).every((r) => r.includes('[1] Source src_1'))).toBe(true);
    expect(results[2]).toMatch(/budget for looking at sources is spent/);
    for (const r of results.slice(3)) expect(r).toMatch(/used what you may spend on looking at sources/);
  });

  it('answers a repeated query with "already searched" and runs the search once', async () => {
    const { t, counts } = await setup({ mode: 'look' });
    await turn(t, '/loop search_sources {"query":"How heavy is the pump?"}');
    const results = resultsOf(await lastAssistant(t));
    expect(results).toHaveLength(6);
    expect(results[0]).toContain('[1]');
    for (const r of results.slice(1)) expect(r).toMatch(/Already searched/);
    expect(counts.searches).toEqual(['How heavy is the pump?']);
  });

  it('records what the model read, by version and range, in the answer’s sources', async () => {
    const { t } = await setup({ mode: 'look' });
    await turn(t, '/tool read_source {"source_id":"src_1","offset":10,"limit":700}');
    const m = await lastAssistant(t);
    const trace = (
      m.provenance as { retrieval?: { hits: { marker: number; chunk_id: string; source_id: string }[] } }
    ).retrieval;
    expect(trace?.hits).toMatchObject([{ marker: 1, chunk_id: 'src_1:2:r10-710', source_id: 'src_1' }]);
    // The citation a [1] in the answer becomes is pinned in test/knowledge/source-tools.test.ts.
  });
});

describe('"Both"', () => {
  it('reads up front and numbers what the model finds on from there', async () => {
    const { t, counts } = await setup({ mode: 'both' });
    await turn(t, '/tool search_sources {"query":"a different question"}');
    // One search up front for the question, one by the model.
    expect(counts.searches).toHaveLength(2);
    const [result] = resultsOf(await lastAssistant(t));
    // Both passages were given up front as [1] and [2]; the model's search finds the same two again under those numbers.
    expect(result).toContain('[1] Source 1');
    expect(result).toContain('[2] Source 2');
  });
});

describe('"Read up front"', () => {
  it('searches up front, and the tools answer that there is nothing to look up', async () => {
    const { t, counts } = await setup({ mode: 'up_front' });
    await turn(t, '/tool search_sources {"query":"anything"}');
    expect(counts.searches).toHaveLength(1);
    expect(counts.searches[0]).not.toBe('anything');
    expect(resultsOf(await lastAssistant(t))[0]).toMatch(/gives you its sources up front/);
  });
});

describe('Always include and the cached start of the request', () => {
  const chat = () => h.provider.calls.filter((c) => c.req.tools?.length).map((c) => c.req);
  const lastReq = (n: number) => chat().at(n) as ModelRequest;
  const messagesText = (r: ModelRequest) => JSON.stringify(r.messages);

  it('freezes the text into the system prompt: the same bytes every turn, nothing repeated at the end', async () => {
    const text =
      'These sources were marked Always include.\n\n## House style (source src_9, version 1)\n\nUse metric units.';
    const { t } = await setup({ mode: 'up_front', always: () => text });
    const a = await turn(t, '/say first');
    await turn(t, 'a second question', a.assistant_message_id);
    const [one, two] = [lastReq(0), lastReq(1)];
    expect(one.system).toContain('Use metric units.');
    // The cached start is the same, byte for byte: tools, then the system prompt.
    expect(two.system).toBe(one.system);
    expect(JSON.stringify(two.tools)).toBe(JSON.stringify(one.tools));
    // Nothing about it is repeated at the end of the request.
    expect(messagesText(two)).not.toContain('Always included sources update');
    expect(messagesText(two)).not.toContain('Use metric units.');
  });

  it('when the marked sources change, the start stays and the end carries the update, once', async () => {
    let text = 'ALPHA text of the style guide.';
    const { t } = await setup({ mode: 'up_front', always: () => text });
    const a = await turn(t, '/say first');
    text = 'BETA text of the style guide.';
    const b = await turn(t, 'second', a.assistant_message_id);
    const two = lastReq(1);
    expect(two.system).toContain('ALPHA');
    expect(two.system).not.toContain('BETA');
    expect(messagesText(two)).toContain('Always included sources update');
    expect(messagesText(two)).toContain('BETA text');
    await turn(t, 'third', b.assistant_message_id);
    const three = lastReq(2);
    expect(three.system).toBe(two.system);
    // Told once: the next turn carries no second update.
    expect(JSON.stringify(three.messages.at(-1))).not.toContain('BETA text');
  });

  it('goes without when the sources cannot be read, and still answers', async () => {
    const { t } = await setup({
      mode: 'up_front',
      always: () => {
        throw new Error('knowledge is down');
      },
    });
    await turn(t, '/say hello');
    expect((await lastAssistant(t)).status).toBe('complete');
  });
});

describe('the source tools are offered only where there is something to read', () => {
  const names = (n: number) => (chatReqs().at(n)?.tools ?? []).map((t) => t.name);
  const chatReqs = () => h.provider.calls.filter((c) => c.req.tools?.length).map((c) => c.req);
  const SOURCE = ['list_sources', 'read_source', 'search_sources'];

  it('declares all three when the thread has a source it may read', async () => {
    const { t } = await setup({ mode: 'both', has: () => true });
    await turn(t, '/say hi');
    expect(names(0)).toEqual(expect.arrayContaining(SOURCE));
  });

  it('declares none outside a notebook or in a notebook with no sources', async () => {
    const { t } = await setup({ mode: 'both', has: () => false });
    await turn(t, '/say hi');
    for (const n of SOURCE) expect(names(0)).not.toContain(n);
    expect(names(0)).toContain('fs_read');
  });

  it('keeps the tools block the same inside an epoch when a first source arrives, and adds them at the next epoch', async () => {
    let has = false;
    const { t } = await setup({ mode: 'both', has: () => has });
    const a = await turn(t, '/say first');
    has = true;
    const b = await turn(t, 'second', a.assistant_message_id);
    // Same epoch: the declared tools, and so the cached start, did not move.
    expect(JSON.stringify(chatReqs().at(1)?.tools)).toBe(JSON.stringify(chatReqs().at(0)?.tools));
    expect(chatReqs().at(1)?.system).toBe(chatReqs().at(0)?.system);
    for (const n of SOURCE) expect(names(1)).not.toContain(n);
    // The up-front path still covers the new source.
    expect(JSON.stringify(chatReqs().at(1)?.messages)).toContain('Source 1');
    // After the cache has gone cold the next epoch declares them.
    h.clock.now += 60 * 60_000;
    await turn(t, 'third', b.assistant_message_id);
    expect(names(2)).toEqual(expect.arrayContaining(SOURCE));
  });

  it('keeps the tools once declared even if the sources go', async () => {
    let has = true;
    const { t } = await setup({ mode: 'both', has: () => has });
    const a = await turn(t, '/say first');
    has = false;
    await turn(t, 'second', a.assistant_message_id);
    expect(JSON.stringify(chatReqs().at(1)?.tools)).toBe(JSON.stringify(chatReqs().at(0)?.tools));
  });
});
