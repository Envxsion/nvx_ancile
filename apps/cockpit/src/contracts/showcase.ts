/**
 * ------------------------------------------------------------------
 *  Title    |  The showcase export
 *  Ref      |  UR3 · SW1 (the website tour reads this)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One line per contract for the website: id, name, what,
 *           |  how and tier. Generated at build time into
 *           |  apps/cockpit/dist-contracts/showcase.json (not
 *           |  committed), and read by the site later.
 *  How      |  showcaseExport() maps CONTRACTS through showcaseOf, so
 *           |  the tier is worked out from `featureId` and PRO_FEATURES,
 *           |  never typed. hiddenWordHits() is the run-time check: the
 *           |  word list lives outside the repository and is read when
 *           |  the check runs, never copied here.
 * ------------------------------------------------------------------
 */

import { type ShowcaseEntry, showcaseOf } from '@nvx/contracts/design-contract';
import { CONTRACTS } from './index';

export function showcaseExport(contracts = CONTRACTS): ShowcaseEntry[] {
  return contracts.map(showcaseOf);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The words of the list that appear in `text`, as whole words or phrases, ignoring case. */
export function hiddenWordHits(text: string, words: readonly string[]): string[] {
  const hits: string[] = [];
  for (const raw of words) {
    const w = raw.trim();
    if (!w || w.startsWith('#')) continue;
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(w)}($|[^\\p{L}\\p{N}])`, 'iu').test(text)) hits.push(w);
  }
  return hits;
}
