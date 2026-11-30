/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: schedule ("do this regularly")
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §4, §8 · DI3f
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Let a model propose something to run on a schedule, in
 *           |  the person's words, without ever making it: a standing
 *           |  rule is the person's, so only their press creates it.
 *  How      |  The spec is the request (what to run), the time as a
 *           |  phrase the automations' own parser reads (parsePhrase:
 *           |  rules, not a model), where it runs and, if it matters,
 *           |  which model. The checker refuses a cron string a model
 *           |  made up, a phrase the parser cannot read, and a run more
 *           |  often than the automations allow. Core fills in the next
 *           |  three runs and the likely cost from the same time rule
 *           |  and the usage data; nothing about them is written here.
 *  Note     |  Pure: the checks use a fixed reference date and zone, so
 *           |  the same spec always gives the same answer. The press that
 *           |  creates the automation is a Core route (surfaces/lasting).
 *           |  This file imports no runtime from surface-check.ts (a
 *           |  type only), so the catalogue can import it without a loop.
 *           |  TODO(phase-6): lowering to A2UI's basic catalogue (XP7).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { describeCron, parsePhrase, scheduleProblem } from '../schedule';
import type { SurfaceKindInfo } from '../surface-catalog';
import type { SurfaceProblem } from '../surface-check';
import type { KindRules } from './rules';

/** Limits that stop a runaway, not ordinary wording: a refusal always names the field and what to change. */
export const SCHEDULE_LIMITS = {
  request: 600,
  requestMin: 3,
  when: 120,
  title: 80,
  model: 120,
} as const;

const text = (max: number) => z.string().max(max * 8);

/** Where a scheduled run is grounded: this notebook's sources, or nowhere in particular. */
export const SCHEDULE_WHERE = ['notebook', 'anywhere'] as const;

export const ScheduleSpec = z
  .object({
    /** What to run, in the person's words. It becomes the message each run sends. */
    request: text(SCHEDULE_LIMITS.request),
    /** When, as a phrase ("every Monday at 9 am"). Never a cron string. */
    when: text(SCHEDULE_LIMITS.when),
    /** A short name for it. Core makes one from the request when absent. */
    title: text(SCHEDULE_LIMITS.title).optional(),
    /** "notebook" grounds each run in this notebook; "anywhere" does not. Absent: this notebook, when there is one. */
    where: z.enum(SCHEDULE_WHERE).optional(),
    /** A chat model's id, only when the person named one. Core checks it when Create is pressed. */
    model: z.string().max(SCHEDULE_LIMITS.model).optional(),
  })
  .strict();
export type ScheduleSpec = z.infer<typeof ScheduleSpec>;

export type ScheduleProblemCode =
  | 'schedule_cron'
  | 'schedule_when'
  | 'schedule_often'
  | 'schedule_request'
  | 'schedule_model';

/** Five fields of digits, stars, slashes, commas, dashes, # and L: what a model that invents a cron string writes. */
const CRON_SHAPE = /^[\d*/,\-#lL?]+(?:\s+[\d*/,\-#lL?A-Za-z]+){4}$/;
/** A fixed reference, so the checker never depends on the day it runs. */
const REFERENCE = new Date('2026-01-05T00:00:00Z');
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9_.:/@-]*$/;

/** The schedule a `when` phrase reads as (five fields), or the sentence that says why not. */
export function readWhen(when: string): { ok: true; cron: string } | { ok: false; problem: SurfaceProblem } {
  const w = when.trim();
  if (CRON_SHAPE.test(w))
    return {
      ok: false,
      problem: {
        code: 'schedule_cron',
        where: 'when',
        message:
          'when: write the time in words, such as "every Monday at 9 am" or "weekdays at 6 pm". NVX Ancile reads the words itself; do not send a cron string.',
      },
    };
  const r = parsePhrase(w);
  if (!r.ok)
    return {
      ok: false,
      problem: {
        code: 'schedule_when',
        where: 'when',
        message: `when: "${w.length > 40 ? `${w.slice(0, 37)}...` : w}" is not a time NVX Ancile reads. ${r.hint}`,
      },
    };
  const bad = scheduleProblem(r.cron, { tz: 'UTC', now: REFERENCE });
  if (bad)
    return {
      ok: false,
      problem: {
        code: bad.includes('more often') ? 'schedule_often' : 'schedule_when',
        where: 'when',
        message: bad.includes('more often')
          ? 'when: that runs more often than every 5 minutes, which automations do not allow. Pick a longer gap.'
          : `when: ${bad}. Pick a time that comes round.`,
      },
    };
  return { ok: true, cron: r.cron };
}

