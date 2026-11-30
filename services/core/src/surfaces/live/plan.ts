/**
 * ------------------------------------------------------------------
 *  Title    |  Surfaces: a plan that moves as the run works
 *  Ref      |  roadmap DI1, GU1 (DI3e) · HO2a (task state)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the plan a run wrote true: apply the short calls
 *           |  that move a step, let the person skip a step that has
 *           |  not started or stop the run at a step, put the files a
 *           |  step wrote under it, and say what the plan is now.
 *  How      |  The plan is stored once (core.surfaces). Each progress
 *           |  call changes one row of core.surface_progress under its
 *           |  lock and is answered in about 30 tokens: the next step,
 *           |  and any step the person skipped. Starting a step
 *           |  finishes the one before. At each change the run's real
 *           |  changed files (the worktree, or the undo store) are
 *           |  read and what is new since the last change is put
 *           |  under the step that was in progress; between changes
 *           |  the live read shows what is new now under the step
 *           |  doing. The task state follows: the plan lines
 *           |  (`plan.set`) and the next step (`next.set`), so a
 *           |  compaction or a handover carries them; a skip is the
 *           |  person's edit of the plan. Stop uses the run worker's
 *           |  own cancel, the same one `POST /runs/:id/cancel` calls.
 *  Note     |  A run that ends with steps left has an abandoned plan;
 *           |  one that writes a newer plan replaces this one; a plan
 *           |  with every step settled folds to a line in the Cockpit.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  asProgress,
  type CheckedSurface,
  PLAN_LIMITS,
  type PlanLive,
  type PlanLiveStep,
  type PlanSpec,
  type Surface,
} from '@nvx/contracts';
import type { SurfaceStore } from '../store';
import type { RunLife } from './changes';
import type { PlanProgressState, ProgressStore, StepProgress } from './progress';

/** What the task state needs to hear (HO2a's log, behind a small door so the plan does not import it). */
export interface PlanRecorder {
  /** The plan's steps as lines, and the line the run is on. `source` is who wrote it. */
  plan(runId: string, steps: string[], source: 'model' | 'person'): Promise<void>;
  next(runId: string, text: string, source: 'model' | 'person'): Promise<void>;
}

export interface PlanDeps {
  surfaces: SurfaceStore;
  progress: ProgressStore;
  workspaceId: string;
  runState(runId: string): Promise<RunLife>;
  /** The run's changed files as `path: signature`, now. */
  signatures(runId: string, fresh?: boolean): Promise<Record<string, string>>;
  recorder?: PlanRecorder;
  /** The run worker's cancel. */
  cancel?(runId: string): Promise<unknown>;
  now?: () => number;
}

interface CallCtx {
  runId?: string | undefined;
  callId?: string | undefined;
  scope?: { threadId?: string | null; notebookId?: string | null } | undefined;
}

const FILES_PER_STEP = 12;
const SETTLED = new Set(['done', 'skipped', 'failed']);

const refuse = (what_to_do: string) => ({ ok: false, what_to_do });
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);

export class PlanService {
  private readonly now: () => number;

  constructor(private readonly d: PlanDeps) {
    this.now = d.now ?? Date.now;
  }

  private stepsOf(s: Pick<Surface, 'spec'>): PlanSpec['steps'] {
    return (s.spec as unknown as PlanSpec).steps ?? [];
  }

  /* ---- the plan is stored -------------------------------------------------------------------- */

  /** A plan surface was stored: start its progress, replace the run's earlier plan, and tell the task state. */
  async created(row: Surface): Promise<string> {
    const steps = this.stepsOf(row);
    const seen = row.run_id ? await this.d.signatures(row.run_id).catch(() => ({})) : {};
    await this.d.progress.update(row.id, () => ({ steps: {}, seen }));
    if (row.run_id) {
      for (const older of await this.d.surfaces.forRun(row.run_id))
        if (older.kind === 'plan' && older.id !== row.id)
          await this.d.progress.update(older.id, (s) => ({ ...s, replaced: true }));
      await this.record(
        row.run_id,
        steps.map((s) => s.title),
        'model',
        steps[0]?.title,
      );
    }
    const ids = steps.map((s) => s.id);
    return `The plan is ${ids.join(', ')}. Move a step with {"kind":"plan","spec":{"step":"${ids[0]}","status":"doing"}}; leave "of" out.`;
  }

