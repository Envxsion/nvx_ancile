/**
 * ------------------------------------------------------------------
 *  Title    |  The schedule card: show it, try it, make it, take it back
 *  Ref      |  roadmap DI1, GU1, A3 · DI3f
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn a model's proposal to "do this regularly" into a
 *           |  real automation only when the person presses Create,
 *           |  and show them first what it would do and cost.
 *  How      |  card() reads the stored spec, reads the time with the
 *           |  automations' own parser (parsePhrase), works out the
 *           |  next three runs with the same time rule the schedule
 *           |  list uses, and the likely cost of one run from the
 *           |  person's own usage. try() is the automations' test run
 *           |  (changes nothing, calls no model). create() asks the
 *           |  gate, claims the press (one only), and makes the
 *           |  automation through the route's own create; undo()
 *           |  deletes it. The person's edits (the words, the time)
 *           |  pass the same checker as the model's spec.
 *  Note     |  The model never reaches create(): it is called by the
 *           |  paired browser's press alone.
 * ------------------------------------------------------------------
 */

import {
  type AutomationTestRun,
  type CreateAutomationRequest,
  checkSurface,
  describeCron,
  type LastingState,
  nextRuns,
  readWhen,
  type ScheduleCard,
  type ScheduleEdits,
  type ScheduleSpec,
  type Surface,
  surfaceProblemsText,
} from '@nvx/contracts';
import type { OwnerAction } from '../../http/owner';
import { logFor } from '../../obs/logger';
import type { LastingBase } from './base';
import { lastingAlreadyMade, lastingBadEdit, lastingNothingToUndo, lastingNotReady } from './errors';
import type { Effect } from './store';

const COST_DAYS = 30;
/** PX4: the card waits this long for the cost figure, and keeps one for this long. */
const COST_WAIT_MS = 700;
const COST_KEEP_MS = 5 * 60_000;
const log = logFor('surface-schedule');
const DAY_MS = 86_400_000;

