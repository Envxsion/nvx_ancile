/**
 * ------------------------------------------------------------------
 *  Title    |  Sources as tools (S1, S3)
 *  Ref      |  ROADMAP.md S1, S3 · knowledge/source-tools.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The model lists, searches and reads a notebook's
 *           |  sources itself. These tests pin the three tools, the
 *           |  one budget they share, "already searched" for a
 *           |  repeated query, the numbering that makes a read a
 *           |  citation of an exact version and range, and the
 *           |  access rule (a source the thread may not read is not
 *           |  there for the tool either).
 * ------------------------------------------------------------------
 */

import { AncileError, type Part, type SearchHit, type Source } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { applyCitations } from '../../src/conductor/citations';
import type { Retriever } from '../../src/conductor/retrieval';
import { passageHash } from '../../src/knowledge/integrity';
import {
  anyReadableSource,
  listText,
  lookNote,
  newSourceTurn,
  normaliseQuery,
  resolveSourcesMode,
  type SourceAccess,
  type SourceToolDeps,
  type SourceTurn,
  sourceTools,
  withToolPassages,
} from '../../src/knowledge/source-tools';
import type { ToolScope, ToolSpec } from '../../src/tools/registry';

const source = (id: string, over: Partial<Source> = {}): Source =>
  ({
    id,
    kind: 'file',
    title: `Title of ${id}`,
    uri: null,
    mime: null,
    bytes: 20_480,
    status: 'ready',
    progress: null,
    error: null,
    tags: [],
    summary: `About ${id}.`,
    chunks: 4,
    pages: 12,
    stale: false,
    fetched_at: null,
    created_at: 'x',
    updated_at: 'x',
    context_level: 'full',
    duplicate_of: null,
    language: null,
    author: null,
    published_on: null,
    version: 3,
    versions: 3,
    pending_version: null,
    ...over,
  }) as Source;

const hit = (n: number, text = `Passage ${n} says the P-300 weighs ${n} kg.`): SearchHit => ({
  kind: 'chunk',
  chunk_id: `src_${n}:3:${n}`,
  source_id: `src_${n}`,
  source_title: `Title of src_${n}`,
  text,
  heading_path: [],
  page: n,
  char_start: 10 * n,
  char_end: 10 * n + text.length,
  score: 1 / n,
  rerank_score: null,
  ranks: { vector: n, text: n },
  version: 3,
});

const BODY = `# Pumps\n\n${'The P-300 pump is a small pump. '.repeat(400)}`;

interface Seen {
  searches: { query: string; localOnly: boolean | undefined; notebookId: string }[];
  contents: { id: string; version: number | undefined }[];
}

function kit(
  over: Partial<SourceToolDeps> = {},
  access: Partial<SourceAccess> = {},
  budget?: { calls: number; tokens: number },
) {
  const seen: Seen = { searches: [], contents: [] };
  const retriever: Retriever = {
    search: async (q) => {
      seen.searches.push({ query: q.query, localOnly: q.localOnly, notebookId: q.notebookId });
      return { hits: [hit(1), hit(2)], mode: 'hybrid', embedder: 'local/test', ms: 1 };
    },
  };
  const full: SourceAccess = {
    own: { notebookId: 'nbk_a', title: 'Pumps', sourceIds: undefined },
    linked: [],
    localOnly: false,
    ...access,
  };
  const deps: SourceToolDeps = {
    retriever,
    workspaceId: 'w',
    ...(budget && { budget }),
    access: async () => full,
    sources: async (id) =>
      id === 'nbk_a'
        ? [
            source('src_1'),
            source('src_2', { context_level: 'off' }),
            source('src_3', { status: 'extracting' }),
          ]
        : [source('src_9', { title: 'Lent' })],
    content: async (id, version) => {
      seen.contents.push({ id, version });
      return { markdown: BODY, version: version ?? 3 };
    },
    always: async () => ['src_1'],
    ...over,
  };
  const tools = new Map(sourceTools(deps).map((t) => [t.name, t] as const));
  const turn = newSourceTurn('both', 0);
  const run = (name: string, args: unknown, t: SourceTurn = turn) =>
    (tools.get(name) as ToolSpec).execute(args, {
      idempotencyKey: 'k',
      signal: new AbortController().signal,
      scope: { notebookId: 'nbk_a', threadId: 'thr_1', sources: t } satisfies ToolScope,
    }) as Promise<string>;
  return { run, turn, seen, tools };
}

