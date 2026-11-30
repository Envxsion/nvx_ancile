/**
 * ------------------------------------------------------------------
 *  Title    |  Background jobs: what each one uses now
 *  Ref      |  SK1 · IL1a (signals)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  For Settings › Models › Background jobs: the choice for
 *           |  each job, the model or route it uses at this moment,
 *           |  why, and what can be picked.
 *  How      |  Asks the same routing the jobs use (`jobPick`, the
 *           |  decision router's status, the web chain's status), so
 *           |  the row can never say one thing and the job do another.
 *           |  Automatic names its pick and, when the signal layer
 *           |  has a record for that model on that task, adds its
 *           |  evidence line in the words the receipt's Why line uses.
 *  Note     |  A choice that cannot be followed (the model is not
 *           |  ready) says so; the job runs on Automatic until it is.
 *           |  Nothing here calls a model.
 * ------------------------------------------------------------------
 */

import {
  type DecisionStatus,
  type FactcheckWebStatus,
  JOBS,
  type JobChoice,
  type JobDef,
  type JobOption,
  type JobRow,
  type JobsStatus,
  type JobUse,
  type ModelConfig,
  type ModelTier,
  type SignalEvidence,
  TIER_LABEL,
  TIER_RANK,
} from '@nvx/contracts';
import type { ModelRegistry } from '../gateway/registry';
import type { JobModels } from './store';

export interface JobsDeps {
  store: JobModels;
  registry: Pick<ModelRegistry, 'jobPick' | 'readyChat' | 'tierOf' | 'get'>;
  /** The signal layer's evidence for a model on a task (signals/service.ts), or null. */
  evidence: (i: {
    modelId: string;
    task: string;
    routed?: boolean;
    chosen?: boolean;
  }) => SignalEvidence | null;
  decisions: { status(): Promise<DecisionStatus> };
  web: { describe(): Promise<FactcheckWebStatus> };
}

/** The kind of task the signal layer keeps a record for, per model job. */
const SIGNAL_TASK: Record<string, string> = {
  search: 'utility',
  factcheck: 'factcheck.verify',
  titles: 'utility',
  memory: 'utility',
};

const AIM: Record<string, string> = {
  search: 'a fast, cheap model that can draw cards',
  factcheck: 'a standard model from another family than the writer',
  titles: 'a small model',
  memory: 'a small model',
};

/** Pinnable web routes: the model routes, not the search layer. */
const WEB_ROUTES = new Set(['google', 'openrouter', 'anthropic']);

const tierWord = (t: ModelTier | null) => (t ? TIER_LABEL[t] : null);
const aOrAn = (w: string) => (/^[aeiou]/.test(w) ? 'an' : 'a');

function modelUse(def: JobDef, c: JobChoice, d: JobsDeps): JobUse {
  const task = SIGNAL_TASK[def.id] as string;
  const auto = d.registry.jobPick(def.id, { automatic: true });
  const mine = c.kind === 'auto' ? auto : d.registry.jobPick(def.id);
  const model = mine.model;
  if (!model && !def.plainAuto)
    return {
      id: null,
      name: null,
      tier: null,
      line: 'No model is ready. Add a key in Models, then this job runs.',
      evidence: null,
      fell_back: false,
    };
  if (c.kind === 'auto' && def.plainAuto)
    return { id: null, name: null, tier: null, line: def.plainAuto, evidence: null, fell_back: false };
  const word = tierWord(mine.tier);
  const named = (m: ModelConfig, t: ModelTier | null) =>
    t ? `${m.display_name}, ${aOrAn(tierWord(t) as string)} ${tierWord(t)} model` : m.display_name;
  const ev = (m: ModelConfig, chosen: boolean) =>
    d.evidence({ modelId: m.id, task, ...(chosen ? { chosen: true } : { routed: true }) })?.line ?? null;
  if (!model)
    return { id: null, name: null, tier: null, line: def.plainAuto ?? '', evidence: null, fell_back: false };
  if (c.kind === 'model') {
    if (model.id === c.id)
      return {
        id: model.id,
        name: model.display_name,
        tier: word as JobUse['tier'],
        line: `You chose ${named(model, mine.tier)}.`,
        evidence: ev(model, true),
        fell_back: false,
      };
    const wanted = d.registry.get(c.id)?.display_name ?? c.id;
    return {
      id: model.id,
      name: model.display_name,
      tier: word as JobUse['tier'],
      line: `${wanted} is not ready, so Automatic is used until it is: ${named(model, mine.tier)}.`,
      evidence: ev(model, false),
      fell_back: true,
    };
  }
  if (c.kind === 'tier') {
    return {
      id: model.id,
      name: model.display_name,
      tier: word as JobUse['tier'],
      line: `You chose ${TIER_LABEL[c.tier]} models. Right now: ${named(model, mine.tier)}.`,
      evidence: ev(model, false),
      fell_back: false,
    };
  }
  const why = mine.degraded[0];
  return {
    id: model.id,
    name: model.display_name,
    tier: word as JobUse['tier'],
    line: `Automatic aims at ${AIM[def.id]}. Right now: ${named(model, mine.tier)}.${why ? ` ${why}` : ''}`,
    evidence: ev(model, false),
    fell_back: false,
  };
}