/** A name for the automation when the model gave none: the first words of the request. */
export const titleOf = (spec: ScheduleSpec): string => {
  const t = (spec.title ?? spec.request).replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 57).trimEnd()}...` : t;
};

export class ScheduleOps {
  constructor(private readonly b: LastingBase) {}

  private get auto() {
    const a = this.b.deps.hub.automations;
    if (!a) throw lastingNotReady('Automations');
    return a;
  }

  /** The stored spec with the person's edits on it, checked as the model's was. */
  private specOf(s: Surface, edits: ScheduleEdits = {}): ScheduleSpec {
    // `safety` is the person's word to the harm check, not a field of the proposal.
    const { safety: _safety, ...fields } = edits;
    const merged = {
      ...s.spec,
      ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)),
    };
    const c = checkSurface({ kind: 'schedule', spec: merged }, { byPerson: true });
    if (!c.ok) throw lastingBadEdit([surfaceProblemsText(c)]);
    return c.call.spec as ScheduleSpec;
  }

  /** PX4: the figure for a model, kept for a few minutes: a card and its previews ask for it again and again. */
  private readonly costs = new Map<string, { at: number; value: ScheduleCard['cost'] }>();
  private readonly costing = new Map<string, Promise<ScheduleCard['cost']>>();

  /**
   * What one run is likely to cost, from the person's last 30 days of answers. The usage query reads a month
   * of the whole ledger and can be slow on a big install, and a card must not wait for it: the card is drawn
   * with what is known (kept for 5 minutes) and, when the query is still running after COST_WAIT_MS, without
   * a figure, which the next draw has. How long it took is logged, so a slow card is a number, not a guess.
   */
  private async cost(model: string | null): Promise<ScheduleCard['cost']> {
    const none = { usd: null, answers: 0, days: COST_DAYS, model };
    const key = model ?? '';
    const kept = this.costs.get(key);
    if (kept && Date.now() - kept.at < COST_KEEP_MS) return kept.value;
    let run = this.costing.get(key);
    if (!run) {
      const started = Date.now();
      run = this.costNow(model).finally(() => {
        this.costing.delete(key);
        log.info({ ms: Date.now() - started }, 'schedule card: the cost figure was worked out');
      });
      this.costing.set(key, run);
      void run.then((value) => this.costs.set(key, { at: Date.now(), value })).catch(() => undefined);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<ScheduleCard['cost']>((resolve) => {
      timer = setTimeout(() => resolve(none), COST_WAIT_MS);
    });
    try {
      return await Promise.race([run.catch(() => none), late]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async costNow(model: string | null): Promise<ScheduleCard['cost']> {
    const none = { usd: null, answers: 0, days: COST_DAYS, model };
    const usage = this.b.deps.usage;
    if (!usage) return none;
    const to = this.b.now();
    const rows = await usage
      .rows({
        workspaceId: this.b.deps.surfaces.deps.workspaceId,
        tz: 'UTC',
        bucket: 'day',
        from: new Date(to.getTime() - COST_DAYS * DAY_MS),
        to: new Date(to.getTime() + 1),
      })
      .catch(() => []);
    const of = (m: string | null) => rows.filter((r) => r.answers > 0 && (m === null || r.model_id === m));
    const mine = model ? of(model) : [];
    const use = mine.length ? mine : of(null);
    const answers = use.reduce((n, r) => n + r.answers, 0);
    if (!answers) return none;
    const usd = use.reduce((n, r) => n + r.cost_usd, 0) / answers;
    return { usd, answers, days: COST_DAYS, model: mine.length ? model : null };
  }

  /** The card as it stands; with `edits` it is the card as the person's changes would make it (nothing is saved). */
  async card(id: string, e: Effect | null, edits?: ScheduleEdits): Promise<ScheduleCard> {
    const s = await this.b.load(id, 'schedule');
    const { safety: _safety, ...fields } = edits ?? {};
    const given = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    const spec = { ...s.spec, ...given } as unknown as ScheduleSpec;
    const zone = this.b.deps.hub.automations?.zone ?? 'UTC';
    const when = readWhen(spec.when);
    const next = when.ok ? nextRuns(when.cron, zone, this.b.now(), 3).map((d) => d.toISOString()) : [];
    const nbId = spec.where === 'anywhere' ? null : s.notebook_id;
    const nbTitle = nbId ? await this.b.deps.hub.automations?.notebookTitle(nbId).catch(() => null) : null;

    let state: LastingState = 'ready';
    let automation: ScheduleCard['automation'] = null;
    if (e) {
      state =
        e.state === 'working'
          ? 'working'
          : e.state === 'done'
            ? 'done'
            : e.state === 'conflict'
              ? 'ready'
              : e.state;
      if (e.state === 'done' && e.ref) {
        const v = await this.b.deps.hub.automations?.view(e.ref).catch(() => null);
        if (v)
          automation = {
            id: v.id,
            title: v.title,
            words: v.schedule_words,
            next: v.next_run_at,
            href: '/settings/extensions#automations',
          };
        else state = 'removed';
      }
    }
    return {
      kind: 'schedule',
      state,
      title: titleOf(spec),
      request: spec.request,
      when: {
        phrase: spec.when,
        words: when.ok ? describeCron(when.cron, { clock: '12h' }) : null,
        zone,
        next,
        problem: when.ok ? null : when.problem.message,
      },
      cost: await this.cost(spec.model ?? null),
      notebook: nbId ? { id: nbId, title: nbTitle ?? null } : null,
      model: spec.model ?? null,
      automation,
      outside: s.tainted,
      private: s.private,
    };
  }

  /** What one run would do, in lines, with nothing made, nothing sent and no model asked. */
  async tryOnce(id: string, edits: ScheduleEdits | undefined): Promise<AutomationTestRun> {
    const s = await this.b.load(id, 'schedule');
    const spec = this.specOf(s, edits);
    const w = readWhen(spec.when);
    if (!w.ok) throw lastingBadEdit([w.problem.message]);
    return this.auto.test(this.subject(s, spec, w.cron));
  }

  private subject(s: Surface, spec: ScheduleSpec, cron: string) {
    return {
      kind: 'ask_model',
      title: titleOf(spec),
      cron,
      enabled: true,
      config: {
        prompt: spec.request,
        notebook_id: spec.where === 'anywhere' ? null : s.notebook_id,
        model: spec.model ?? null,
        output: { kind: 'new_thread' },
      },
    };
  }

  /** The person pressed Create. Exactly one automation comes of any number of presses. */
  async create(id: string, edits: ScheduleEdits | undefined, owner: OwnerAction): Promise<ScheduleCard> {
    const s = await this.b.load(id, 'schedule');
    const spec = this.specOf(s, edits);
    const w = readWhen(spec.when);
    if (!w.ok) throw lastingBadEdit([w.problem.message]);
    const auto = this.auto;
    await this.b.allow(s, 'schedule.create', { when: w.cron, request: spec.request.slice(0, 200) });
    if (!(await this.b.deps.effects.claim(id, this.b.deps.surfaces.deps.workspaceId, 'schedule')))
      throw lastingAlreadyMade();
    try {
      const sub = this.subject(s, spec, w.cron);
      const made = await auto.create(
        {
          kind: 'ask_model',
          title: sub.title,
          cron: w.cron,
          config: sub.config,
          enabled: true,
          // SC3b: what the harm check asked for, when it did: the person's words and their decision.
          ...(edits?.safety && { safety: edits.safety }),
        } as CreateAutomationRequest,
        owner,
      );
      return this.card(
        id,
        await this.b.deps.effects.put(id, 'done', made.id, {
          title: made.title,
          words: made.schedule_words,
          next: made.next_run_at,
        }),
      );
    } catch (err) {
      await this.b.deps.effects.release(id);
      throw err;
    }
  }

  /** Undo: the automation it made is deleted. */
  async undo(id: string, owner: OwnerAction): Promise<ScheduleCard> {
    await this.b.load(id, 'schedule');
    const e = await this.b.deps.effects.get(id);
    if (e?.state !== 'done' || !e.ref) throw lastingNothingToUndo();
    await this.auto.remove(e.ref, owner);
    return this.card(
      id,
      await this.b.deps.effects.put(id, 'undone', e.ref, { title: e.detail.title ?? null }),
    );
  }

  /** Not now: nothing is made. The card can still be pressed later. */
  async decline(id: string): Promise<ScheduleCard> {
    await this.b.load(id, 'schedule');
    const e = await this.b.deps.effects.get(id);
    if (e?.state === 'done' || e?.state === 'working') throw lastingAlreadyMade();
    return this.card(id, await this.b.deps.effects.put(id, 'declined', null, {}));
  }
}
