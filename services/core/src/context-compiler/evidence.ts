/**
 * ------------------------------------------------------------------
 *  Title    |  The compiler's hold on retrieved passages
 *  Ref      |  M11 · conductor/retrieval.ts (`groundingFrom`, the
 *           |  numbering and wording) · the one call in the pipeline
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Choose which of the passages a search found go to the
 *           |  model, in the evidence room of the turn's mode, put the
 *           |  strongest at the start and end, and write a line for
 *           |  every passage the search returned.
 *  How      |  Same order as before the compiler: a source gives at
 *           |  most `perSource` passages and the search stops at k.
 *           |  Then a passage scoring below the mode's share of the
 *           |  best is left out as a low score, the rest are ranked by
 *           |  score and taken while they fit; the best one always
 *           |  goes in, so a small window never reads "nothing
 *           |  relevant" about a source that has an answer. The
 *           |  chosen passages are reordered and handed to
 *           |  groundingFrom, which numbers and words them as ever.
 *           |  The receipt is read back from what groundingFrom made,
 *           |  so a [n] in an answer and a line in the receipt agree.
 *  Note     |  A search's own score is on its own scale (fused ranks,
 *           |  or a reranker's), so the floor is a share of the best
 *           |  score, never a fixed number.
 * ------------------------------------------------------------------
 */

import { type ContextPartWrite, parseNoteChunk, type SearchHit, type SearchResponse } from '@nvx/contracts';
import { citationLabel } from '../conductor/citations';
import { capPerSource, type Grounding, groundingFrom, PASSAGE_CHARS } from '../conductor/retrieval';
import { approxTokens } from '../memory/inject';
import { type Candidate, compile } from './compile';
import type { MemoryPlan } from './memory';
import { strongestAtEnds } from './reorder';
import { MODES, sectionBudgets } from './table';

export const scoreOf = (h: SearchHit) => h.rerank_score ?? h.score;

/** What a passage costs in a request: its words (cut as the block cuts them), its heading line and its quotes. */
export function passageTokens(h: SearchHit): number {
  return approxTokens(
    `[00] ${h.source_title} · page 000 · summary\n"""\n${h.text.slice(0, PASSAGE_CHARS)}\n"""`,
  );
}

type Meta = Parameters<typeof groundingFrom>[1];

/**
 * Which of the passages a search found go to the model in this mode, and why the rest do not: the whole of
 * the choice, with no numbering and no record. The turn and "Test search" both read it, so what the panel
 * says would happen is what a turn does.
 */
export function chooseEvidence(
  hits: SearchHit[],
  limits: { k: number; perSource: number },
  plan: Pick<MemoryPlan, 'mode' | 'room'>,
  via?: ReadonlyMap<string, unknown>,
  /** RX1: the passage the fused ranking found best of all the stores' items goes in whatever the room. */
  mustId?: string,
) {
  const row = MODES[plan.mode];
  const room = sectionBudgets(plan.mode, plan.room).evidence;
  // The search already stopped at k and at perSource per source (the retriever and searchWithLinks), so the
  // hits it dropped there are not seen here; capping again holds a retriever that ignored the limits to them.
  const kept = capPerSource(hits, limits.k, limits.perSource);
  const best = kept.reduce((m, h) => Math.max(m, scoreOf(h)), 0);
  const isVia = (h: SearchHit) => !!via?.has(h.chunk_id);
  const first =
    kept.find((h) => h.chunk_id === mustId) ??
    kept.reduce<SearchHit | undefined>((b, h) => (!b || scoreOf(h) > scoreOf(b) ? h : b), undefined);
  const cands = kept.map(
    (h): Candidate => ({
      id: h.chunk_id,
      section: 'evidence',
      part: 'evidence',
      // NK2b: a paragraph of a note reads "Note title, ¶3" in the receipt, as it does in the citation.
      source: parseNoteChunk(h.chunk_id) ? citationLabel(h).slice(1, -1) : h.source_title,
      page: h.page,
      score: scoreOf(h),
      state: isVia(h) ? 'linked' : h.kind === 'insight' ? 'summary' : 'confirmed',
      tokens: passageTokens(h),
      tier: 0,
      rank: scoreOf(h),
      ...(best > 0 && scoreOf(h) < best * row.floor && { hold: 'low_score' as const }),
      ...(h === first && { must: true }),
    }),
  );
  const got = compile(cands, { rules: 0, facts: 0, recent: 0, evidence: room });
  const byId = new Map(kept.map((h) => [h.chunk_id, h] as const));
  const chosen = got.chosen
    .map((c) => byId.get(c.id) as SearchHit)
    .sort((a, b) => scoreOf(b) - scoreOf(a) || a.chunk_id.localeCompare(b.chunk_id));
  return { got, chosen, room };
}

/**
 * Choose, order and number the passages. `write` is given the receipt lines of this read; it never throws
 * into the turn (the caller logs a failure to keep it).
 */
export async function groundCompiled(
  response: SearchResponse,
  limits: { k: number; perSource: number },
  plan: MemoryPlan,
  meta: Meta,
  write: (w: ContextPartWrite) => Promise<void>,
  mustId?: string,
): Promise<Grounding> {
  const { got, chosen, room } = chooseEvidence(response.hits, limits, plan, meta.via, mustId);
  const grounding = groundingFrom(
    { ...response, hits: strongestAtEnds(chosen) },
    // The compiler already fitted the room: the block's own cut must not cut again.
    { ...meta, blockChars: Number.POSITIVE_INFINITY },
  );
  const marker = new Map(grounding.trace.hits.map((h) => [h.chunk_id, h.marker] as const));
  await write({
    part: 'evidence',
    items: got.items.map((i) => ({ ...i, marker: marker.get(i.id) ?? null })),
    mode: plan.mode,
    mode_reason: plan.reason,
    window: plan.window,
    room: plan.room,
    budgets: { rules: 0, facts: 0, recent: 0, evidence: room },
  });
  return grounding;
}
