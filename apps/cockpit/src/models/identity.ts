/**
 * ------------------------------------------------------------------
 *  Title    |  Model identity: one colour for each family
 *  Ref      |  MI1 (spec SB4) · DESIGN.md §13.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The colour of a model's family, the same in every place
 *           |  a model is drawn: the thread, the seam between answers,
 *           |  the receipt, the team's steps, Compare and flows.
 *  How      |  familyKey() folds the provider's family names
 *           |  (mistralai, x-ai, meta-llama) into one. familyHue() is
 *           |  an identity-ramp hue per family, read by hueFor() in
 *           |  lib/mappers.ts, so every ModelView carries it. A family
 *           |  not listed gets one from its name, so it is the same
 *           |  every time.
 *  Note     |  This file is in the first download (the colour is on
 *           |  every model). The shape and the initials are in
 *           |  models/mark.ts, which loads with the thread.
 * ------------------------------------------------------------------
 */

import type { Hue } from '../lib/types';

/** The identity ramp minus violet (which sits beside the signal) and chalk (neutral). */
const HUES: readonly Hue[] = ['azure', 'coral', 'jade', 'amber', 'cyan', 'magenta'];

/** The provider's family names, folded to one key. */
const ALIASES: Record<string, string> = {
  'meta-llama': 'meta',
  mistralai: 'mistral',
  'x-ai': 'xai',
  moonshotai: 'moonshot',
  'z-ai': 'zai',
};

/** Colour per family. The first six are the ones people already know; do not move them. */
export const FAMILY_HUES: Record<string, Hue> = {
  anthropic: 'azure',
  openai: 'jade',
  google: 'amber',
  qwen: 'cyan',
  meta: 'coral',
  mistral: 'magenta',
  deepseek: 'azure',
  moonshot: 'jade',
  xai: 'coral',
  zai: 'cyan',
  minimax: 'magenta',
  nvidia: 'jade',
  cohere: 'amber',
};

export const familyKey = (family: string | null | undefined): string => {
  const f = (family ?? '').trim().toLowerCase();
  return ALIASES[f] ?? f;
};

export const hash = (s: string) => {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
};

/** True for the test models, which have no family worth a colour. */
export const isNeutral = (key: string) => key.startsWith('offline') || key === 'fake' || key === '';

/** The family's colour: known families keep theirs, any other is spread by name, the test models are neutral. */
export function familyHue(family: string | null | undefined): Hue {
  const key = familyKey(family);
  if (isNeutral(key)) return 'chalk';
  return FAMILY_HUES[key] ?? (HUES[hash(key) % HUES.length] as Hue);
}
