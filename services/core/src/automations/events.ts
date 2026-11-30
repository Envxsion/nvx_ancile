/**
 * ------------------------------------------------------------------
 *  Title    |  Event triggers for your own automations
 *  Ref      |  DESIGN.md §13.6 (A3, RL3, TM3) · docs/errors.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Start an automation when something happens (a source
 *           |  was added, an answer finished, a fact-check did not
 *           |  hold, a node went idle) instead of on a clock.
 *  How      |  `emit` is the one door. The check is plain code, no
 *           |  model: the event must match the automation's event and
 *           |  notebook. A burst is debounced into one run that says
 *           |  how many events it stands for. A daily cap stops a
 *           |  recurring worker that keeps finding work. An event that
 *           |  came from an automation's own run is dropped (an
 *           |  automation never starts itself or a chain), and one that
 *           |  arrives while its automation is running waits for it.
 *           |  `eventsFromBus` turns the bus's topics into events.
 *  Note     |  The timer exists only while a burst is waiting.
 *           |  fact_check_failed comes from the fact-check hook in
 *           |  `wiring.ts`. TODO(phase-5): node_idle has no feed yet
 *           |  (the Controller does not publish it); it goes through
 *           |  `emit` when it does.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import type { AutomationEvent } from '@nvx/contracts';
import { AutomationEventTrigger } from '@nvx/contracts';
import { logFor } from '../obs/logger';

const log = logFor('automations');

export interface AutomationEventIn {
  event: AutomationEvent;
  notebook_id: string | null;
  /** The event came out of an automation's own run: never starts another (no loops). */
  from_automation?: boolean;
}

export interface Listener {
  id: string;
  trigger: AutomationEventTrigger;
  runsToday: number;
}

export interface TriggerRunner {
  eventListeners(): Promise<Listener[]>;
  fire(
    id: string,
    event: { event: string; notebook_id: string | null; count: number },
  ): Promise<string | null>;
}

export interface TriggerOpts {
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  /** An automation hit its daily cap: tell the person once a day. */
  onCapped?: (id: string) => void;
}

/** The automations that listen for an event, with how many runs they had today (kept in their saved state). */
export function triggerRunner(
  runner: {
    rows(): Promise<
      {
        id: string;
        origin: string;
        enabled: boolean;
        cron: string | null;
        kind: string;
        config: Record<string, unknown>;
        state?: Record<string, unknown> | null;
      }[]
    >;
    fire: TriggerRunner['fire'];
  },
  now: () => Date = () => new Date(),
): TriggerRunner {
  return {
    fire: (id, e) => runner.fire(id, e),
    async eventListeners() {
      const day = now().toISOString().slice(0, 10);
      const out: Listener[] = [];
      for (const row of await runner.rows()) {
        if (row.origin !== 'user' || !row.enabled || row.cron) continue;
        const t = AutomationEventTrigger.safeParse(row.config.trigger);
        if (!t.success) continue;
        const ev = (row.state?._ev ?? {}) as { day?: string; n?: number };
        out.push({ id: row.id, trigger: t.data, runsToday: ev.day === day ? (ev.n ?? 0) : 0 });
      }
      return out;
    },
  };
}

export class EventTriggers {
  private pending = new Map<string, { count: number; event: AutomationEventIn; timer: unknown }>();
  private cappedToday = new Set<string>();
  private readonly setT: NonNullable<TriggerOpts['setTimer']>;
  private readonly clearT: NonNullable<TriggerOpts['clearTimer']>;

  constructor(
    private readonly runner: TriggerRunner,
    private readonly opts: TriggerOpts = {},
  ) {
    this.setT =
      opts.setTimer ??
      ((fn, ms) => {
        const t = setTimeout(fn, ms);
        t.unref();
        return t;
      });
    this.clearT = opts.clearTimer ?? ((t) => clearTimeout(t as NodeJS.Timeout));
  }

  async emit(e: AutomationEventIn): Promise<void> {
    if (e.from_automation) return;
    let listeners: Listener[];
    try {
      listeners = await this.runner.eventListeners();
    } catch (err) {
      log.warn({ err }, 'event triggers could not read the automations');
      return;
    }
    for (const l of listeners) {
      if (l.trigger.event !== e.event) continue;
      if (l.trigger.notebook_id && l.trigger.notebook_id !== e.notebook_id) continue;
      const p = this.pending.get(l.id);
      if (p) this.clearT(p.timer);
      const count = (p?.count ?? 0) + 1;
      this.pending.set(l.id, {
        count,
        event: e,
        timer: this.setT(() => void this.flush(l.id), l.trigger.debounce_seconds * 1000),
      });
    }
  }

