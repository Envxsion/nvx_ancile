/**
 * ------------------------------------------------------------------
 *  Title    |  Store adapter: what NVX Ancile has learned (signals)
 *  Ref      |  RX1 · signals/service.ts · signals/lesson.ts (MM1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When the models answering this turn have been
 *           |  corrected again and again on this kind of task, say so
 *           |  in the words the lesson already has, so the answer is
 *           |  written with the care that pattern asked for, before
 *           |  the person has confirmed it as a note.
 *  How      |  For each model in play and this turn's task kind, the
 *           |  signal record is read (this notebook's own when it has
 *           |  enough, else the one shared); a count of corrections at
 *           |  or over PATTERN_AT is a lesson, worded by
 *           |  `patternLesson`, the same sentence a proposed model
 *           |  quirk carries. Relevance is by definition: the lesson is
 *           |  about this model and this kind of task, so the score is
 *           |  the count against twice the line, never a guess from the
 *           |  question's words.
 *  Note     |  A suggestion, never confirmed. A private notebook's own
 *           |  record is private; the shared record is not. No model
 *           |  is called and no text of anyone's is read here.
 * ------------------------------------------------------------------
 */

import type { RetrievalCandidate, SignalRecord } from '@nvx/contracts';
import { approxTokens } from '../../memory/inject';
import { patternLesson } from '../../signals/lesson';
import { PATTERN_AT } from '../../signals/service';
import type { StoreAdapter } from '../types';

export interface SignalsAdapterDeps {
  /** A model's record for a task kind (SignalService.recordOf). */
  recordOf(model: string, task: string, notebookId: string | null): SignalRecord;
  /** A model's name, as people read it. */
  nameOf(model: string): string;
  /** The signal layer has been read from the database (a turn must not wait for it). */
  ready?: () => boolean;
}

export function signalsAdapter(d: SignalsAdapterDeps): StoreAdapter {
  return {
    store: 'signals',
    reach: 'local',
    async ask(ctx) {
      if (d.ready && !d.ready()) return [];
      const out: RetrievalCandidate[] = [];
      for (const model of [...new Set(ctx.modelIds)]) {
        const rec = d.recordOf(model, ctx.taskClass, ctx.notebookId);
        const corrected = Math.round(rec.counts.corrected ?? 0);
        if (corrected < PATTERN_AT) continue;
        const text = patternLesson({ subject: model, task: ctx.taskClass, corrected }, d.nameOf(model)).text;
        const own = rec.scope !== 'global';
        out.push({
          id: `signals:${model}|${ctx.taskClass}`,
          store: 'signals',
          text,
          score: Math.min(1, corrected / (PATTERN_AT * 2)),
          tokens: approxTokens(text) + 1,
          provenance: {
            label: `What NVX Ancile has learned about ${d.nameOf(model)}`,
            ref: `${model}|${ctx.taskClass}`,
            page: null,
            notebook_id: own ? rec.scope : null,
            thread_id: null,
            state: 'suggested',
            by_you: false,
            at: rec.last_at,
          },
          // A notebook's own record stays with it unless it is open; the shared one is not any notebook's.
          private: own ? await ctx.isPrivate({ notebookId: rec.scope }).catch(() => true) : false,
          embedder: null,
        });
      }
      return out.sort((a, b) => b.score - a.score).slice(0, ctx.limit);
    },
  };
}