describe('list_sources', () => {
  it('gives id, title, version, size, pages and a summary for each ready source, and flags always included', async () => {
    const { run } = kit();
    const out = await run('list_sources', {});
    expect(out).toContain('1 source, 1 still being read:');
    expect(out).toContain('- src_1: Title of src_1 (version 3, 20 KB, 12 pages, always included)');
    expect(out).toContain('About src_1.');
    // Switched off for questions, or still being read: not offered.
    expect(out).not.toContain('src_2');
    expect(out).toContain('1 still being read');
  });

  it('says so when nothing is ready, and lists a linked notebook’s sources with its name', async () => {
    expect(listText([])).toBe('No source here is ready to read yet.');
    const { run } = kit(
      {},
      {
        linked: [
          {
            linkId: 'lnk',
            source: 'link',
            via: 'thread',
            notebookId: 'nbk_b',
            title: 'Specs',
            sourceIds: undefined,
          },
        ],
      },
    );
    const out = await run('list_sources', {});
    expect(out).toContain('src_9');
    expect(out).toContain('linked notebook "Specs"');
  });
});

describe('search_sources', () => {
  it('numbers passages on from those given up front and keeps those numbers for the turn', async () => {
    const { run, turn } = kit();
    turn.base = 3;
    const out = await run('search_sources', { query: 'pump weight' });
    expect(out).toMatch(/^\[4\] Title of src_1/);
    expect(out).toContain('[5] Title of src_2');
    expect(turn.hits.map((h) => h.marker)).toEqual([4, 5]);
    expect(turn.spans[0]?.[1].version).toBe(3);
  });

  it('gives a passage found up front its up-front number', async () => {
    const { run, turn } = kit();
    turn.base = 2;
    turn.known = { 'src_1:3:1': 1 };
    const out = await run('search_sources', { query: 'something new' });
    expect(out).toMatch(/^\[1\] Title of src_1/);
    expect(out).toContain('[3] Title of src_2');
  });

  it('answers a repeated query with "already searched" and the earlier numbers, and does not search or charge', async () => {
    const { run, turn, seen } = kit();
    const first = await run('search_sources', { query: 'How heavy is the P-300?' });
    expect(first).toContain('[1]');
    const spent = { calls: turn.calls, tokens: turn.tokens };
    const again = await run('search_sources', { query: '  how heavy is the p-300  ' });
    expect(again).toContain('Already searched');
    expect(again).toContain('[1] [2]');
    expect(seen.searches).toHaveLength(1);
    expect({ calls: turn.calls, tokens: turn.tokens }).toEqual(spent);
    // Different words are a new search.
    await run('search_sources', { query: 'service interval' });
    expect(seen.searches).toHaveLength(2);
  });

  it('asks the retriever to embed here when the reader keeps its data on this computer', async () => {
    const { run, seen } = kit({}, { localOnly: true });
    await run('search_sources', { query: 'q' });
    expect(seen.searches[0]?.localOnly).toBe(true);
  });

  it('asks for a query', async () => {
    const { run, turn } = kit();
    expect(await run('search_sources', { query: '  ' })).toMatch(/Give a query/);
    expect(turn.calls).toBe(0);
  });
});

