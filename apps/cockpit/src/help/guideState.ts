/**
 * ------------------------------------------------------------------
 *  Title    |  The live guide: free text plus what Pro has unlocked
 *  Ref      |  DESIGN.md §9, §13.5a · help/proGuide.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One place that knows two things, Pro's guide text and
 *           |  which features this person has unlocked, and keeps the
 *           |  guide's own lists (articles, glossary, tours and What is
 *           |  new) the merge of the free text with them.
 *  How      |  The lists the Help centre, the palette and the tour
 *           |  engine already read stay the same arrays; this module
 *           |  redraws them in place whenever either input changes, and
 *           |  bumps a version that views listen to (useGuideVersion),
 *           |  so a licence that unlocks a feature mid-session shows in
 *           |  the open guide without a reload. With no Pro text, or
 *           |  nothing unlocked, the lists are exactly the free ones.
 *           |  help/proGuideFeed.ts is what feeds it in the app.
 * ------------------------------------------------------------------
 */

import type { ProFeature } from '@nvx/contracts/pro';
import { rebuildGuide, setChapterComposer } from './articles';
import { FREE_GLOSSARY, GLOSSARY, glossaryPage, setGlossary } from './glossary';
import { guideChanged } from './guideVersion';
import { composeChapters, composeGlossary, composeGroups, composeTours } from './proCompose';
import type { ProGuide } from './proGuide';
import { TOURS } from './tours';
import { RELEASES, releaseArticle, releaseById } from './whatsNew';

export { guideChanged, guideVersion, subscribeGuide, useGuideVersion } from './guideVersion';

let pro: ProGuide | null = null;
let unlocked: ReadonlySet<ProFeature> = new Set();

/** What the free build holds, taken before anything is merged. */
const FREE_TOURS = { ...TOURS };
const FREE_GROUPS = new Map(RELEASES.map((r) => [r.id, r.groups]));

// Pages that are made from other lists are made again whenever the chapters are drawn.
setChapterComposer((chapters) =>
  composeChapters(chapters, pro, unlocked).map((c) => ({
    ...c,
    articles: c.articles.map((a) => {
      if (a.id === 'glossary') return { ...a, body: glossaryPage(GLOSSARY) };
      const release = a.release ? releaseById(a.release) : undefined;
      return release ? releaseArticle(release) : a;
    }),
  })),
);

function recompose(): void {
  setGlossary(composeGlossary(FREE_GLOSSARY, pro, unlocked));
  const tours = composeTours(FREE_TOURS, pro, unlocked);
  for (const id of Object.keys(TOURS)) delete TOURS[id];
  Object.assign(TOURS, tours);
  for (const r of RELEASES) r.groups = composeGroups(r.id, FREE_GROUPS.get(r.id) ?? r.groups, pro, unlocked);
  rebuildGuide();
  guideChanged();
}

/** Pro's guide text, once it has loaded. null: this build has none (a free build, or Pro did not load). */
export function setProGuide(guide: ProGuide | null): void {
  if (guide === pro) return;
  pro = guide;
  recompose();
}

/** The features this person's licence unlocks. A feature adds Pro's text only while it is in this list. */
export function setUnlocked(features: readonly ProFeature[]): void {
  const next = new Set(features);
  if (next.size === unlocked.size && features.every((f) => unlocked.has(f))) return;
  unlocked = next;
  recompose();
}

/** Whether Pro's guide text is in hand (a lapse keeps it, so the next unlock does not ask for it again). */
export const proGuideLoaded = (): boolean => pro !== null;

/** Back to the free guide. For tests. */
export function resetProGuide(): void {
  pro = null;
  unlocked = new Set();
  recompose();
}
