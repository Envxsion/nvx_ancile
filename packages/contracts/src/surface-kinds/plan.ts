/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: plan, the steps a run will take, live
 *  Ref      |  roadmap DI1, GU1 (DI3e) · spec DI3 §3, §4
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Let a run say what it is about to do, once, and keep
 *           |  that list true as it works: each step waiting, doing,
 *           |  done, skipped or failed, with the files written under
 *           |  the step in progress.
 *  How      |  Two forms of one spec. The plan: a goal and 2 to 12
 *           |  steps (a short title, an optional line, an optional id;
 *           |  Core numbers them s1, s2 ... when none is given).
 *           |  Progress: `{ step, status, note? }` (and `of`, the
 *           |  surface id, which Core fills in with the run's own plan
 *           |  when it is left out), about 20 tokens, which moves one
 *           |  step on the surface already drawn and never re-sends
 *           |  the plan. Progress is not a surface of its own: Core
 *           |  applies it. Starting a step finishes the one before it.
 *           |  `PlanLive` is what Core reads back for the drawn plan:
 *           |  the steps with their state and files, whether the run is
 *           |  still working, and what the person may still do (skip a
 *           |  step that has not started; stop the run).
 *  Note     |  Plain text only, drawn as text nodes. Nothing here can
 *           |  carry an action: the person's own presses (skip, stop)
 *           |  are routes of Core's, never the model's.
 *           |  TODO(phase-6): lowering to A2UI's basic catalogue (XP7).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { SURFACE_ID } from '../surface';
import type { SurfaceKindInfo } from '../surface-catalog';
import { failed, idRule, isObj, type Obj, onlyKeys, type Problems, plain, rename, textRule } from './rules';

/** Limits that stop a runaway, not ordinary wording. 12 steps is also how many lines the task state keeps of a plan. */
export const PLAN_LIMITS = {
  goal: 200,
  title: 72,
  note: 240,
  stepsMin: 1,
  stepsMax: 12,
  id: 40,
} as const;

/** What a model may say about a step as it goes. */
export const PLAN_STEP_STATUSES = ['doing', 'done', 'skipped', 'failed'] as const;
export type PlanStepStatus = (typeof PLAN_STEP_STATUSES)[number];

const text = (max: number) => z.string().max(max * 8);