describe('read_source', () => {
  it('reads a range of the current version and numbers it as a citation of that version and range', async () => {
    const { run, turn } = kit();
    const out = await run('read_source', { source_id: 'src_1', offset: 100, limit: 800 });
    expect(out).toMatch(/^\[1\] Title of src_1 · version 3\nCharacters 100–900 of /);
    expect(out).toContain('(read on with offset 900)');
    const [marker, span] = turn.spans[0] ?? [];
    expect(marker).toBe(1);
    expect(span).toMatchObject({ char_start: 100, char_end: 900, version: 3 });
    expect(turn.hits[0]?.chunk_id).toBe('src_1:3:r100-900');
    // The same range again is the same citation.
    await run('read_source', { source_id: 'src_1', offset: 100, limit: 800 });
    expect(turn.hits).toHaveLength(1);
  });

  it('reads the version it is asked for, and says when that version cannot be read', async () => {
    const { run, seen, turn } = kit();
    const out = await run('read_source', { source_id: 'src_1', version: 1, limit: 600 });
    expect(out).toContain('version 1');
    expect(seen.contents.at(-1)).toEqual({ id: 'src_1', version: 1 });
    expect(turn.spans[0]?.[1].version).toBe(1);
    const gone = kit({
      content: async () => {
        throw new AncileError({
          code: 'source.version_purged',
          title: 'That version was removed to save space',
          hint: 'Read the current version.',
          status: 410,
          errorClass: 'permanent',
        });
      },
    });
    expect(await gone.run('read_source', { source_id: 'src_1', version: 1 })).toMatch(
      /Version 1 of that source cannot be read: That version was removed to save space/,
    );
    expect(gone.turn.hits).toHaveLength(0);
  });

  it('refuses a source outside the notebook, one that is switched off, and one still being read', async () => {
    const { run } = kit();
    expect(await run('read_source', { source_id: 'src_404' })).toMatch(/not in this notebook/);
    expect(await run('read_source', { source_id: 'src_2' })).toMatch(
      /not in this notebook, or it is switched off/,
    );
    expect(await run('read_source', { source_id: 'src_3' })).toMatch(/not in this notebook|still being read/);
  });

  it('does not read a linked notebook’s source the link does not lend, and reads one it does', async () => {
    const link = {
      linkId: 'lnk',
      source: 'link' as const,
      via: 'thread' as const,
      notebookId: 'nbk_b',
      title: 'Specs',
    };
    const none = kit({}, { linked: [{ ...link, sourceIds: ['src_other'] }] });
    expect(await none.run('read_source', { source_id: 'src_9' })).toMatch(/not in this notebook/);
    const lent = kit({}, { linked: [{ ...link, sourceIds: ['src_9'] }] });
    const out = await lent.run('read_source', { source_id: 'src_9', limit: 600 });
    expect(out).toContain('linked notebook "Specs"');
    expect(lent.turn.hits[0]?.via).toEqual({ link_id: 'lnk', notebook_id: 'nbk_b', notebook_title: 'Specs' });
  });

  it('keeps the hash of the whole range, so a long read is checked against all of it', async () => {
    const { run, turn } = kit();
    await run('read_source', { source_id: 'src_1', offset: 0, limit: 5_000 });
    const span = turn.spans[0]?.[1];
    expect(span?.text.length).toBe(400);
    expect(span?.sha256).toBe(passageHash(BODY.slice(0, 5_000)));
  });

  it('turns a read into a citation that opens the exact version and range', async () => {
    const { run, turn } = kit();
    await run('read_source', { source_id: 'src_1', offset: 20, limit: 700 });
    const grounding = withToolPassages(null, turn, 'nbk_a');
    expect(grounding?.trace.hits.map((h) => h.marker)).toEqual([1]);
    const parts: Part[] = [{ type: 'text', text: 'The pump is small.[1] It is a P-300.[1]' }];
    const checked = applyCitations(
      parts,
      (grounding as NonNullable<typeof grounding>).trace,
      new Map(grounding?.spans),
    );
    const ref = checked.parts.find((p) => p.type === 'citation_ref');
    expect(ref).toMatchObject({
      type: 'citation_ref',
      marker: 1,
      source_id: 'src_1',
      chunk_id: 'src_1:3:r20-720',
      char_start: 20,
      char_end: 720,
      version: 3,
      text_sha256: passageHash(BODY.slice(20, 720)),
    });
    expect(checked.trace.invalid_markers).toBe(0);
  });
});

