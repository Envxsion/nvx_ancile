/**
 * ------------------------------------------------------------------
 *  Title    |  The call to free web search (DDGS) in Knowledge
 *  Ref      |  ROADMAP WB3 · docs/search.md (Free web search) ·
 *           |  services/knowledge/ancile_knowledge/websearch.py
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Core's one way to ask the Knowledge service for a DDGS
 *           |  search, as the layer's `ddgs` dependency.
 *  How      |  POST /kn/v1/websearch through the Knowledge client, in
 *           |  a retry from @nvx/resilience that tries once more only
 *           |  when the service itself did not answer (never for a
 *           |  throttled or blocked reply: those come back as a state
 *           |  and rest the engine). The request and the reply are
 *           |  checked against the contract.
 *  Note     |  Only the query leaves, and it is not logged here.
 * ------------------------------------------------------------------
 */

import { AncileError, DdgsReply, DdgsRequest, type DdgsRequestInput } from '@nvx/contracts';
import { retry } from '@nvx/resilience';
import type { KnowledgeClient } from '../knowledge/client';
import type { SettingsStore } from '../settings';
import { SearchRotation } from './rotation';
import type { LayerDeps } from './types';

/** What main.ts adds to the layer for free web search: the call to Knowledge, and the rotation's memory. */
export function searchFreeDeps(
  kn: Pick<KnowledgeClient, 'post'>,
  settings: SettingsStore,
): Pick<LayerDeps, 'ddgs' | 'rotation'> {
  return { ddgs: ddgsViaKnowledge(kn), rotation: new SearchRotation({ settings }) };
}

export function ddgsViaKnowledge(kn: Pick<KnowledgeClient, 'post'>) {
  return async (input: DdgsRequestInput, signal: AbortSignal): Promise<DdgsReply> => {
    const body = DdgsRequest.parse(input);
    const out = await retry(
      () => kn.post<unknown>('/websearch', body, { timeoutMs: Math.ceil(body.timeout_s * 1000) + 3_000 }),
      {
        maxAttempts: 2,
        baseMs: 150,
        signal,
        shouldRetry: (err) => err instanceof AncileError && err.code === 'knowledge.unavailable',
      },
    );
    return DdgsReply.parse(out);
  };
}