  private async record(runId: string, lines: string[], source: 'model' | 'person', next?: string) {
    if (!this.d.recorder) return;
    await this.d.recorder
      .plan(
        runId,
        lines.slice(0, PLAN_LIMITS.stepsMax).map((t) => cut(t, 200)),
        source,
      )
      .catch(() => undefined);
    // The next step is read off the plan, not chosen by the person: a skip must not freeze it as theirs.
    if (next) await this.d.recorder.next(runId, cut(next, 300), 'model').catch(() => undefined);
  }

  /* ---- a step moves ---------------------------------------------------------------------------- */

  /** The plan this run's call is about: the one named by `of`, else the run's own live plan. */
  private async target(of: string | undefined, ctx: CallCtx): Promise<Surface | { why: string }> {
    if (of) {
      const s = await this.d.surfaces.get(of, this.d.workspaceId);
      if (!s || s.kind !== 'plan')
        return { why: 'There is no plan with that id. Leave "of" out to move this run’s own plan.' };
      if (ctx.scope?.threadId && s.thread_id !== ctx.scope.threadId)
        return { why: 'That plan belongs to another thread.' };
      return s;
    }
    const mine = ctx.runId ? (await this.d.surfaces.forRun(ctx.runId)).filter((s) => s.kind === 'plan') : [];
    for (const s of mine.reverse()) if (!(await this.d.progress.get(s.id))?.state.replaced) return s;
    return {
      why: 'This run has no plan yet. Write it first: {"kind":"plan","spec":{"goal":"...","steps":[{"title":"..."}]}}.',
    };
  }

  /** A progress call from the run. Returns the tool's result. */
  async move(call: CheckedSurface, ctx: CallCtx): Promise<Record<string, unknown>> {
    const asked = asProgress(call.spec as never);
    const found = await this.target(asked.of, ctx);
    if ('why' in found) return refuse(found.why);
    const plan = found;
    const steps = this.stepsOf(plan);
    const ids = steps.map((s) => s.id);
    // A step may be named by its id, its number or its own words: models say "2" and "Update the imports".
    const p = { ...asked, step: resolveStep(steps, asked.step) ?? asked.step };
    if (!ids.includes(p.step))
      return refuse(`There is no step "${p.step}" in this plan. The steps are ${ids.join(', ')}.`);
    const cur = await this.d.progress.get(plan.id);
    if (cur?.state.replaced)
      return refuse('A newer plan replaced this one. Move the steps of the newer plan.');
    if (cur?.state.stopped_at)
      return refuse('The person stopped the run, so there is nothing more to do on this plan.');
    const was = cur?.state.steps[p.step];
    if (was?.state === 'skipped' && was.by === 'person')
      return refuse(
        `The person skipped step ${p.step}. Leave it out and go on to the next step${nextWaiting(ids, cur?.state, p.step) ? `, ${nextWaiting(ids, cur?.state, p.step)}` : ''}.`,
      );

    // What the run wrote since the last change goes under the step that was in progress.
    const now = plan.run_id ? await this.d.signatures(plan.run_id).catch(() => null) : null;
    const at = new Date(this.now()).toISOString();
    const out = await this.d.progress.update(plan.id, (s) => {
      const place = s.current ?? p.step;
      if (now) {
        const fresh = Object.keys(now).filter((f) => s.seen[f] !== now[f]);
        const owner: StepProgress = s.steps[place] ?? { state: 'doing', by: 'model', at, files: [] };
        s.steps[place] = owner;
        for (const f of fresh) if (!owner.files.includes(f)) owner.files.push(f);
        s.seen = now;
      }
      // Starting a step finishes the one before it, and so does finishing a later one (the run moved on).
      if (p.status === 'doing' || p.status === 'done')
        for (const [id, st] of Object.entries(s.steps))
          if (
            id !== p.step &&
            st.state === 'doing' &&
            st.by === 'model' &&
            (p.status === 'doing' || ids.indexOf(id) < ids.indexOf(p.step))
          )
            st.state = 'done';
      const keep = s.steps[p.step]?.files ?? [];
      const step: StepProgress = {
        state: p.status,
        by: 'model',
        at,
        files: keep,
        ...(p.note !== undefined && { note: p.note }),
      };
      s.steps[p.step] = step;
      s.current = p.step;
      return s;
    });
    const upNext = nextWaiting(ids, out.state, p.step);
    const left = ids.filter((id) => !SETTLED.has(out.state.steps[id]?.state ?? 'waiting')).length;
    if (plan.run_id && p.status === 'doing') {
      const title = steps.find((s) => s.id === p.step)?.title;
      if (title && this.d.recorder)
        await this.d.recorder.next(plan.run_id, cut(title, 300), 'model').catch(() => undefined);
    }
    const skipped = ids.filter(
      (id) => out.state.steps[id]?.state === 'skipped' && out.state.steps[id]?.by === 'person',
    );
    return {
      ok: true,
      step: p.step,
      status: p.status,
      ...(upNext && { next: upNext }),
      ...(skipped.length && { skipped_by_person: skipped }),
      ...(left === 0 && { plan: 'every step is settled' }),
      what_to_do: upNext
        ? `Carry on. Next: ${upNext}.`
        : left === 0
          ? 'The plan is settled. Say what you did in a sentence or two.'
          : 'Carry on.',
    };
  }