describe('the size of what the tools give', () => {
  it('keeps a list and a search under the size at which a tool result is stored aside', async () => {
    const many = Array.from({ length: 300 }, (_, i) =>
      source(`src_${i}`, { summary: 'A long summary. '.repeat(30) }),
    );
    const listing = kit({ sources: async () => many });
    const out = await listing.run('list_sources', {});
    expect(out.length).toBeLessThan(16_000);
    expect(out).toMatch(/\(\d+ more; search to find them\.\)/);

    const big = (n: number) => hit(n, 'A long passage. '.repeat(200));
    const searching = kit({
      retriever: {
        search: async () => ({
          hits: Array.from({ length: 20 }, (_, i) => big(i + 1)),
          mode: 'hybrid',
          embedder: null,
          ms: 1,
        }),
      },
    });
    const found = await searching.run('search_sources', { query: 'q', k: 20 });
    expect(found.length).toBeLessThan(16_000);
    expect(searching.turn.hits.length).toBeGreaterThan(0);
    // Only what was given is a citation.
    expect(found.match(/^\[\d+\]/gm)).toHaveLength(searching.turn.hits.length);
  });
});

describe('the budget the three tools share', () => {
  it('lets the last allowed look through and says it was the last, then refuses without touching the sources', async () => {
    const { run, seen, turn } = kit({}, {}, { calls: 3, tokens: 100_000 });
    expect(await run('list_sources', {})).not.toMatch(/budget/);
    expect(await run('search_sources', { query: 'a' })).not.toMatch(/budget/);
    const last = await run('read_source', { source_id: 'src_1', limit: 600 });
    expect(last).toMatch(/last look in this turn: the budget for looking at sources is spent/);
    expect(turn.spent).toBe(true);
    const searches = seen.searches.length;
    const contents = seen.contents.length;
    // A model that keeps going gets the same answer every time and nothing is read or searched.
    for (const args of [
      ['read_source', { source_id: 'src_1', limit: 600 }],
      ['search_sources', { query: 'b' }],
      ['list_sources', {}],
    ] as const)
      expect(await run(args[0], args[1])).toMatch(
        /used what you may spend on looking at sources in this turn \(3 looks\)/,
      );
    expect(seen.searches).toHaveLength(searches);
    expect(seen.contents).toHaveLength(contents);
    expect(turn.calls).toBe(3);
  });

  it('stops a model that loops on read_source', async () => {
    const { run, turn } = kit({}, {}, { calls: 4, tokens: 100_000 });
    const results: string[] = [];
    for (let i = 0; i < 9; i++) results.push(await run('read_source', { source_id: 'src_1', limit: 500 }));
    expect(results.filter((r) => r.startsWith('[1]'))).toHaveLength(4);
    expect(results[3]).toMatch(/budget for looking at sources is spent/);
    expect(results.slice(4).every((r) => /used what you may spend/.test(r))).toBe(true);
    expect(turn.calls).toBe(4);
  });

  it('counts tokens too: a read is cut to what is left, and a budget with too little left is spent', async () => {
    const { run, turn } = kit({}, {}, { calls: 50, tokens: 1_000 });
    const big = await run('read_source', { source_id: 'src_1', limit: 15_000 });
    // The budget is 1,000 tokens (4,000 characters): the read cannot pass it.
    expect(big.length).toBeLessThan(4_400);
    expect(big).toMatch(/budget for looking at sources is spent/);
    expect(turn.tokens).toBeLessThanOrEqual(1_100);
    expect(await run('read_source', { source_id: 'src_1', limit: 500 })).toMatch(/used what you may spend/);
  });

  it('a repeated query does not use the budget', async () => {
    const { run, turn } = kit({}, {}, { calls: 2, tokens: 100_000 });
    await run('search_sources', { query: 'same' });
    for (let i = 0; i < 5; i++)
      expect(await run('search_sources', { query: 'Same.' })).toMatch(/Already searched/);
    expect(turn.calls).toBe(1);
    expect(turn.spent).toBe(false);
  });
});

