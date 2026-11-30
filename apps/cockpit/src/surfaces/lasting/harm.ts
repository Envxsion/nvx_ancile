/**
 * ------------------------------------------------------------------
 *  Title    |  What the harm check said when an automation was not saved
 *  Ref      |  roadmap DI1, GU1, SC3b · apps/cockpit/src/ops/AutomationDialog.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A schedule card makes an automation through the same
 *           |  create as the Automations page, so the same check can
 *           |  stop it: it would not save the goal as written
 *           |  (`safety.harm_intent`: say what it is for), or it is
 *           |  not sure (`safety.harm_intent_ask`: save it anyway if it
 *           |  is what you mean). The card must say so and let the
 *           |  person answer, never end in a dead button.
 *  How      |  Pure: reads the code and the hint out of the error.
 * ------------------------------------------------------------------
 */

import { ApiCallError } from '../../lib/api';

export interface Harm {
  code: 'safety.harm_intent' | 'safety.harm_intent_ask';
  title: string;
  hint: string;
  /** The person already said what it is for, so the check has seen their words. */
  purposeGiven: boolean;
}

export function harmOf(err: unknown): Harm | null {
  if (!(err instanceof ApiCallError)) return null;
  const e = err.body.error;
  if (e.code !== 'safety.harm_intent' && e.code !== 'safety.harm_intent_ask') return null;
  return {
    code: e.code,
    title: e.title,
    hint: e.hint,
    purposeGiven: (e.context as { purpose_given?: boolean } | undefined)?.purpose_given === true,
  };
}
