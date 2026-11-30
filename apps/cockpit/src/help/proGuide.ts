/**
 * ------------------------------------------------------------------
 *  Title    |  The Pro part of the guide: shapes and teasers
 *  Ref      |  DESIGN.md §9 (the Pro seam), §13.5a (tours) · docs/guards.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Split the guide in two without a seam showing. The free
 *           |  guide says, for each Pro feature, one line: what it is
 *           |  and how to turn it on. The full topics, glossary words,
 *           |  What is new items and tours for Pro features live in the
 *           |  private Pro repository and arrive through the seam.
 *  How      |  Types only for what Pro supplies (ProGuide), and the one
 *           |  teaser line, drawn from contracts/pro.ts so the guide, the
 *           |  locked card and the licence say the same words. A teaser
 *           |  sits in the free text exactly as teaser(feature) writes
 *           |  it. When the build has Pro and this person's licence
 *           |  unlocks a feature, help/guideState.ts swaps the teaser for
 *           |  Pro's text in the same place: the whole article for a
 *           |  topic of its own, or the line inside another article. A
 *           |  feature Pro has no text for yet shows the same line
 *           |  without the way to turn it on.
 *  Note     |  Public on purpose. Nothing here may carry a Pro topic:
 *           |  test/proGuide.test.ts fails when the free guide names
 *           |  Pro anywhere but in a teaser or in the Edition help.
 * ------------------------------------------------------------------
 */

import { PRO_FEATURE_WORDS, type ProFeature } from '@nvx/contracts/pro';
import { entryById } from '@nvx/contracts/settings-registry';
import type { Article } from './articles';
import type { GlossaryEntry } from './glossary';
import type { Tour } from './tourTypes';
import type { NewsFeature } from './whatsNew';

/** Where to turn Pro on. The Edition help (settings-computer, licence) says the rest. */
export const TURN_ON = 'Turn on Pro with your key in Settings → This computer → Edition.';

/** The one public line for a Pro feature, in the place its topic would sit. */
export function teaser(feature: ProFeature): string {
  const w = PRO_FEATURE_WORDS[feature];
  return `**${w.title}** (Pro): ${w.body} ${TURN_ON}`;
}

/** The same line once the feature is unlocked and Pro holds no longer text for that place: nothing left to turn on. */
export function teaserOpen(feature: ProFeature): string {
  const w = PRO_FEATURE_WORDS[feature];
  return `**${w.title}**: ${w.body}`;
}

/**
 * The line for a Pro row of Settings that is not one of the closed features yet (the theme studio): drawn from
 * the row in the settings registry, which is already public, and never replaced.
 */
export function rowTeaser(rowId: string): string {
  const e = entryById(rowId);
  if (!e) throw new Error(`no settings row ${rowId}`);
  return `**${e.label}** (Pro): ${e.line} ${TURN_ON}`;
}

/** A Pro feature's own article, as the free guide holds it: a title, a summary and the teaser. */
export function teaserArticle(id: string, feature: ProFeature, over: Partial<Article> = {}): Article {
  return {
    id,
    title: PRO_FEATURE_WORDS[feature].title,
    summary: 'Part of Pro. Turn it on in Settings → This computer → Edition.',
    keywords: `pro ${feature.replace(/_/g, ' ')}`,
    related: ['licence'],
    body: teaser(feature),
    ...over,
  };
}

/** A topic Pro owns. It replaces the free teaser article with the same id, in the same place. */
export interface ProArticle extends Article {
  /** Only for a topic the free guide has no teaser for: the article it goes after. */
  after?: string;
}

export interface ProGlossaryEntry extends GlossaryEntry {
  /** The word it goes after. Without it, at the end. */
  after?: string;
}

export interface ProTour {
  tour: Tour;
  /** The tour it goes after in the list. Without it, at the end. */
  after?: string;
}

/** What is new: features for a release, in the group of that name (made if the release has none such). */
export interface ProNews {
  release: string;
  group: string;
  features: NewsFeature[];
}

/** Everything Pro writes about one of its features. Every part is optional. */
export interface ProGuideFeature {
  /** Whole topics: each replaces the teaser article with its id. */
  articles?: ProArticle[];
  /**
   * The text for the teaser inside another article, by that article's id. It replaces the teaser line where the
   * line sits, so it is written as the paragraph, list item or section body it replaces.
   */
  slots?: Record<string, string>;
  glossary?: ProGlossaryEntry[];
  tours?: ProTour[];
  news?: ProNews[];
}

/** What pro/cockpit/guide gives the Cockpit (ProUi.guide). The Cockpit adds only what this person's licence unlocks. */
export type ProGuide = Partial<Record<ProFeature, ProGuideFeature>>;
