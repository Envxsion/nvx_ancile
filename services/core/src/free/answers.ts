/**
 * ------------------------------------------------------------------
 *  Title    |  Which free offer answered
 *  Ref      |  FR1b · spec FR1b · explain/assemble.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Remember, for the Why panel, that a free offer answered
 *           |  a run and how its provider treated the data when it did,
 *           |  so the panel can say "a free offer" with the terms badge
 *           |  and a later change of terms never rewrites an answer.
 *  How      |  The gateway's observer tells us of each finished call;
 *           |  a call by a free offer (free/reader.ts freeOfferOf) is
 *           |  kept as the run, the model and the terms as they read
 *           |  then. The last hundred are saved with the settings
 *           |  (free.answers), so a restart keeps them. of() is what
 *           |  GET /messages/:id/explain asks, by the message's run
 *           |  and model.
 *  Note     |  Only ids, the offer's name and its public terms: no
 *           |  prompt, no answer, no key. A deleted thread leaves at
 *           |  most a run id here until a hundred newer ones push it
 *           |  out.
 * ------------------------------------------------------------------
 */

import { ExplainFree, type ModelConfig } from '@nvx/contracts';
import type { FinishedCall } from '../gateway/gateway';
import { logFor } from '../obs/logger';
import { SETTING, type SettingsStore } from '../settings';
import { FreeReader } from './reader';

const log = logFor('free-answers');

/** How many answers are remembered. */
export const KEEP_ANSWERS = 100;

interface Row {
  run_id: string;
  model_id: string;
  free: ExplainFree;
}

export class FreeAnswers {
  private rows: Row[] | null = null;
  private writing: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly settings: SettingsStore,
    private readonly reader: FreeReader,
    private readonly isLocal: (m: ModelConfig) => boolean,
  ) {}

  private async load(): Promise<Row[]> {
    if (this.rows) return this.rows;
    const saved = await this.settings.get<unknown>(SETTING.freeAnswers);
    const rows: Row[] = [];
    // A row that no longer fits the contract (an older build wrote it) is dropped, never trusted.
    for (const r of Array.isArray(saved) ? (saved as Partial<Row>[]) : []) {
      const free = ExplainFree.safeParse(r?.free);
      if (free.success && typeof r.run_id === 'string' && typeof r.model_id === 'string')
        rows.push({ run_id: r.run_id, model_id: r.model_id, free: free.data });
    }
    this.rows = rows;
    return rows;
  }

  /** The gateway's `finished` hook: a free offer that answered is remembered with its terms of the day. */
  finished = (c: FinishedCall): void => {
    if (!c.runId) return;
    const offer = this.reader.freeOfferOf(c.model, this.isLocal(c.model));
    if (!offer) return;
    const row: Row = { run_id: c.runId, model_id: c.model.id, free: FreeReader.termsOf(offer) };
    this.writing = this.writing
      .then(async () => {
        const rows = await this.load();
        const next = [
          ...rows.filter((r) => !(r.run_id === row.run_id && r.model_id === row.model_id)),
          row,
        ].slice(-KEEP_ANSWERS);
        this.rows = next;
        await this.settings.set(SETTING.freeAnswers, next);
      })
      .catch((err: unknown) => {
        log.warn({ err: (err as Error).message }, 'a free answer could not be remembered');
      });
  };

  /** The free offer that wrote this answer, as it read when it did; null when none did or none is on record. */
  async of(m: { run_id: string | null; model_id: string | null }): Promise<ExplainFree | null> {
    if (!m.run_id || !m.model_id) return null;
    await this.writing;
    const rows = await this.load();
    return rows.find((r) => r.run_id === m.run_id && r.model_id === m.model_id)?.free ?? null;
  }
}