  /** Waiting bursts (for the tests and the shutdown). */
  waiting(): number {
    return this.pending.size;
  }

  stop(): void {
    for (const p of this.pending.values()) this.clearT(p.timer);
    this.pending.clear();
  }

  async flush(id: string): Promise<void> {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    const l = (await this.runner.eventListeners().catch(() => [])).find((x) => x.id === id);
    if (!l) return;
    if (l.runsToday >= l.trigger.daily_cap) {
      if (!this.cappedToday.has(id)) {
        this.cappedToday.add(id);
        this.opts.onCapped?.(id);
      }
      return;
    }
    this.cappedToday.delete(id);
    const r = await this.runner.fire(id, {
      event: p.event.event,
      notebook_id: p.event.notebook_id,
      count: p.count,
    });
    // It was still running: the events wait for it, as one more burst.
    if (r === 'busy')
      this.pending.set(id, {
        ...p,
        timer: this.setT(() => void this.flush(id), l.trigger.debounce_seconds * 1000),
      });
  }
}

/** What the bus carries that we turn into events. Resolvers answer "which notebook" and "did an automation start it". */
export interface BusFeedDeps {
  notebookOfSource(sourceId: string): Promise<string | null>;
  notebookOfThread(threadId: string): Promise<string | null>;
  /** The run came out of an automation (run ledger's automation_id). */
  runFromAutomation(runId: string): Promise<boolean>;
}

type Msg = { topic: string; payload: unknown };

export function eventsFromBus(deps: BusFeedDeps, emit: (e: AutomationEventIn) => Promise<void>) {
  return async (m: Msg): Promise<void> => {
    const p = (m.payload ?? {}) as Record<string, unknown>;
    try {
      if (m.topic === 'source.progress' && p.status === 'ready' && typeof p.source_id === 'string') {
        await emit({ event: 'source_added', notebook_id: await deps.notebookOfSource(p.source_id) });
      } else if (m.topic === 'run.updated' && p.status === 'succeeded' && typeof p.run_id === 'string') {
        const thread = typeof p.thread_id === 'string' ? p.thread_id : null;
        await emit({
          event: 'answer_finished',
          notebook_id: thread ? await deps.notebookOfThread(thread) : null,
          from_automation: await deps.runFromAutomation(p.run_id),
        });
      }
    } catch (err) {
      log.warn({ err }, 'an event for the automations could not be read');
    }
  };
}

/** A made-up event for each kind, used by Test run so nothing real is read or touched (pinned). */
export const SAMPLE_EVENTS: Record<
  AutomationEvent,
  { event: AutomationEvent; notebook: string; what: string }
> = {
  source_added: { event: 'source_added', notebook: 'Sample notebook', what: 'A source finished indexing.' },
  answer_finished: { event: 'answer_finished', notebook: 'Sample notebook', what: 'An answer finished.' },
  fact_check_failed: {
    event: 'fact_check_failed',
    notebook: 'Sample notebook',
    what: 'A claim did not hold.',
  },
  node_idle: { event: 'node_idle', notebook: 'Sample notebook', what: 'A node has been idle.' },
  note_changed: { event: 'note_changed', notebook: 'Sample notebook', what: 'A note was changed.' },
};

/**
 * The notebook a source belongs to. Knowledge's `GET /sources/:id` carries no notebook (membership is its
 * notebook_sources table, read through `GET /notebooks/:id/sources`), so look through the notebooks. The first
 * that holds the source wins; none, or a Knowledge that does not answer, is null (a notebook-filtered trigger then
 * does not match; one for any notebook still does).
 */
export async function notebookOfSource(
  kn: { get<T>(path: string): Promise<T> },
  notebookIds: () => Promise<string[]>,
  sourceId: string,
): Promise<string | null> {
  for (const id of await notebookIds().catch(() => [] as string[])) {
    const r = await kn
      .get<{ id: string }[] | { items: { id: string }[] }>(`/notebooks/${encodeURIComponent(id)}/sources`)
      .catch(() => null);
    const list = !r ? [] : Array.isArray(r) ? r : r.items;
    if (list.some((x) => x.id === sourceId)) return id;
  }
  return null;
}
