/**
 * ------------------------------------------------------------------
 *  Title    |  Decisions per run, on the run ledger
 *  Ref      |  spec R1 · DESIGN.md §5.11 · RL1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Count what settled each permission decision of a run
 *           |  (the rung: a floor, a grant, the read-only list, the
 *           |  run's cache, the rules, a model or a person), how many
 *           |  reached a model, and how many asked because the run
 *           |  reached its cap on model decisions. Auto mode reads the
 *           |  count to keep under the cap; the run ledger keeps it.
 *  How      |  One writer for every gate (and for engines' own
 *           |  decisions, EH1d): note() bumps the run's tally in memory
 *           |  and writes it to core.run_ledger.decisions shortly
 *           |  after (coalesced per run). A run seen for the first time
 *           |  since a restart starts from what the ledger kept, so a
 *           |  resumed run keeps its count.
 *  Note     |  Counts only: no arguments, no text. A tally that cannot
 *           |  be written never changes a decision.
 * ------------------------------------------------------------------
 */

import {
  type DecisionRung,
  DecisionTally,
  EMPTY_TALLY,
  settledWithoutModel,
  tallyDecision,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import { logFor } from '../obs/logger';

const log = logFor('decision-tally');

export interface TallyStore {
  read(runId: string): Promise<DecisionTally | null>;
  write(runId: string, tally: DecisionTally): Promise<void>;
}

export class PgTallyStore implements TallyStore {
  constructor(private readonly sql: Sql) {}

  async read(runId: string) {
    const [row] = await this.sql<{ decisions: unknown }[]>`
      select decisions from core.run_ledger where run_id = ${runId}`;
    const parsed = DecisionTally.safeParse(row?.decisions);
    return parsed.success ? parsed.data : null;
  }

  async write(runId: string, tally: DecisionTally) {
    await this.sql`
      update core.run_ledger set decisions = ${this.sql.json(tally as never)} where run_id = ${runId}`;
  }
}

/** Runs kept in memory at once (the oldest is dropped; the ledger keeps it). */
const MAX_RUNS = 2_000;

export class DecisionTallies {
  private readonly tallies = new Map<string, DecisionTally>();
  private readonly loading = new Map<string, Promise<DecisionTally>>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly deps: { store?: TallyStore; flushMs?: number } = {}) {}

  private async load(runId: string): Promise<DecisionTally> {
    const have = this.tallies.get(runId);
    if (have) return have;
    let p = this.loading.get(runId);
    if (!p) {
      p = (async () => {
        const kept = this.deps.store ? await this.deps.store.read(runId).catch(() => null) : null;
        const t = this.tallies.get(runId) ?? kept ?? EMPTY_TALLY;
        this.tallies.set(runId, t);
        if (this.tallies.size > MAX_RUNS) this.tallies.delete(this.tallies.keys().next().value as string);
        return t;
      })().finally(() => this.loading.delete(runId));
      this.loading.set(runId, p);
    }
    return p;
  }

  /** One decision of a run, with what settled it; `capped` when it asked because the run reached its cap. */
  async note(runId: string, rung: DecisionRung, capped = false): Promise<void> {
    await this.load(runId);
    const t = this.tallies.get(runId) ?? EMPTY_TALLY;
    this.tallies.set(runId, tallyDecision(t, rung, capped));
    this.schedule(runId);
  }

  /** The run's tally so far. */
  async get(runId: string): Promise<DecisionTally> {
    return this.load(runId);
  }

  /** How many of the run's decisions reached a model (the cap counts these). */
  async modelDecisions(runId: string): Promise<number> {
    return (await this.load(runId)).model;
  }

  /** The share of the run's decisions settled without a model (EH1d's 90% check reads it). */
  async share(runId: string): Promise<number> {
    const t = await this.load(runId);
    return t.total ? t.without_model / t.total : 1;
  }

  private schedule(runId: string) {
    if (!this.deps.store || this.timers.has(runId)) return;
    const timer = setTimeout(() => {
      this.timers.delete(runId);
      void this.writeOne(runId);
    }, this.deps.flushMs ?? 250);
    timer.unref?.();
    this.timers.set(runId, timer);
  }

  private async writeOne(runId: string) {
    const t = this.tallies.get(runId);
    if (!t || !this.deps.store) return;
    await this.deps.store
      .write(runId, t)
      .catch((err) =>
        log.warn({ err: (err as Error).message, run_id: runId }, 'could not keep the decision tally'),
      );
  }

  /** Write every pending tally now (tests, and shutdown). */
  async flush(): Promise<void> {
    const ids = [...this.timers.keys()];
    for (const id of ids) {
      clearTimeout(this.timers.get(id));
      this.timers.delete(id);
    }
    await Promise.all(ids.map((id) => this.writeOne(id)));
  }
}

export { settledWithoutModel };
