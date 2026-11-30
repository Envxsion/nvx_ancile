/**
 * ------------------------------------------------------------------
 *  Title    |  Background jobs: the model each one uses
 *  Ref      |  SK1 · ST1 §3 · DESIGN.md §13.7
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Work NVX Ancile does for you without being asked (checking
 *           |  facts, naming threads, learning for memory, sorting and
 *           |  deciding, looking things up on the web, answering in the
 *           |  search bar) used a model
 *           |  you could not see or choose. Each of those jobs now has
 *           |  one row in Settings › Models › Background jobs that says
 *           |  which model or tier it uses and lets you change it.
 *  How      |  A choice is one short string: `auto` (the default: the
 *           |  existing tier routing decides), `tier:<tier>` (aim at a
 *           |  tier, routing finds the model), `model:<id>` (this model
 *           |  first), or `route:<id>` (a decision route or a web
 *           |  route first). Each job lists the kinds it accepts. The
 *           |  choice is held in Core, recorded and undoable like any
 *           |  held setting, and read by the model registry before a
 *           |  chain is built; the existing task classes and decision
 *           |  tasks do the choosing, so there is never a second list.
 *  Note     |  `GET /models/jobs` also says what Automatic is picking
 *           |  now and why, in the signal layer's evidence words.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { ModelTier } from './config';

export const JobId = z.enum(['search', 'factcheck', 'titles', 'memory', 'triage', 'web']);
export type JobId = z.infer<typeof JobId>;

export type JobChoiceKind = 'auto' | 'tier' | 'model' | 'route';

export interface JobDef {
  id: JobId;
  /** Short name for the row. */
  label: string;
  /** What it does, one sentence, from the person's side. */
  line: string;
  /** The task class routing uses for it (a decision job names its decision tasks instead). */
  taskClass: string | null;
  /** Which choices make sense for it. `auto` is always accepted. */
  accepts: readonly JobChoiceKind[];
  /** The automation that switches the job on or off, when one does. */
  automation: string | null;
  /** What Automatic means when no model is involved, else null. */
  plainAuto: string | null;
}

export const JOBS: readonly JobDef[] = [
  {
    id: 'search',
    label: 'Search bar answers',
    line: 'The model that answers a question typed into the search bar (Ctrl+K) and draws its card. A larger model answers better and costs more.',
    taskClass: 'utility.keystone',
    accepts: ['auto', 'tier', 'model'],
    automation: null,
    plainAuto: null,
  },
  {
    id: 'factcheck',
    label: 'Fact check',
    line: 'The model that checks the claims in an answer. Routing prefers one from another family than the writer.',
    taskClass: 'factcheck.verify',
    accepts: ['auto', 'tier', 'model'],
    automation: null,
    plainAuto: null,
  },
  {
    id: 'titles',
    label: 'Thread titles',
    line: 'The model that names a new thread. Switch naming on or off in Automations.',
    taskClass: 'utility.title',
    accepts: ['auto', 'tier', 'model'],
    automation: 'auto_title',
    plainAuto: 'Automatic names a thread from the first words of your message. No model is called.',
  },
  {
    id: 'memory',
    label: 'Memory learning',
    line: 'The model that notices what might be worth remembering. It only proposes; the memory module decides.',
    taskClass: 'utility.memory',
    accepts: ['auto', 'tier', 'model'],
    automation: 'memory_capture',
    plainAuto: null,
  },
  {
    id: 'triage',
    label: 'Triage and decisions',
    line: 'The small decision model tried first for sorting, routing and reviewing. Free allowances and caps still apply.',
    taskClass: null,
    accepts: ['auto', 'route'],
    automation: null,
    plainAuto: null,
  },
  {
    id: 'web',
    label: 'Web lookups',
    line: 'The route used first to look a claim up on the web. Your daily cap still applies.',
    taskClass: null,
    accepts: ['auto', 'route'],
    automation: null,
    plainAuto: null,
  },
];

export const jobById = (id: string): JobDef | undefined => JOBS.find((j) => j.id === id);

