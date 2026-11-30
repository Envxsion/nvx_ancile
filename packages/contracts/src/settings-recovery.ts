/**
 * ------------------------------------------------------------------
 *  Title    |  Settings recovery
 *  Ref      |  ST1 §5.4, §5.5, §5.7, §5.8 (spec ST1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What the last good copy, safe mode and the queue for
 *           |  "Core is away" say to each other: the notice that a
 *           |  document was damaged and which copy is in use, the
 *           |  difference to show, a change that conflicts with a
 *           |  newer one, the bisect that finds the cause in safe
 *           |  mode, and the measured suggestion.
 *  How      |  Plain schemas, and three small pure functions the
 *           |  Cockpit and the tests share: startBisect, answerBisect
 *           |  and pickSuggestion. None touches a setting; the
 *           |  Cockpit applies a trial only to what it draws.
 *  Note     |  The bisect halves the suspects each answer, so n
 *           |  suspects take at most ceil(log2 n) answers: 64 take 6.
 *           |  A suggestion is only ever made from figures measured
 *           |  on this computer; no model is asked.
 * ------------------------------------------------------------------
 */
import { z } from 'zod';
import { ScopeKey } from './settings-changes';

/** A document that failed to load and the copy used instead. */
export const RecoveryNotice = z.object({
  scope: ScopeKey,
  /** When the copy in use was written. Null: no copy existed, so the defaults are in use. */
  copy_at: z.string().nullable(),
  /** When it was found damaged. */
  found_at: z.string(),
  /** Plain words: "a value is not one this setting accepts". */
  reason: z.string().max(300),
});
export type RecoveryNotice = z.infer<typeof RecoveryNotice>;

export const RecoveryStatus = z.object({ notices: z.array(RecoveryNotice) });
export type RecoveryStatus = z.infer<typeof RecoveryStatus>;

/** One row that differs between the damaged document and the copy in use. Content rows carry no values. */
export const RecoveryDiffRow = z.object({
  path: z.string(),
  setting: z.string().nullable(),
  /** Absent for a content row (custom CSS) or a path that was not in the document. */
  damaged: z.unknown().optional(),
  kept: z.unknown().optional(),
  note: z.string().optional(),
});
export type RecoveryDiffRow = z.infer<typeof RecoveryDiffRow>;

export const RecoveryDiff = z.object({
  scope: ScopeKey,
  copy_at: z.string().nullable(),
  rows: z.array(RecoveryDiffRow),
});
export type RecoveryDiff = z.infer<typeof RecoveryDiff>;

/* ---- the bisect --------------------------------------------------------------------------------- */

export type SuspectKind = 'extension' | 'css' | 'setting';
export interface Suspect {
  id: string;
  kind: SuspectKind;
  /** In words, for the step: "Extension Inbox tidy", "Film grain on". */
  label: string;
}

export interface BisectState {
  /** Every suspect, in the order they were made. */
  all: Suspect[];
  /** Still under suspicion. */
  suspects: string[];
  /** Cleared: shown fine with the rest on. */
  cleared: string[];
  /** The ones switched on for the step being shown. */
  trial: string[];
  steps: number;
  found: Suspect | null;
  /** Nothing is left to blame: the cause is not among the suspects. */
  none: boolean;
}

const half = (ids: string[]): string[] => ids.slice(0, Math.ceil(ids.length / 2));

/** Begin: safe mode looks fine, and every suspect is off. The first step turns on the first half. */
export function startBisect(all: Suspect[]): BisectState {
  const ids = all.map((s) => s.id);
  const base: BisectState = {
    all,
    suspects: ids,
    cleared: [],
    trial: [],
    steps: 0,
    found: null,
    none: false,
  };
  if (ids.length === 0) return { ...base, none: true };
  if (ids.length === 1) return { ...base, found: all[0] as Suspect };
  return { ...base, trial: half(ids) };
}

/**
 * One answer. "Still broken": the cause is among the ones switched on. "Fine now": it is among the
 * suspects not switched on, and the ones that were are cleared and stay on.
 */
export function answerBisect(s: BisectState, answer: 'fine' | 'broken'): BisectState {
  if (s.found || s.none) return s;
  const on = new Set(s.trial);
  const suspects =
    answer === 'broken' ? s.suspects.filter((id) => on.has(id)) : s.suspects.filter((id) => !on.has(id));
  const cleared = answer === 'broken' ? s.cleared : [...s.cleared, ...s.suspects.filter((id) => on.has(id))];
  const steps = s.steps + 1;
  if (suspects.length === 0) return { ...s, suspects, cleared, trial: [], steps, none: true };
  if (suspects.length === 1)
    return {
      ...s,
      suspects,
      cleared,
      trial: [],
      steps,
      found: s.all.find((x) => x.id === suspects[0]) ?? null,
    };
  return { ...s, suspects, cleared, trial: [...cleared, ...half(suspects)], steps };
}

/** What is switched on for the step shown. Everything else stays off. */
export const bisectOn = (s: BisectState): Set<string> => new Set(s.trial);

/* ---- measured suggestions ---------------------------------------------------------------------- */

export interface Measured {
  /** On battery now, per the browser's battery reading. Absent when the browser gives none. */
  onBattery?: boolean | undefined;
  /** Frames over the display's own frame time, counted today while Effects was not Performance. */
  slowFrames?: number | undefined;
  effects: 'auto' | 'performance' | 'balanced' | 'beautiful';
  /** How often each setting was changed in the last 7 days, setting id to count. */
  touched?: Record<string, number> | undefined;
  /** Ids whose suggestion was dismissed for good. */
  dismissed: string[];
}

export interface Suggestion {
  id: string;
  /** The measured fact, as a sentence. */
  why: string;
  /** What saying yes does, as a button. */
  yes: string;
  /** The preference leaf and value it would write. */
  set: { path: string; value: unknown };
}

export const SLOW_FRAMES_TO_SUGGEST = 10;
export const TOUCHED_TO_SUGGEST = 4;

/** At most one, from figures measured here. A dismissed one is never offered again. */
export function pickSuggestion(m: Measured): Suggestion | null {
  const open = (id: string) => !m.dismissed.includes(id);
  const slow = m.slowFrames ?? 0;
  if (m.effects !== 'performance' && m.onBattery && slow >= SLOW_FRAMES_TO_SUGGEST && open('effects-battery'))
    return {
      id: 'effects-battery',
      why: `Effects dropped ${slow} frames today while on battery.`,
      yes: 'Use Performance',
      set: { path: 'advanced.performance', value: 'performance' },
    };
  if (m.effects === 'auto' && slow >= SLOW_FRAMES_TO_SUGGEST * 3 && open('effects-slow'))
    return {
      id: 'effects-slow',
      why: `Effects dropped ${slow} frames today on this computer.`,
      yes: 'Use Performance',
      set: { path: 'advanced.performance', value: 'performance' },
    };
  const n = m.touched?.['accessibility.motion'] ?? 0;
  if (n >= TOUCHED_TO_SUGGEST && open('motion-touched'))
    return {
      id: 'motion-touched',
      why: `You changed motion ${n} times this week.`,
      yes: 'Follow the system',
      set: { path: 'accessibility.motion', value: 'system' },
    };
  return null;
}
