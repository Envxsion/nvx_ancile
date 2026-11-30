/**
 * ------------------------------------------------------------------
 *  Title    |  Presets: Plan, Build, Review and Budget
 *  Ref      |  RF1b · jobs/store.ts (SK1)
 *           |  efficiency/stuck-check.ts (the reviewer's seam)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two one-word ways to spend less. Plan, Build, Review
 *           |  gives three phases a model each (for example a strong
 *           |  model plans, a cheap one builds, a strong one
 *           |  reviews). Budget points the background jobs at cheap
 *           |  tiers, and Undo puts every one back.
 *  How      |  The saved document is `efficiency.presets` (settings
 *           |  store). Each pill shows how its model is billed (Plan
 *           |  or Key, MD3) and says before anything starts if the
 *           |  builder cannot call tools. With Plan, Build, Review on
 *           |  and a ready reviewer, the stuck check hands the turn to
 *           |  the reviewer instead of redirecting it, with a seam
 *           |  note; the reviewer disagreeing with the plan says so
 *           |  and asks, it never rewrites. Budget writes only the
 *           |  background jobs' own choices (jobs.models), so a
 *           |  choice made by hand is remembered and restored.
 *  Note     |  TODO(phase-5): LB4's Plan and Build switch runs the
 *           |  three phases in one thread; until it lands, the pills
 *           |  are saved and the reviewer takes the stuck step.
 *           |  TODO(phase-5): Budget's chat default, escalation to a
 *           |  larger model after two failures, routers and local
 *           |  embeddings have no setting to write yet.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  DEFAULT_PRESETS,
  type JobId,
  type PresetPhase,
  type PresetsAction,
  PresetsDoc,
  type PresetsView,
} from '@nvx/contracts';
import type { SettingsStore } from '../settings';

export const PRESETS_SETTING = 'efficiency.presets';
const PREV_SETTING = 'efficiency.presets.budget_prev';

/** What Budget sets: each background job and the tier it is pointed at. */
export const BUDGET_JOBS: { job: JobId; label: string; value: string; words: string }[] = [
  {
    job: 'factcheck',
    label: 'Fact check',
    value: 'tier:fast',
    words: 'A fast model, from another family than the writer',
  },
  { job: 'titles', label: 'Thread titles', value: 'tier:tiny', words: 'The smallest model' },
  { job: 'memory', label: 'Memory learning', value: 'tier:fast', words: 'A fast model' },
];

export interface PresetModel {
  id: string;
  name: string;
  billing: 'plan' | 'key' | 'local';
  ready: boolean;
  tools: boolean;
}

export interface PresetDeps {
  settings: SettingsStore;
  models: () => PresetModel[];
  jobs: { value(job: JobId): string; set(job: string, value: string): Promise<void> };
}

const bad = (title: string, hint: string, code: string, status = 422) =>
  new AncileError({ code, title, hint, status, errorClass: 'permanent' });

export class Presets {
  private doc: PresetsDoc = DEFAULT_PRESETS;

  constructor(private readonly deps: PresetDeps) {}

  async load(): Promise<void> {
    const parsed = PresetsDoc.safeParse((await this.deps.settings.get(PRESETS_SETTING)) ?? DEFAULT_PRESETS);
    this.doc = parsed.success ? parsed.data : DEFAULT_PRESETS;
  }

  private model(id: string | null): PresetModel | null {
    return id ? (this.deps.models().find((m) => m.id === id) ?? null) : null;
  }

  /** The model of a phase while Plan, Build, Review is on and that model can answer now; else null. */
  modelFor(phase: PresetPhase): PresetModel | null {
    if (!this.doc.plan_build_review.on) return null;
    const m = this.model(this.doc.plan_build_review.pills.find((p) => p.phase === phase)?.model ?? null);
    return m?.ready ? m : null;
  }

  /** The reviewer, for the stuck check's seam: set only when the review pill is ready. */
  reviewer(): { name: string } | null {
    const m = this.modelFor('review');
    return m ? { name: m.name } : null;
  }

  private save() {
    return this.deps.settings.set(PRESETS_SETTING, this.doc);
  }

  async view(): Promise<PresetsView> {
    const all = this.deps.models();
    const pills = this.doc.plan_build_review.pills.map((p) => {
      const m = all.find((x) => x.id === p.model) ?? null;
      return {
        phase: p.phase,
        model: p.model,
        name: m?.name ?? null,
        billing: m?.billing ?? ('none' as const),
        ready: !!m?.ready,
        // Only the builder needs tools; planning and reviewing read.
        can_build: p.phase !== 'build' || !!m?.tools,
      };
    });
    const prev = await this.deps.settings.get<Record<string, string>>(PREV_SETTING);
    return {
      doc: this.doc,
      pills: pills as PresetsView['pills'],
      models: all.map((m) => ({ id: m.id, name: m.name, billing: m.billing })),
      budget: {
        on: this.doc.budget.on,
        can_undo: !!prev,
        parts: BUDGET_JOBS.map((b) => ({
          id: b.job,
          label: b.label,
          value: b.words,
          stored: this.doc.budget.on ? (prev?.[b.job] ?? 'auto') : this.deps.jobs.value(b.job),
        })),
      },
    };
  }

  async act(a: PresetsAction): Promise<PresetsView> {
    if (a.action === 'set_pill') {
      const m = a.model ? this.model(a.model) : null;
      if (a.model && !m)
        throw bad(
          'That model is not available',
          'Choose one of the models listed, or add its key in Settings, Models.',
          'efficiency.preset_model',
        );
      if (a.phase === 'build' && m && !m.tools)
        throw bad(
          `${m.name} cannot call tools, so it cannot build`,
          'Choose a model that can use tools for Build. It can still plan or review.',
          'efficiency.preset_cannot_build',
        );
      this.doc = {
        ...this.doc,
        plan_build_review: {
          ...this.doc.plan_build_review,
          pills: this.doc.plan_build_review.pills.map((p) =>
            p.phase === a.phase ? { ...p, model: a.model } : p,
          ),
        },
      };
      await this.save();
    } else if (a.preset === 'plan_build_review') {
      const on = a.action === 'turn_on';
      const pills = this.doc.plan_build_review.pills;
      if (on && pills.some((p) => !p.model))
        throw bad(
          'Choose a model for each of the three pills first',
          'Plan, Build and Review each need one.',
          'efficiency.preset_incomplete',
        );
      this.doc = { ...this.doc, plan_build_review: { ...this.doc.plan_build_review, on } };
      await this.save();
    } else if (a.action === 'turn_on') {
      if (!this.doc.budget.on) {
        const prev: Record<string, string> = {};
        for (const b of BUDGET_JOBS) {
          prev[b.job] = this.deps.jobs.value(b.job);
          await this.deps.jobs.set(b.job, b.value);
        }
        await this.deps.settings.set(PREV_SETTING, prev);
        this.doc = { ...this.doc, budget: { on: true } };
        await this.save();
      }
    } else if (this.doc.budget.on) {
      // Undo: each job goes back to what it was, unless the person changed it since (their choice wins).
      const prev = (await this.deps.settings.get<Record<string, string>>(PREV_SETTING)) ?? {};
      for (const b of BUDGET_JOBS)
        if (this.deps.jobs.value(b.job) === b.value) await this.deps.jobs.set(b.job, prev[b.job] ?? 'auto');
      await this.deps.settings.set(PREV_SETTING, null);
      this.doc = { ...this.doc, budget: { on: false } };
      await this.save();
    }
    return this.view();
  }
}