function routeUse(
  def: JobDef,
  c: JobChoice,
  routes: { id: string; label: string; ready: boolean; reason: string | null }[],
): JobUse {
  const auto = {
    triage: 'Automatic uses free allowances first, then the cheapest route that suits each task.',
    web: 'Automatic asks your search layer first, then the cheapest ready model route.',
  }[def.id as 'triage' | 'web'];
  if (c.kind !== 'route')
    return { id: null, name: null, tier: null, line: auto, evidence: null, fell_back: false };
  const r = routes.find((x) => x.id === c.id);
  if (r?.ready)
    return {
      id: r.id,
      name: r.label,
      tier: null,
      line:
        def.id === 'web'
          ? `After your search layer, ${r.label} is tried first.`
          : `${r.label} is tried first.`,
      evidence: null,
      fell_back: false,
    };
  return {
    id: null,
    name: null,
    tier: null,
    line: `${r?.label ?? c.id} is not ready${r?.reason ? ` (${r.reason.replace(/\.$/, '')})` : ''}, so Automatic is used until it is.`,
    evidence: null,
    fell_back: true,
  };
}

export async function jobsStatus(d: JobsDeps): Promise<JobsStatus> {
  const [dec, web] = await Promise.all([d.decisions.status(), d.web.describe()]);
  const decRoutes = dec.routes.map((r) => ({
    id: r.id as string,
    label: r.label,
    ready: r.state === 'ready',
    reason: r.reason,
  }));
  const webRoutes = web.routes
    .filter((r) => WEB_ROUTES.has(r.id))
    .map((r) => ({ id: r.id as string, label: r.label, ready: r.state === 'ready', reason: r.reason }));

  const rows: JobRow[] = [];
  const options: JobsStatus['options'] = {
    search: [],
    factcheck: [],
    titles: [],
    memory: [],
    triage: [],
    web: [],
  };
  const ready = d.registry.readyChat();
  const models: JobOption[] = [...ready]
    .sort(
      (a, b) =>
        TIER_RANK[d.registry.tierOf(b)] - TIER_RANK[d.registry.tierOf(a)] ||
        a.display_name.localeCompare(b.display_name),
    )
    .map((m) => ({
      kind: 'model' as const,
      id: m.id,
      name: m.display_name,
      tier: tierWord(d.registry.tierOf(m)),
      ready: true,
    }));

  for (const def of JOBS) {
    const c = d.store.choice(def.id);
    const isModelJob = def.accepts.includes('model');
    const use = isModelJob
      ? modelUse(def, c, d)
      : routeUse(def, c, def.id === 'triage' ? decRoutes : webRoutes);
    rows.push({ id: def.id, value: d.store.value(def.id), use, locked_by: null });
    if (isModelJob) {
      const extra: JobOption[] =
        c.kind === 'model' && !models.some((m) => m.id === c.id)
          ? [
              {
                kind: 'model',
                id: c.id,
                name: d.registry.get(c.id)?.display_name ?? c.id,
                tier: null,
                ready: false,
              },
            ]
          : [];
      options[def.id] = [...extra, ...models];
    } else {
      const src = def.id === 'triage' ? decRoutes : webRoutes;
      options[def.id] = src.map((r) => ({
        kind: 'route' as const,
        id: r.id,
        name: r.label,
        tier: null,
        ready: r.ready,
      }));
    }
  }
  return { jobs: rows, options };
}