  /* ---- the person's own presses --------------------------------------------------------------- */

  /** Skip a step that has not started. */
  async skip(surfaceId: string, step: string): Promise<PlanLive> {
    const plan = await this.must(surfaceId);
    const steps = this.stepsOf(plan);
    const live = await this.live(plan);
    if (live.state !== 'working') throw cannotStop();
    if (!live.can_skip.includes(step)) throw cannotSkip(steps.some((s) => s.id === step));
    const at = new Date(this.now()).toISOString();
    await this.d.progress.update(plan.id, (s) => {
      s.steps[step] = { state: 'skipped', by: 'person', at, files: [] };
      return s;
    });
    if (plan.run_id) {
      // The skip is the person's edit of the plan: the lines left, written as theirs, and the next step with them.
      const after = await this.live(plan);
      const left = steps.filter(
        (st) => !SETTLED.has(after.steps.find((x) => x.id === st.id)?.state ?? 'waiting'),
      );
      await this.record(
        plan.run_id,
        steps
          .filter((st) => after.steps.find((x) => x.id === st.id)?.state !== 'skipped')
          .map((s) => s.title),
        'person',
        left[0]?.title,
      );
    }
    return this.live(plan);
  }

  /** Stop the run at a step. The run worker's own cancel, once; the plan says where. */
  async stop(surfaceId: string, step: string): Promise<PlanLive> {
    const plan = await this.must(surfaceId);
    const live = await this.live(plan);
    if (!live.can_stop) throw cannotStop();
    if (!live.steps.some((s) => s.id === step)) throw cannotSkip(false);
    await this.d.progress.update(plan.id, (s) => ({ ...s, stopped_at: step }));
    if (plan.run_id) await this.d.cancel?.(plan.run_id).catch(() => undefined);
    return this.live(plan);
  }

  private async must(id: string): Promise<Surface> {
    const s = await this.d.surfaces.get(id, this.d.workspaceId);
    if (!s || s.kind !== 'plan') throw notAPlan();
    return s;
  }

  /* ---- what is true now ------------------------------------------------------------------------ */

  async liveOf(id: string): Promise<PlanLive | null> {
    const s = await this.d.surfaces.get(id, this.d.workspaceId);
    return s && s.kind === 'plan' ? this.live(s) : null;
  }

