/**
 * ------------------------------------------------------------------
 *  Title    |  Reach: what each tier does with an offer
 *  Ref      |  RP2b items 3 and 5 · DESIGN §5 (autonomy tiers)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Manual shows a one-click card for every link. Balanced
 *           |  links read only on its own and asks once for a write.
 *           |  Auto links read only on its own and also writes in a
 *           |  linked folder (the service takes a snapshot first, so
 *           |  one click undoes it). A pattern the person said yes to
 *           |  twice in a row stops asking; one they said no to twice
 *           |  in a row stops being offered.
 *  How      |  `decideHow` is the whole decision, with no I/O. A
 *           |  blocked reach (a tool could not reach a folder) is
 *           |  always a card: the model's own call is not the
 *           |  person's, so only their tap links it. Manual keeps its
 *           |  card even for a learned pattern: Manual never acts
 *           |  unasked.
 * ------------------------------------------------------------------
 */

import type { LinkMode, LinkOrigin, OfferHow } from '@nvx/contracts';

export type ReachTier = 'manual' | 'balanced' | 'auto';

/** Yes answers in a row that stop the asking, and no answers in a row that stop the offering. */
export const LEARN_AFTER = 2;

export function decideHow(a: {
  tier: ReachTier;
  mode: LinkMode;
  origin: LinkOrigin;
  yes: number;
  no: number;
}): OfferHow | 'none' {
  if (a.no >= LEARN_AFTER) return 'none';
  if (a.origin === 'blocked' || a.tier === 'manual') return 'card';
  if (a.mode === 'read') return 'linked_read';
  if (a.tier === 'auto') return 'linked_write';
  return a.yes >= LEARN_AFTER ? 'linked_write' : 'ask_write';
}

/** What one pattern of offer is called when answers are counted: where it came from, the mode, and the folder. */
export const patternOf = (origin: LinkOrigin, mode: LinkMode, folderKey: string): string =>
  `${origin}|${mode}|${folderKey}`;