/** Both forms in one strict object: `step` present means progress, absent means the plan itself. */
export const PlanSpecAny = z
  .object({
    goal: text(PLAN_LIMITS.goal).optional(),
    steps: z
      .array(
        z
          .object({
            id: z.string().max(120).optional(),
            title: text(PLAN_LIMITS.title),
            note: text(PLAN_LIMITS.note).optional(),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    of: z.string().max(60).optional(),
    step: z.string().max(120).optional(),
    status: z.enum(PLAN_STEP_STATUSES).optional(),
    note: text(PLAN_LIMITS.note).optional(),
  })
  .strict();
export type PlanSpecAny = z.infer<typeof PlanSpecAny>;

/** The plan as it is stored: every step has an id. */
export interface PlanSpec {
  goal: string;
  steps: { id: string; title: string; note?: string }[];
}
export interface PlanProgress {
  of?: string;
  step: string;
  status: PlanStepStatus;
  note?: string;
}

export const isPlanProgress = (s: PlanSpecAny): boolean => s.step !== undefined;

/** The stored form of a plan that passed the checker. */
export const asPlan = (s: PlanSpecAny): PlanSpec => s as PlanSpec;
export const asProgress = (s: PlanSpecAny): PlanProgress => s as PlanProgress;

/** Check either form. Returns the spec as it will be kept (a plan with ids on every step) and the parts it holds. */
export function checkPlan(spec: PlanSpecAny, out: Problems): { spec: PlanSpecAny; parts: number } {
  if (isPlanProgress(spec)) return { spec: checkProgress(spec, out), parts: 1 };
  if (spec.goal === undefined || spec.steps === undefined) {
    out.push(
      failed(
        'shape',
        spec.goal === undefined ? 'goal' : 'steps',
        'A plan needs a goal and its steps. To move a step along instead, send step and status.',
      ),
    );
    return { spec, parts: 0 };
  }
  textRule(out, spec.goal, 'goal', PLAN_LIMITS.goal, true);
  const n = spec.steps.length;
  if (n < PLAN_LIMITS.stepsMin)
    out.push(
      failed(
        'shape',
        'steps',
        'A plan needs at least one step. Add the steps the work really has, or write it in words.',
      ),
    );
  if (n > PLAN_LIMITS.stepsMax)
    out.push(
      failed(
        'too_many_parts',
        'steps',
        `steps: ${n} given, and a plan holds at most ${PLAN_LIMITS.stepsMax}. Group the small steps into one, then send the plan again.`,
      ),
    );
  // Ids the model gave first, so a number Core hands out never collides with one it chose.
  const seen = new Set<string>();
  spec.steps.forEach((s, i) => {
    if (s.id !== undefined) idRule(out, s.id, `steps[${i}].id`, seen, PLAN_LIMITS.id);
  });
  const steps = spec.steps.map((s, i) => {
    textRule(out, s.title, `steps[${i}].title`, PLAN_LIMITS.title, true);
    textRule(out, s.note, `steps[${i}].note`, PLAN_LIMITS.note);
    let id = s.id;
    if (id === undefined) {
      let k2 = i + 1;
      while (seen.has(`s${k2}`)) k2 += 1;
      id = `s${k2}`;
      seen.add(id);
    }
    return { id, title: s.title, ...(s.note !== undefined && { note: s.note }) };
  });
  return { spec: { goal: spec.goal, steps }, parts: n };
}

function checkProgress(spec: PlanSpecAny, out: Problems): PlanSpecAny {
  if (spec.goal !== undefined || spec.steps !== undefined)
    out.push(
      failed(
        'shape',
        'step',
        'Send either the plan (goal and steps) or one step moving (step and status), not both.',
      ),
    );
  if (spec.status === undefined)
    out.push(failed('shape', 'status', `status: say ${PLAN_STEP_STATUSES.join(', ')}.`));
  // A step is named by its id, its number or its own words; Core finds it in the plan and says which there are if it cannot.
  textRule(out, spec.step, 'step', PLAN_LIMITS.title);
  if (!(spec.step as string).trim())
    out.push(failed('shape', 'step', 'step: name the step by its id (s1, s2 ...), its number or its words.'));
  if (spec.of !== undefined && !SURFACE_ID.test(spec.of))
    out.push(
      failed(
        'bad_id',
        'of',
        'of: the id of the plan, as the first call returned it. Leave it out for this run’s own plan.',
      ),
    );
  textRule(out, spec.note, 'note', PLAN_LIMITS.note);
  return spec;
}

/* ------------------------------------------------------------------ a plan in the words models already use */

const STATUS_WORDS: Record<string, PlanStepStatus> = {
  doing: 'doing',
  started: 'doing',
  start: 'doing',
  begin: 'doing',
  began: 'doing',
  working: 'doing',
  running: 'doing',
  active: 'doing',
  current: 'doing',
  in_progress: 'doing',
  inprogress: 'doing',
  'in-progress': 'doing',
  'in progress': 'doing',
  done: 'done',
  complete: 'done',
  completed: 'done',
  finished: 'done',
  finish: 'done',
  success: 'done',
  succeeded: 'done',
  ok: 'done',
  passed: 'done',
  skipped: 'skipped',
  skip: 'skipped',
  cancelled: 'skipped',
  canceled: 'skipped',
  not_needed: 'skipped',
  failed: 'failed',
  fail: 'failed',
  failure: 'failed',
  error: 'failed',
  errored: 'failed',
  blocked: 'failed',
};

const TITLE_KEYS = [
  'title',
  'name',
  'text',
  'task',
  'step',
  'content',
  'label',
  'summary',
  'action',
  'description',
];
const SURFACE_ID_LIKE = /^sf_[a-z0-9]{16}$/;
const LIST_KEYS = [
  'steps',
  'tasks',
  'todos',
  'todo',
  'items',
  'stages',
  'phases',
  'actions',
  'checklist',
  'plan',
];

/** A step's wording cut to its limit at a word, the rest kept as its line (nothing a person wrote is lost). */
function fitTitle(
  title: string,
  note: string | undefined,
  notes: string[],
): { title: string; note?: string } {
  if (title.length <= PLAN_LIMITS.title) return { title, ...(note !== undefined && { note }) };
  const cut = title.slice(0, PLAN_LIMITS.title - 1);
  const at = cut.lastIndexOf(' ');
  const head = `${(at > 24 ? cut.slice(0, at) : cut).trimEnd()}…`;
  notes.push('a long step title was shortened and its full words kept as its line');
  return { title: head, note: (note ?? title).slice(0, PLAN_LIMITS.note * 2) };
}

/**
 * A plan call with the names models already use read as ours, before the checker runs: `title` or `name` for the
 * goal, `tasks`, `todos` or `plan` for the steps, plain strings or `{ content, status }` for a step, `in_progress` and
 * `completed` for a status, a step given by number or by its words. It renames, strips Markdown habit (bold,
 * backticks, links) from titles and fills a missing goal. It never widens what a plan may do: the limits, the twelve
 * steps and every refusal stay the checker's. `notes` says what was read differently, for the tool's answer.
 */
export function normalisePlan(s: Obj, notes: string[]): Obj {
  const hasList = LIST_KEYS.some((k) => Array.isArray(s[k]));
  const moving =
    ['step', 'step_id', 'stepId', 'task_id', 'index'].some((k) => s[k] !== undefined) ||
    (!hasList && s.id !== undefined && s.goal === undefined && s.title === undefined);
  return moving ? moveCall(s, notes) : planCall(s, notes);
}

function moveCall(s: Obj, notes: string[]): Obj {
  rename(s, 'step', ['step_id', 'stepId', 'task_id', 'index', 'id', 'task'], notes);
  rename(s, 'status', ['state', 'progress', 'result'], notes);
  rename(s, 'of', ['plan_id', 'planId', 'surface_id', 'surfaceId', 'plan'], notes);
  rename(s, 'note', ['message', 'reason', 'detail', 'details', 'comment', 'summary', 'output'], notes);
  if (typeof s.step === 'number') {
    notes.push(`step ${s.step} read as s${s.step}`);
    s.step = `s${s.step}`;
  } else if (typeof s.step === 'string') {
    const t = s.step.trim();
    const n = /^(?:step\s*)?#?(\d{1,2})$/i.exec(t);
    if (n) {
      s.step = `s${n[1]}`;
      notes.push(`step "${t}" read as s${n[1]}`);
    }
  }
  if (typeof s.status === 'string') {
    const w =
      STATUS_WORDS[s.status.trim().toLowerCase().replace(/\s+/g, '_')] ??
      STATUS_WORDS[s.status.trim().toLowerCase()];
    if (w) {
      if (w !== s.status) notes.push(`status ${s.status} read as ${w}`);
      s.status = w;
    }
  } else if (s.status === undefined) {
    const flag = (['done', 'completed', 'complete'] as const).find((k) => s[k] === true);
    if (flag) s.status = 'done';
    else if (s.skipped === true) s.status = 'skipped';
    else if (s.failed === true) s.status = 'failed';
  }
  if (typeof s.of === 'string' && !SURFACE_ID_LIKE.test(s.of.trim())) {
    delete s.of;
    notes.push('of was not a plan id: this run’s own plan');
  } else if (typeof s.of === 'string') s.of = s.of.trim();
  if (s.note !== undefined) {
    const n = plain(s.note);
    if (n) s.note = n.slice(0, PLAN_LIMITS.note * 2);
    else delete s.note;
  }
  if (typeof s.step === 'string') s.step = s.step.trim();
  onlyKeys(s, ['of', 'step', 'status', 'note'], notes);
  return s;
}

function planCall(s: Obj, notes: string[]): Obj {
  // The steps may be called tasks, todos or a plan (an array); the goal a title, a name or a plan (a string).
  if (Array.isArray(s.plan) && s.steps === undefined) {
    s.steps = s.plan;
    delete s.plan;
    notes.push('plan read as steps');
  }
  rename(s, 'steps', ['tasks', 'todos', 'todo', 'items', 'stages', 'phases', 'actions', 'checklist'], notes);
  rename(
    s,
    'goal',
    ['title', 'name', 'objective', 'summary', 'description', 'plan', 'task', 'purpose'],
    notes,
  );
  const goal = plain(s.goal);
  if (goal) s.goal = goal.slice(0, PLAN_LIMITS.goal * 2);
  else {
    s.goal = 'Plan';
    notes.push('goal was missing: "Plan"');
  }
  if (Array.isArray(s.steps)) {
    const before = s.steps.length;
    s.steps = s.steps.flatMap((raw: unknown) => {
      if (typeof raw === 'string' || typeof raw === 'number') {
        const title = plain(raw);
        return title ? [fitTitle(title, undefined, notes)] : [];
      }
      if (!isObj(raw)) return [];
      const x: Obj = { ...raw };
      const key = TITLE_KEYS.find((k) => typeof x[k] === 'string' && (x[k] as string).trim());
      const title = key ? plain(x[key]) : undefined;
      if (!title) return [];
      let note = plain(
        x.note ?? x.detail ?? x.details ?? (key !== 'description' ? x.description : undefined),
      );
      note = note ? note.slice(0, PLAN_LIMITS.note * 2) : undefined;
      const out: Obj = fitTitle(title, note, notes);
      if (
        typeof x.id === 'string' &&
        /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(x.id) &&
        x.id.length <= PLAN_LIMITS.id
      )
        out.id = x.id;
      return [out];
    });
    if ((s.steps as unknown[]).length !== before) notes.push('a step with no words was left out');
  }
  onlyKeys(s, ['goal', 'steps'], notes);
  return s;
}

/** The plan as plain text, for a client that cannot draw it. */
export function planText(spec: PlanSpecAny): string {
  const one = (s: string) => s.replace(/\s+/g, ' ').trim();
  if (isPlanProgress(spec)) {
    const p = asProgress(spec);
    return `Plan step ${one(p.step)}: ${p.status}${p.note ? ` (${one(p.note)})` : ''}`;
  }
  const p = asPlan(spec);
  return [
    `Plan: ${one(p.goal)}`,
    ...p.steps.map((s, i) => `${i + 1}. ${one(s.title)}${s.note ? ` (${one(s.note)})` : ''} [${s.id}]`),
  ].join('\n');
}

/** One line for history: the plan and how many steps, never the step wording. */
export function planLine(spec: PlanSpecAny, at: string): string {
  if (isPlanProgress(spec)) return `Plan step ${asProgress(spec).step}: ${asProgress(spec).status}`;
  const p = asPlan(spec);
  const goal = p.goal.replace(/\s+/g, ' ').trim();
  return `Plan: ${goal.length > 120 ? `${goal.slice(0, 117)}...` : goal} (${p.steps.length} steps${at})`;
}

/** The root component and data model a plan compiles to (A2UI). The live state is bound at `/live`. */
export function planWire(spec: Record<string, unknown>): {
  root: { component: string; [prop: string]: unknown };
  data: Record<string, unknown>;
} {
  const s = spec as unknown as PlanSpec;
  return {
    root: { component: 'Plan', goal: s.goal, steps: { '@path': '/steps' }, live: { '@path': '/live' } },
    data: { steps: s.steps, live: null },
  };
}

/* ------------------------------------------------------------------ what Core reads back for a drawn plan */

export const PLAN_STEP_STATES = ['waiting', 'doing', 'done', 'skipped', 'failed'] as const;
export type PlanStepState = (typeof PLAN_STEP_STATES)[number];

export const PlanLiveStep = z.object({
  id: z.string(),
  state: z.enum(PLAN_STEP_STATES),
  /** The run's own line about the step (why it failed, what it found). */
  note: z.string().nullable(),
  by: z.enum(['model', 'person']),
  /** Files written while the step was in progress (relative paths, newest last). */
  files: z.array(z.string()),
  files_more: z.number().int().nonnegative(),
});
export type PlanLiveStep = z.infer<typeof PlanLiveStep>;

/**
 * `working`: the run is still going. `finished`: every step is settled. `stopped`: the person stopped the run at a
 * step. `abandoned`: the run ended with steps left. `replaced`: the run wrote a newer plan.
 */
export const PLAN_STATES = ['working', 'finished', 'stopped', 'abandoned', 'replaced'] as const;
export const PlanLive = z.object({
  surface_id: z.string(),
  run_id: z.string().nullable(),
  rev: z.number().int().nonnegative(),
  state: z.enum(PLAN_STATES),
  steps: z.array(PlanLiveStep),
  /** Steps the person may still skip (not started, run still working). */
  can_skip: z.array(z.string()),
  /** The person may stop the run (it is still working). */
  can_stop: z.boolean(),
  /** The step the run was stopped at. */
  stopped_at: z.string().nullable(),
});
export type PlanLive = z.infer<typeof PlanLive>;

/** The person's own presses on a drawn plan. */
export const PlanPress = z.object({ step: z.string().min(1).max(120) }).strict();
export type PlanPress = z.infer<typeof PlanPress>;

/** One line a finished plan folds to. */
export function planSummary(live: Pick<PlanLive, 'state' | 'steps'>): string {
  const n = live.steps.length;
  const done = live.steps.filter((s) => s.state === 'done').length;
  const skipped = live.steps.filter((s) => s.state === 'skipped').length;
  const failedN = live.steps.filter((s) => s.state === 'failed').length;
  const parts = [`${done} of ${n} steps done`];
  if (skipped) parts.push(`${skipped} skipped`);
  if (failedN) parts.push(`${failedN} failed`);
  if (live.state === 'stopped') parts.push('stopped by you');
  if (live.state === 'abandoned') parts.push('the run ended before the rest');
  if (live.state === 'replaced') parts.push('replaced by a newer plan');
  return parts.join(', ');
}

/* ------------------------------------------------------------------ the guide */

export const PLAN_INFO: SurfaceKindInfo = {
  available: true,
  use: 'plan {goal, steps [{title, note?}]}: when asked for your plan, or for work of several steps. Move one with plan {step, status doing|done|skipped|failed, note?}',
  guide: [
    'plan: the steps you will take, shown once and kept true as you work. Use it when the person asked for the plan, or the work is several steps they will wait for. A short job needs no plan: just do it.',
    `Write it once: goal (up to ${PLAN_LIMITS.goal}) and steps (up to ${PLAN_LIMITS.stepsMax}: title up to ${PLAN_LIMITS.title}, note up to ${PLAN_LIMITS.note}, id optional: s1, s2 ... when left out). The result gives you the surface_id.`,
    `Then move it with a short call, never the plan again: {"kind":"plan","spec":{"step":"s2","status":"doing"}}. note (up to ${PLAN_LIMITS.note}) says why. Starting a step finishes the one before. Leave "of" out: it is this run's plan.`,
    'Send a move in the same turn as the step’s own tool calls, so it costs no round. Files you write appear under the step in progress by themselves.',
    'The person may skip a step you have not started, or stop the run. Leave a skipped step and go on.',
    `Refused: no steps, more than ${PLAN_LIMITS.stepsMax}.`,
  ].join('\n'),
  example: {
    kind: 'plan',
    spec: {
      goal: 'Move the date helpers into one module',
      steps: [
        { title: 'Find every use of the date helpers' },
        { title: 'Move them into dates.ts', note: 'keep the old names exported for now' },
        { title: 'Update the imports' },
        { title: 'Run the tests' },
      ],
    },
  },
};