  async live(plan: Pick<Surface, 'id' | 'run_id' | 'spec'>): Promise<PlanLive> {
    const got = await this.d.progress.get(plan.id);
    const st: PlanProgressState = got?.state ?? { steps: {}, seen: {} };
    const life = plan.run_id ? await this.d.runState(plan.run_id) : 'unknown';
    const steps = this.stepsOf(plan);
    const working = life === 'live';
    // What is new under the step doing since the last change: read now, not stored.
    let extra: string[] = [];
    const doing = Object.entries(st.steps).find(([, v]) => v.state === 'doing');
    // (Also after the run ended: what it wrote after its last move still belongs to the step it was on.)
    const place = doing?.[0] ?? st.current;
    if (place && plan.run_id && !st.replaced) {
      const now = await this.d.signatures(plan.run_id, false).catch(() => null);
      const own = st.steps[place]?.files ?? [];
      if (now) extra = Object.keys(now).filter((f) => st.seen[f] !== now[f] && !own.includes(f));
    }
    const rows: PlanLiveStep[] = steps.map((s) => {
      const p = st.steps[s.id];
      const files = [...(p?.files ?? []), ...(s.id === place ? extra : [])];
      return {
        id: s.id,
        state: p?.state ?? 'waiting',
        note: p?.note ?? null,
        by: p?.by ?? 'model',
        files: files.slice(0, FILES_PER_STEP),
        files_more: Math.max(0, files.length - FILES_PER_STEP),
      };
    });
    const settled = rows.length > 0 && rows.every((r) => SETTLED.has(r.state));
    const state: PlanLive['state'] = st.replaced
      ? 'replaced'
      : st.stopped_at
        ? 'stopped'
        : settled
          ? 'finished'
          : working
            ? 'working'
            : 'abandoned';
    const open = state === 'working';
    return {
      surface_id: plan.id,
      run_id: plan.run_id,
      rev: got?.rev ?? 0,
      state,
      steps: rows,
      can_skip: open ? rows.filter((r) => r.state === 'waiting').map((r) => r.id) : [],
      can_stop: open && !!plan.run_id && !!this.d.cancel,
      stopped_at: st.stopped_at ?? null,
    };
  }
}

/** The id of the step a model named by id, number or words; null when it names none (or more than one). */
export function resolveStep(steps: { id: string; title: string }[], raw: string): string | null {
  const t = raw.trim();
  const byId = steps.find((s) => s.id === t) ?? steps.find((s) => s.id.toLowerCase() === t.toLowerCase());
  if (byId) return byId.id;
  const n = /^(?:s|step\s*)?#?(\d{1,2})$/i.exec(t);
  if (n) return steps[Number(n[1]) - 1]?.id ?? null;
  const words = t.toLowerCase();
  const same = steps.filter((s) => s.title.toLowerCase() === words);
  if (same.length === 1) return (same[0] as { id: string }).id;
  const starts = words.length >= 4 ? steps.filter((s) => s.title.toLowerCase().startsWith(words)) : [];
  return starts.length === 1 ? (starts[0] as { id: string }).id : null;
}

/** The next step that has not started, after `from` (else the first that has not). */
function nextWaiting(ids: string[], st: PlanProgressState | undefined, from: string): string | null {
  const open = (id: string) => !st?.steps[id];
  const i = ids.indexOf(from);
  return ids.slice(i + 1).find(open) ?? ids.find((id) => id !== from && open(id)) ?? null;
}

const planError = (code: string, title: string, hint: string, status = 409) =>
  new AncileError({ code, title, hint, status, errorClass: 'permanent' });

export const notAPlan = () =>
  planError(
    'surface.not_a_plan',
    'That is not a plan',
    'It may have been deleted with its thread. Nothing was changed.',
    404,
  );
export const cannotSkip = (known: boolean) =>
  planError(
    'surface.step_cannot_skip',
    known ? 'That step has already started' : 'That step is not in this plan',
    known
      ? 'Only a step that has not started can be skipped. Stop the run if you want it to end here.'
      : 'Look at the plan again; it may have moved on.',
  );
export const cannotStop = () =>
  planError(
    'surface.run_not_working',
    'That run is not working any more',
    'There is nothing to stop. The plan shows where it ended.',
  );
