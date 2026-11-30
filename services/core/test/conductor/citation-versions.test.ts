/**
 * A citation keeps pointing at the version it quoted (SR2): the version rides from the search hit
 * to the citation_ref, an answer written before it was recorded is read from its chunk id, a
 * summary has none, and the integrity check hands the version back with the state.
 */
import type { PassageCheckResponse, RetrievalTrace, SearchHit, SearchResponse } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { applyCitations } from '../../src/conductor/citations';
import { groundingFrom } from '../../src/conductor/retrieval';
import { MemoryTombstoneStore, passageHash, sourceIntegrity } from '../../src/knowledge/integrity';

const hit = (over: Partial<SearchHit>): SearchHit => ({
  kind: 'chunk',
  chunk_id: 'src_ab:3:1',
  source_id: 'src_ab',
  source_title: 'Manual',
  text: 'The P-300 pump moves 42 litres a minute.',
  heading_path: [],
  page: 4,
  char_start: 10,
  char_end: 50,
  score: 1,
  rerank_score: null,
  ranks: { vector: 1, text: 1 },
  ...over,
});

function cited(hits: SearchHit[]) {
  const res: SearchResponse = { hits, mode: 'hybrid', embedder: 'x', ms: 1 };
  const g = groundingFrom(res, { query: 'q', notebookId: 'nb', notebookTitle: 'N' });
  const out = applyCitations(
    [
      {
        type: 'text',
        text: hits.map((_, i) => `A fact stated here at length enough [${i + 1}].`).join('\n\n'),
      },
    ],
    g.trace as RetrievalTrace,
    new Map(g.spans),
  );
  return out.parts.flatMap((p) => (p.type === 'citation_ref' ? [p] : []));
}

describe('the version a citation records', () => {
  it('is the hit version, and the chunk id version when the search did not say', () => {
    const refs = cited([hit({ version: 2 }), hit({ chunk_id: 'src_cd:5:0', source_id: 'src_cd' })]);
    expect(refs.map((r) => r.version)).toEqual([2, 5]);
  });

  it('is nothing for a summary, which has no version', () => {
    const refs = cited([hit({ kind: 'insight', chunk_id: 'ins_src_ab_summary', version: null })]);
    expect(refs[0]).not.toHaveProperty('version');
  });
});

describe('the integrity check', () => {
  const fakeKn = (items: Partial<PassageCheckResponse['items'][number]>[]) => ({
    post: async <T>() =>
      ({
        items: items.map((i) => ({
          ref: 'src_ab:2:1',
          source_id: 'src_ab',
          state: 'changed',
          source_title: 'Manual',
          deleted_at: null,
          ...i,
        })),
      }) as T,
  });

  it('hands back the version it quoted, the current one, and whether the quoted one can still be opened', async () => {
    const check = sourceIntegrity({
      workspaceId: 'w',
      tombstones: new MemoryTombstoneStore(),
      kn: fakeKn([{ cited_version: 2, current_version: 4, version_kept: true }]) as never,
    });
    const [c] = await check.check([
      { ref: 'src_ab:2:1', source_id: 'src_ab', text_sha256: passageHash('x'), version: 2 },
    ]);
    expect(c).toMatchObject({ state: 'changed', cited_version: 2, current_version: 4, version_kept: true });
  });

  it('reads the version from the chunk id of an older citation when Knowledge does not say', async () => {
    const check = sourceIntegrity({
      workspaceId: 'w',
      tombstones: new MemoryTombstoneStore(),
      kn: fakeKn([{}]) as never,
    });
    const [c] = await check.check([{ ref: 'src_ab:2:1', source_id: 'src_ab', text_sha256: null }]);
    expect(c).toMatchObject({ cited_version: 2, current_version: null, version_kept: false });
  });

  it('sends the version on to Knowledge', async () => {
    let sent: unknown;
    const check = sourceIntegrity({
      workspaceId: 'w',
      tombstones: new MemoryTombstoneStore(),
      kn: {
        post: async (_p: string, b: unknown) => {
          sent = b;
          return { items: [] };
        },
      } as never,
    });
    await check.check([{ ref: 'src_ab:2:1', source_id: 'src_ab', text_sha256: null, version: 2 }]);
    expect(JSON.stringify(sent)).toContain('"version":2');
  });
});
