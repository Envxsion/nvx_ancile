/**
 * ------------------------------------------------------------------
 *  Title    |  What kind of question is this?
 *  Ref      |  WB2 §2 (Defaults by kind of question)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Pick the engines a question asks first: academic, code,
 *           |  news, reference or general.
 *  How      |  Free rules on the words, in that order; anything they
 *           |  do not place is general.
 *  Note     |  TODO(phase-5): DM1, a decision model when the rules are
 *           |  unsure (two kinds match, or none and the query is long).
 * ------------------------------------------------------------------
 */

import type { WebSearchKind } from '@nvx/contracts';

const ACADEMIC =
  /\b(paper|papers|study|studies|journal|doi|arxiv|preprint|meta-analysis|systematic review|clinical trials?|citations?|peer[- ]reviewed|et al\.?|abstract|thesis|pubmed|randomi[sz]ed)\b|\b10\.\d{4,9}\//i;
const CODE =
  /\b(error|exception|stack ?trace|traceback|npm|pnpm|pip|cargo|typescript|javascript|python|rust|golang|java|kotlin|c\+\+|c#|regex|function|library|package|compiler?|segfault|github|repository|repo|docker|kubernetes|sql|api|sdk|cli|bug|undefined is not)\b|\w\(\)|=>|::|\.(js|ts|tsx|py|rs|go|java|rb)\b/i;
const NEWS =
  /\b(news|latest|today|yesterday|this week|breaking|announced?|election|headlines?|just released)\b/i;
const REFERENCE =
  /^(who|what|where|when) (is|was|were|are|did)\b|\b(define|definition|meaning of|capital of|population of|born|biography|isbn|located|map of|novel|author of)\b/i;

export function kindOf(query: string): WebSearchKind {
  const q = query.trim();
  if (ACADEMIC.test(q)) return 'academic';
  if (CODE.test(q)) return 'code';
  if (NEWS.test(q)) return 'news';
  if (REFERENCE.test(q)) return 'reference';
  return 'general';
}