/** The rules of a schedule proposal. Returns how many parts it holds (always 1). */
export function checkSchedule(spec: ScheduleSpec, rules: KindRules, out: SurfaceProblem[]): number {
  rules.text(out, spec.request, 'request', SCHEDULE_LIMITS.request);
  rules.text(out, spec.title, 'title', SCHEDULE_LIMITS.title, true);
  const request = spec.request.trim();
  // Too short to be a request, or only a time ("Mondays at 9"): the time goes in `when`.
  if (request.length < SCHEDULE_LIMITS.requestMin || parsePhrase(request).ok)
    out.push({
      code: 'schedule_request',
      where: 'request',
      message:
        'request: say what to run in the person’s own words, such as "summarise what changed in my repos last week". The time goes in when.',
    });
  const w = readWhen(spec.when);
  if (!w.ok) out.push(w.problem);
  if (spec.model !== undefined && !MODEL_ID.test(spec.model))
    out.push({
      code: 'schedule_model',
      where: 'model',
      message: 'model: send a model id, or leave it out to use the default.',
    });
  return 1;
}

/* ---- The names models already use ---------------------------------------------------- */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null;

/** Move the first of `from` that is present to `to`, when `to` is missing; drop the rest. */
function rename(o: Obj, to: string, from: readonly string[], notes: string[]): void {
  const have = from.find((f) => o[f] !== undefined);
  if (o[to] === undefined && have !== undefined) {
    o[to] = o[have];
    notes.push(`${have} read as ${to}`);
  }
  for (const f of from) delete o[f];
}

