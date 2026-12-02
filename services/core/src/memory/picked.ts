/**
 * ------------------------------------------------------------------
 *  Title    |  Retrieved notes chosen by the retrieval planner
 *  Ref      |  RX1 · memory/service.ts (`pack`) · context-compiler/retrieve.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The lessons and standards read for a question used to be
 *           |  chosen here by word overlap. The retrieval planner now
 *           |  finds them across all stores, by meaning when a local
 *           |  model is ready, and hands `pack` its choice.
 *  How      |  `PackRequest.picked` maps `path#key` to the relevance the
 *           |  planner gave. Present: only those notes are read (an
 *           |  empty map reads none), in that order; the planner has
 *           |  already held each to its own abstain gate, so the word
 *           |  bar is not applied again. Absent: word overlap and the
 *           |  relevance bar, as before. Either way `pack` still skips
 *           |  stale, taken-back and replaced notes: this decides
 *           |  relevance only, never what may be offered.
 * ------------------------------------------------------------------
 */

import { clearsBar } from './gates';
import { similarity } from './index';

export interface PickedRequest {
  query: string;
  picked?: ReadonlyMap<string, number> | undefined;
}

/** How relevant a note is to the question; -1 for a note the planner did not pick. */
export const retrievedScore = (req: PickedRequest, path: string, key: string, text: string): number =>
  req.picked ? (req.picked.get(`${path}#${key}`) ?? -1) : similarity(req.query, text);

/** Whether a note's relevance is enough to be read: the planner's pick, or the word bar. */
export const retrievedPasses = (req: PickedRequest, score: number): boolean =>
  req.picked ? score >= 0 : clearsBar(score);
