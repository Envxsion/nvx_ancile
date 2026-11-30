/**
 * ------------------------------------------------------------------
 *  Title    |  The plan ladder
 *  Ref      |  roadmap FB1, PS1 · research omniroute-archify.md (A6)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A plan that runs out steps up one rung (the next source
 *           |  in your order answers) and comes back the moment it
 *           |  resets. Readings lag: a plan's report only arrives with
 *           |  its next answer, so without a memory a plan that ran out
 *           |  would be tried, refused and tried again. The ladder is
 *           |  that memory.
 *  How      |  stepUp() records the source as out until the vendor's
 *           |  reset (or, with no reset given, until a fresh reading
 *           |  says otherwise). outFor() answers synchronously for
 *           |  routing and drops a step whose reset has passed. A step
 *           |  is kept in settings (fabric.ladder), so a restart does
 *           |  not forget a plan that ran out an hour ago.
 *  Note     |  Stepping up never skips rungs: the next source in your
 *           |  order is simply the next one routing can use.
 * ------------------------------------------------------------------
 */

import type { LadderStep } from '@nvx/contracts';
import type { SettingsStore } from '../settings';

export const LADDER_SETTING = 'fabric.ladder';

/** With no reset given, a step is held this long before the source is tried again. */
export const NO_RESET_HOLD_MS = 60 * 60_000;

export class Ladder {
  private steps = new Map<string, LadderStep>();
  private loaded = false;

  constructor(
    private readonly settings: SettingsStore,
    private readonly now: () => number = Date.now,
  ) {}

  async load(): Promise<void> {
    const saved = (await this.settings.get<LadderStep[]>(LADDER_SETTING)) ?? [];
    this.steps = new Map(saved.filter((s) => s && typeof s.source === 'string').map((s) => [s.source, s]));
    this.loaded = true;
  }

  private async save(): Promise<void> {
    await this.settings.set(LADDER_SETTING, [...this.steps.values()]);
  }

  /** The source ran out: step past it until it resets. A newer reset replaces an older one. */
  async stepUp(step: Omit<LadderStep, 'stepped_at'>): Promise<boolean> {
    if (!this.loaded) await this.load();
    const had = this.steps.get(step.source);
    if (had && had.returns_at === step.returns_at) return false;
    this.steps.set(step.source, { ...step, stepped_at: new Date(this.now()).toISOString() });
    await this.save();
    return true;
  }

  /** The source answered, or a fresh reading says it has room: back on it. */
  async comeBack(source: string): Promise<boolean> {
    if (!this.steps.delete(source)) return false;
    await this.save();
    return true;
  }

  /** Is this source stepped away from now? Steps whose time has come are dropped (and saved later). */
  outFor(source: string): LadderStep | null {
    const s = this.steps.get(source);
    if (!s) return null;
    const until = s.returns_at ? Date.parse(s.returns_at) : Date.parse(s.stepped_at) + NO_RESET_HOLD_MS;
    if (Number.isFinite(until) && until <= this.now()) {
      this.steps.delete(source);
      void this.save().catch(() => undefined);
      return null;
    }
    return s;
  }

  /** Every step still in force. */
  list(): LadderStep[] {
    return [...this.steps.keys()].map((k) => this.outFor(k)).filter((s): s is LadderStep => !!s);
  }
}
