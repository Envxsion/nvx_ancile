/**
 * ------------------------------------------------------------------
 *  Title    |  Where the answering model changes
 *  Ref      |  MI1 (spec SB4)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two pure answers about a thread's messages: where a
 *           |  seam line goes (an answer written by a different model
 *           |  than the answer before it), and which messages remain
 *           |  when the person chose "Show only <model>".
 *  How      |  A seam is drawn before an answer when the previous
 *           |  visible answer has another model id. An answer that
 *           |  came after a fallback names the model that really
 *           |  answered (modelId), so the seam is honest. Under a
 *           |  filter, an answer by another model is hidden, and so
 *           |  is a question all of whose answers are hidden; a
 *           |  question still waiting for its answer stays.
 *  Note     |  The filter lives in thread/modelFilter.ts and is a
 *           |  view only: nothing is deleted or sent differently.
 * ------------------------------------------------------------------
 */

import type { MessageView } from '../lib/types';

export interface Seam {
  /** The model of the answer before, or null when it is not known. */
  from: string | null;
  to: string;
}

const isRow = (m: MessageView) => !m.folded && !m.cc;

/** The ids hidden by showing only one model's answers; empty when `only` is null. */
export function hiddenUnder(messages: readonly MessageView[], only: string | null): Set<string> {
  const hidden = new Set<string>();
  if (!only) return hidden;
  const rows = messages.filter(isRow);
  for (let i = 0; i < rows.length; i++) {
    const m = rows[i] as MessageView;
    if (m.role === 'assistant') {
      if (m.modelId !== only) hidden.add(m.id);
      continue;
    }
    // A question: look at the answers that follow it, up to the next question.
    let answers = 0;
    let shown = 0;
    for (let j = i + 1; j < rows.length && (rows[j] as MessageView).role === 'assistant'; j++) {
      answers++;
      if ((rows[j] as MessageView).modelId === only) shown++;
    }
    if (answers > 0 && shown === 0) hidden.add(m.id);
  }
  return hidden;
}

/** A seam for each answer written by a different model than the visible answer before it. */
export function seamsOf(messages: readonly MessageView[], hidden: ReadonlySet<string>): Map<string, Seam> {
  const out = new Map<string, Seam>();
  let last: string | null | undefined;
  for (const m of messages) {
    if (!isRow(m) || m.role !== 'assistant' || hidden.has(m.id)) continue;
    if (m.modelId && last && last !== m.modelId) out.set(m.id, { from: last, to: m.modelId });
    if (m.modelId) last = m.modelId;
  }
  return out;
}
