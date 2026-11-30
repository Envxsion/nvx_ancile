/**
 * A reader that keeps its data on this computer (a private notebook, or a thread with data leaving
 * switched off) has its query embedded here (SR4): the flag travels from the turn, through the
 * links search, to the knowledge service, and the answer's note ("keyword search only") comes back.
 */
import type { SearchResponse } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { searchWithLinks } from '../../src/conductor/links';
import { DEFAULT_LIMITS, knowledgeRetriever, type Retriever } from '../../src/conductor/retrieval';

const empty: SearchResponse = { hits: [], mode: 'hybrid', embedder: 'local/x', ms: 1 };

describe('local-only search', () => {
  it('asks the retriever for local only, for the notebook and for every linked one', async () => {
    const asked: { notebookId: string; localOnly?: boolean | undefined }[] = [];
    const retriever: Retriever = {
      search: async (i) => {
        asked.push({ notebookId: i.notebookId, localOnly: i.localOnly });
        return { ...empty, note: i.notebookId === 'nb_own' ? 'kept_local' : null };
      },
    };
    const out = await searchWithLinks({
      retriever,
      workspaceId: 'w',
      query: 'q',
      limits: DEFAULT_LIMITS,
      own: { notebookId: 'nb_own' },
      linked: [{ linkId: 'l1', notebookId: 'nb_linked', title: 'Linked', sourceIds: null } as never],
      localOnly: true,
    });
    expect(asked).toEqual([
      { notebookId: 'nb_own', localOnly: true },
      { notebookId: 'nb_linked', localOnly: true },
    ]);
    expect(out.response.note).toBe('kept_local');
  });

  it('says nothing about it when the reader is not private', async () => {
    const asked: (boolean | undefined)[] = [];
    const retriever: Retriever = {
      search: async (i) => {
        asked.push(i.localOnly);
        return empty;
      },
    };
    await searchWithLinks({
      retriever,
      workspaceId: 'w',
      query: 'q',
      limits: DEFAULT_LIMITS,
      own: { notebookId: 'nb_own' },
      linked: [],
    });
    expect(asked).toEqual([undefined]);
  });

  it('sends the knowledge service local_only on the wire', async () => {
    const bodies: Record<string, unknown>[] = [];
    const kn = {
      post: async (_p: string, b: Record<string, unknown>) => {
        bodies.push(b);
        return empty;
      },
    } as never;
    const r = knowledgeRetriever(kn);
    await r.search({ workspaceId: 'w', notebookId: 'nb', query: 'q', k: 8, localOnly: true });
    await r.search({ workspaceId: 'w', notebookId: 'nb', query: 'q', k: 8 });
    expect(bodies[0]).toMatchObject({ local_only: true });
    expect(bodies[1]).not.toHaveProperty('local_only');
  });
});
