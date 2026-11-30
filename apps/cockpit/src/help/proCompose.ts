/**
 * ------------------------------------------------------------------
 *  Title    |  Putting Pro's guide into the free guide
 *  Ref      |  DESIGN.md §9, §13.5a · help/proGuide.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The merge, as plain functions: the free guide plus
 *           |  Pro's text for the features this person has unlocked,
 *           |  so the result reads as one guide.
 *  How      |  Each function takes the free list, Pro's guide and the
 *           |  set of unlocked features, and returns a new list; none
 *           |  of them changes its input. A teaser is replaced where it
 *           |  sits (a whole article for a topic of its own, a line
 *           |  inside another article otherwise); glossary words, tours
 *           |  and What is new features go where Pro says they follow,
 *           |  or at the end. A feature that is not unlocked adds
 *           |  nothing, so a locked guide is the free guide exactly.
 *           |  Features are walked in the order of contracts/pro.ts, so
 *           |  the result does not depend on the order they unlocked in.
 * ------------------------------------------------------------------
 */

import { PRO_FEATURES, type ProFeature } from '@nvx/contracts/pro';
import type { Chapter } from './articles';
import type { GlossaryEntry } from './glossary';
import { type ProArticle, type ProGuide, type ProNews, teaser, teaserOpen } from './proGuide';
import type { Tour } from './tourTypes';
import type { NewsGroup } from './whatsNew';

/** The unlocked features that Pro's guide may speak for, in one stable order. */
const live = (unlocked: ReadonlySet<ProFeature>): ProFeature[] => PRO_FEATURES.filter((f) => unlocked.has(f));

/** Put `items` after the entry whose id is `after` (at the end when there is none, or it is not in the list). */
function insertAfter<T>(list: T[], items: T[], after: string | undefined, idOf: (t: T) => string): T[] {
  const at = after ? list.findIndex((t) => idOf(t) === after) : -1;
  if (at < 0) return [...list, ...items];
  return [...list.slice(0, at + 1), ...items, ...list.slice(at + 1)];
}

/** A Pro article as the guide holds it: without the placement hint. */
const asArticle = ({ after: _after, ...a }: ProArticle) => a;

/**
 * The chapters with Pro's topics in. A teaser article is replaced by Pro's article of the same id; a teaser
 * line inside any article is replaced by Pro's slot for that article, or by the plain line when Pro has none.
 */
export function composeChapters(
  chapters: readonly Chapter[],
  pro: ProGuide | null,
  unlocked: ReadonlySet<ProFeature>,
): Chapter[] {
  const on = pro ? live(unlocked) : [];
  if (!pro || !on.length) return [...chapters];
  const whole = new Map<string, ProArticle>();
  for (const f of on) for (const a of pro[f]?.articles ?? []) whole.set(a.id, a);

  const lines = on.map((f) => ({ f, line: teaser(f), open: teaserOpen(f) }));
  const inline = <A extends { id: string; body: string }>(a: A): A => {
    let body = a.body;
    for (const { f, line, open } of lines)
      if (body.includes(line)) body = body.split(line).join(pro[f]?.slots?.[a.id] ?? open);
    return body === a.body ? a : { ...a, body };
  };

  const placed = new Set<string>();
  const out = chapters.map((c) => ({
    ...c,
    articles: c.articles.map((a) => {
      const mine = whole.get(a.id);
      if (!mine) return inline(a);
      placed.add(a.id);
      return asArticle(mine);
    }),
  }));
  // A topic Pro has no teaser for: it follows the article it names, or ends the last chapter.
  for (const [id, a] of whole) {
    if (placed.has(id)) continue;
    const at = out.findIndex((c) => c.articles.some((x) => x.id === a.after));
    const chapter = out[at >= 0 ? at : out.length - 1];
    if (chapter) chapter.articles = insertAfter(chapter.articles, [asArticle(a)], a.after, (x) => x.id);
  }
  return out;
}

/** The glossary with Pro's words in, each after the word it names (or at the end). */
export function composeGlossary(
  base: readonly GlossaryEntry[],
  pro: ProGuide | null,
  unlocked: ReadonlySet<ProFeature>,
): GlossaryEntry[] {
  let out = [...base];
  if (!pro) return out;
  for (const f of live(unlocked))
    for (const { after, ...entry } of pro[f]?.glossary ?? [])
      out = insertAfter(out, [entry], after, (g) => g.id);
  return out;
}

/** The tours with Pro's in. Free tours keep their order; a Pro tour goes after the tour it names, or at the end. */
export function composeTours(
  base: Readonly<Record<string, Tour>>,
  pro: ProGuide | null,
  unlocked: ReadonlySet<ProFeature>,
): Record<string, Tour> {
  let list = Object.values(base);
  if (pro)
    for (const f of live(unlocked))
      for (const t of pro[f]?.tours ?? []) list = insertAfter(list, [t.tour], t.after, (x) => x.id);
  return Object.fromEntries(list.map((t) => [t.id, t]));
}

/** One release's groups with Pro's features in: into the group of that name, or in a group of their own at the end. */
export function composeGroups(
  releaseId: string,
  base: readonly NewsGroup[],
  pro: ProGuide | null,
  unlocked: ReadonlySet<ProFeature>,
): NewsGroup[] {
  const out = base.map((g) => ({ ...g, features: [...g.features] }));
  if (!pro) return out;
  for (const f of live(unlocked))
    for (const n of (pro[f]?.news ?? []) as ProNews[]) {
      if (n.release !== releaseId) continue;
      const group = out.find((g) => g.title === n.group);
      if (group) group.features.push(...n.features);
      else out.push({ title: n.group, features: [...n.features] });
    }
  return out;
}