const WEEKDAY = /^(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*$/i;

/** A time written as an object ({ day: 'Monday', time: '09:00' }, { every: '2 hours' }) as the words it means. */
function whenFromObject(o: Obj): string | null {
  const every = str(o.every ?? o.interval ?? o.frequency ?? o.repeat ?? o.recurrence);
  const day = str(o.day ?? o.days ?? o.weekday ?? o.weekdays ?? o.on);
  const time = str(o.time ?? o.at ?? o.hour);
  const lead = every && /^(daily|weekly|hourly|monthly)$/i.test(every) ? every.toLowerCase() : every;
  let out = '';
  if (day) out = WEEKDAY.test(day) ? `every ${day}` : day;
  else if (lead) out = /^\d/.test(lead) || /^(daily|hourly|weekdays?)$/.test(lead) ? lead : `every ${lead}`;
  if (lead === 'weekly' && !day) return null;
  if (out && time) out += ` at ${time}`;
  return out || null;
}

/** A schedule written as five fields, put into words when the parser reads those words back as the same schedule. */
function cronToWords(w: string): string | null {
  if (!CRON_SHAPE.test(w)) return null;
  if (scheduleProblem(w, { tz: 'UTC', now: REFERENCE })) return null;
  const words = describeCron(w, { clock: '12h' });
  const back = parsePhrase(words);
  return back.ok && back.cron.replace(/\s+/g, ' ') === w.replace(/\s+/g, ' ') ? words : null;
}

/**
 * A schedule call with the names models already use read as ours: task, prompt or what for `request`; schedule, time,
 * cadence or cron for `when`; a time written as an object; a notebook word for `where`. Only renames, joins and drops
 * keys that only describe. It never widens a limit or a refusal: a time the parser cannot read is still refused (with
 * its hint), a cron string is put into words only when the parser reads those words back as the same schedule (the card
 * then shows the next three runs for the person to check), and nothing is made until the person presses Create.
 */
export function normaliseSchedule(s: Obj, notes: string[]): Obj {
  // A day in `when` and the clock time beside it ({ when: 'every Monday', at: '9am' }) are one phrase.
  const clock = str(s.at ?? s.time);
  if (typeof s.when === 'string' && clock && !/\d/.test(s.when)) {
    s.when = `${s.when} at ${clock}`;
    delete s.at;
    delete s.time;
    notes.push('time joined to when');
  }
  rename(
    s,
    'request',
    ['task', 'prompt', 'what', 'instruction', 'message', 'job', 'goal', 'description', 'text'],
    notes,
  );
  rename(
    s,
    'when',
    ['schedule', 'time', 'cadence', 'frequency', 'recurrence', 'repeat', 'cron', 'at', 'every', 'interval'],
    notes,
  );
  rename(s, 'title', ['name', 'label', 'summary'], notes);
  rename(s, 'model', ['model_id', 'modelId', 'llm'], notes);
  if (isObj(s.when)) {
    const joined = whenFromObject(s.when);
    if (joined) {
      s.when = joined;
      notes.push(`when written as an object read as "${joined}"`);
    } else delete s.when;
  }
  if (typeof s.when === 'string') {
    const given = s.when.replace(/\s+/g, ' ').trim();
    s.when = given;
    const words = cronToWords(given);
    if (words) {
      notes.push(`when: the schedule ${given} was read as "${words}"; write the time in words next time`);
      s.when = words;
    }
  }
  // `where`: a notebook word, or a notebook's name or id (the card grounds a run in the notebook it was proposed in).
  if (s.where === undefined) {
    const nb = s.notebook ?? s.notebook_id ?? s.scope ?? s.ground;
    if (nb !== undefined) {
      s.where =
        nb === false || /^(none|no|any|anywhere|global|everywhere)$/i.test(String(nb))
          ? 'anywhere'
          : 'notebook';
      notes.push('notebook read as where');
    }
  } else if (typeof s.where === 'string') {
    s.where = /^(none|no|any|anywhere|global|everywhere|nowhere)$/i.test(s.where) ? 'anywhere' : 'notebook';
  } else if (s.where === false) s.where = 'anywhere';
  else if (s.where === true) s.where = 'notebook';
  // What only describes or sets what Core decides itself: dropped, with a word to the model.
  const dropped = [
    'notebook',
    'notebook_id',
    'scope',
    'ground',
    'enabled',
    'timezone',
    'tz',
    'output',
    'notify',
    'id',
  ].filter((k) => s[k] !== undefined);
  for (const k of dropped) delete s[k];
  if (dropped.some((k) => k !== 'notebook' && k !== 'notebook_id' && k !== 'scope' && k !== 'ground'))
    notes.push('enabled, timezone and output are set by NVX Ancile, so they were left out');
  for (const k of ['request', 'title'])
    if (typeof s[k] === 'string') s[k] = (s[k] as string).replace(/\s+/g, ' ').trim();
  return s;
}

export const scheduleLine = (s: ScheduleSpec): string => {
  const r = readWhen(s.when);
  return `Proposed schedule: ${(s.title ?? s.request).replace(/\s+/g, ' ').trim().slice(0, 120)}${r.ok ? '' : ' (time not readable)'}`;
};

export const scheduleText = (s: ScheduleSpec): string =>
  [
    `Proposed schedule: ${(s.title ?? s.request).replace(/\s+/g, ' ').trim()}`,
    `When: ${s.when.replace(/\s+/g, ' ').trim()}`,
    `Run: ${s.request.replace(/\s+/g, ' ').trim()}`,
    'Nothing is made until the person presses Create.',
  ].join('\n');

/** The root component and data model of a schedule on the inside wire. */
export function scheduleWire(s: ScheduleSpec): {
  root: { component: string; [prop: string]: unknown };
  data: Record<string, unknown>;
} {
  return {
    root: {
      component: 'Schedule',
      request: s.request,
      when: s.when,
      ...(s.title && { title: s.title }),
      action: { event: { name: 'create', context: { when: { '@path': '/when' } } } },
    },
    data: { when: s.when, request: s.request, where: s.where ?? null, model: s.model ?? null },
  };
}

export const SCHEDULE_INFO: SurfaceKindInfo = {
  available: true,
  use: 'schedule {request, when "every Monday at 9 am" (words, never cron), title?, where? notebook|anywhere, model?}: when they ask for something regularly; it shows the next runs and only their press creates it',
  after:
    'This is a proposal: nothing is made until the person presses Create. Say in one sentence that it waits for their press.',
  guide: [
    'schedule: propose something to run regularly. Nothing is made until the person presses Create.',
    `Fields: request (what to run, in their words, up to ${SCHEDULE_LIMITS.request}), when (the time in words, such as "every Monday at 9 am"; never a cron string; up to ${SCHEDULE_LIMITS.when}), title (up to ${SCHEDULE_LIMITS.title}), where ("notebook" or "anywhere"), model (a model id, only if they named one).`,
    'The card shows the next three runs and what one run may cost; Create, Try it once and Not now are theirs.',
    'Refused: a time the parser cannot read, a run more often than every 5 minutes, a request that is only a time. For something done once, do it now.',
  ].join('\n'),
  example: {
    kind: 'schedule',
    spec: {
      request: 'Summarise what changed in my repos last week',
      when: 'every Monday at 9 am',
      title: 'Weekly repo summary',
    },
  },
};