describe('when sources are given up front only', () => {
  it('the tools stay declared and answer that there is nothing to look up', async () => {
    const { run } = kit();
    const upFront = newSourceTurn('up_front');
    for (const [name, args] of [
      ['list_sources', {}],
      ['search_sources', { query: 'q' }],
      ['read_source', { source_id: 'src_1' }],
    ] as const)
      expect(await run(name, args, upFront)).toMatch(/gives you its sources up front/);
    expect(upFront.calls).toBe(0);
  });

  it('a thread with no notebook and no link has no sources', async () => {
    const { run } = kit({}, { own: null });
    expect(await run('list_sources', {})).toMatch(/not in a notebook/);
    expect(await run('search_sources', { query: 'q' })).toMatch(/not in a notebook/);
  });
});

describe('how a notebook’s sources reach the model', () => {
  const tools = { capabilities: ['tools'] };
  it('follows the notebook when it chose, if the model can call tools', () => {
    expect(resolveSourcesMode('look', tools, 'tiny')).toBe('look');
    expect(resolveSourcesMode('up_front', tools, 'best')).toBe('up_front');
    expect(resolveSourcesMode('both', tools, 'fast')).toBe('both');
  });
  it('is both for a model that calls tools well and up front for the rest, when nothing was chosen', () => {
    expect(resolveSourcesMode(null, tools, 'best')).toBe('both');
    expect(resolveSourcesMode(null, tools, 'balanced')).toBe('both');
    expect(resolveSourcesMode(null, tools, 'fast')).toBe('up_front');
    expect(resolveSourcesMode(null, tools, 'tiny')).toBe('up_front');
  });
  it('is always up front for a model without tools, whatever was chosen', () => {
    expect(resolveSourcesMode('look', { capabilities: [] }, 'best')).toBe('up_front');
    expect(resolveSourcesMode('both', undefined, 'best')).toBe('up_front');
  });
  it('tells the model it may look only when it may', () => {
    expect(lookNote('up_front', true)).toBe('');
    expect(lookNote('look', false)).toMatch(/Nothing was searched for you/);
    expect(lookNote('both', true)).toMatch(/go on from the ones above/);
    expect(lookNote('both', false)).toMatch(/look at the sources yourself/);
  });
  it('compares queries without case, spacing or a closing mark', () => {
    expect(normaliseQuery('  What  IS the weight? ')).toBe(normaliseQuery('what is the weight'));
  });
});

describe('whether a thread has a source it may read', () => {
  const own = (sourceIds?: string[]): SourceAccess => ({
    own: { notebookId: 'nbk_a', title: 'Pumps', sourceIds },
    linked: [],
    localOnly: false,
  });
  const list = async () => [source('src_1'), source('src_2', { context_level: 'off' })];

  it('is yes for a source that is on, and no outside a notebook', async () => {
    expect(await anyReadableSource(own(), list)).toBe(true);
    expect(await anyReadableSource({ own: null, linked: [], localOnly: false }, list)).toBe(false);
  });
  it('is no when every source is off, or the scope lists none of them', async () => {
    expect(await anyReadableSource(own(['src_2']), list)).toBe(false);
    expect(await anyReadableSource(own(['src_zzz']), list)).toBe(false);
    expect(await anyReadableSource(own(), async () => [])).toBe(false);
  });
  it('counts a source a link lends', async () => {
    const access: SourceAccess = {
      own: null,
      localOnly: false,
      linked: [
        { linkId: 'l', source: 'link', via: 'thread', notebookId: 'nbk_b', title: 'B', sourceIds: ['src_1'] },
      ],
    };
    expect(await anyReadableSource(access, list)).toBe(true);
  });
});