/** The task class routing uses for each model job, to find the job a chain is being built for. */
export function jobOfTaskClass(taskClass: string): JobId | null {
  if (taskClass === 'utility.keystone') return 'search';
  if (taskClass === 'factcheck.verify' || taskClass.startsWith('factcheck.')) return 'factcheck';
  if (taskClass === 'utility.title') return 'titles';
  if (taskClass === 'utility.memory' || taskClass.startsWith('memory.')) return 'memory';
  return null;
}

/* ---- the value ------------------------------------------------------------------- */

export type JobChoice =
  | { kind: 'auto' }
  | { kind: 'tier'; tier: ModelTier }
  | { kind: 'model'; id: string }
  | { kind: 'route'; id: string };

export const JOB_AUTO = 'auto';

/** The stored string for a choice. */
export function formatJobChoice(c: JobChoice): string {
  switch (c.kind) {
    case 'auto':
      return JOB_AUTO;
    case 'tier':
      return `tier:${c.tier}`;
    case 'model':
      return `model:${c.id}`;
    case 'route':
      return `route:${c.id}`;
  }
}

/** A choice from its string; anything unreadable is Automatic, so a damaged value never stops a job. */
export function parseJobChoice(value: unknown): JobChoice {
  if (typeof value !== 'string') return { kind: 'auto' };
  const i = value.indexOf(':');
  if (i < 0) return { kind: 'auto' };
  const kind = value.slice(0, i);
  const rest = value.slice(i + 1);
  if (!rest) return { kind: 'auto' };
  if (kind === 'tier') {
    const t = ModelTier.safeParse(rest);
    return t.success ? { kind: 'tier', tier: t.data } : { kind: 'auto' };
  }
  if (kind === 'model') return { kind: 'model', id: rest };
  if (kind === 'route') return { kind: 'route', id: rest };
  return { kind: 'auto' };
}

/** Whether a job accepts a choice. */
export function jobAccepts(job: JobDef, c: JobChoice): boolean {
  return (job.accepts as readonly string[]).includes(c.kind);
}

/** Stored as `jobs.models` in Core's settings: only jobs that were changed are present. */
export const JobModelsDoc = z.partialRecord(JobId, z.string().max(200));
export type JobModelsDoc = z.infer<typeof JobModelsDoc>;

/* ---- the status ------------------------------------------------------------------ */

/** What a job uses right now, and why. */
export const JobUse = z.object({
  /** A model id, or a route id for a decision or web job; null when nothing is ready. */
  id: z.string().nullable(),
  /** Its display name. */
  name: z.string().nullable(),
  /** The tier word (`frontier`, `standard`, `small`, `tiny`) for a model. */
  tier: z.enum(['frontier', 'standard', 'small', 'tiny']).nullable(),
  /** One sentence: `Uses Haiku 4.5, a small model, because it is the cheapest ready one.` */
  line: z.string(),
  /** IL1a's evidence line for this model on this task, when there is some. */
  evidence: z.string().nullable(),
  /** The choice could not be followed (the model is not ready), and Automatic is used until it is. */
  fell_back: z.boolean(),
});
export type JobUse = z.infer<typeof JobUse>;

export const JobRow = z.object({
  id: JobId,
  value: z.string(),
  use: JobUse,
  /** A team policy fixed it: who set it. TODO(phase-6): no policy source exists yet, so this is always null. */
  locked_by: z.string().nullable(),
});
export type JobRow = z.infer<typeof JobRow>;

/** A model or route the person may pick for a job. */
export const JobOption = z.object({
  kind: z.enum(['model', 'route']),
  id: z.string(),
  name: z.string(),
  /** Tier word for a model. */
  tier: z.enum(['frontier', 'standard', 'small', 'tiny']).nullable(),
  ready: z.boolean(),
});
export type JobOption = z.infer<typeof JobOption>;

export const JobsStatus = z.object({
  jobs: z.array(JobRow),
  /** Per job, what can be picked (models for the model jobs, routes for the others). */
  options: z.object({
    search: z.array(JobOption),
    factcheck: z.array(JobOption),
    titles: z.array(JobOption),
    memory: z.array(JobOption),
    triage: z.array(JobOption),
    web: z.array(JobOption),
  }),
});
export type JobsStatus = z.infer<typeof JobsStatus>;

export const PutJobChoice = z.object({ value: z.string().min(1).max(200) }).strict();
export type PutJobChoice = z.infer<typeof PutJobChoice>;
