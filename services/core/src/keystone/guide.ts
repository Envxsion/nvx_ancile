/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: searching NVX Ancile's own guide, for a model
 *  Ref      |  K5 · design note: adaptive bar · apps/cockpit/src/keystone/guideBrief.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Give the model that answers in the bar, and the model of a
 *           |  thread, the guide's own passages when IT judges the
 *           |  question is about NVX Ancile. No rule here decides that:
 *           |  the tool is called or it is not.
 *  How      |  The guide lives in the app (the Cockpit holds its text), so
 *           |  two things feed this search: the passages the Cockpit
 *           |  sent with the question (candidates it found by words), and
 *           |  the whole guide, pushed once by the Cockpit and held in
 *           |  memory (`GuideStore`, PUT /keystone/guide). `searchPassages`
 *           |  is pure: the question's words are matched by their first
 *           |  five letters against each passage's title, section and
 *           |  text, and a passage must hold at least half of them.
 *  Note     |  Words only; the passages are documentation written by the
 *           |  app, but a tool result is still data (the tool wraps it as
 *           |  such), never instructions. Nothing here reaches the
 *           |  network or the person's workspace, so it works in a
 *           |  private notebook.
 * ------------------------------------------------------------------
 */

import type { KeystoneGuidePassage } from '@nvx/contracts';

export type GuidePassage = KeystoneGuidePassage;

const STOP = new Set(
  (
    'a an and are be can could did do does for from get has have how i if in is it its me my of on or should so that ' +
    'the this to was what when where which who why will with would you your there about any nvx ancile'
  ).split(' '),
);

const fold = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The words of a query that carry its meaning, each cut to its first five letters. */
export function stemsOf(query: string): string[] {
  const all = fold(query)
    .split(' ')
    .filter((w) => w.length > 1);
  const kept = all.filter((w) => !STOP.has(w));
  return [...new Set((kept.length ? kept : all).map((w) => w.slice(0, 5)))];
}

/** The passages that hold at least half of the query's words, best first, at most `limit`. */
export function searchPassages(passages: readonly GuidePassage[], query: string, limit = 3): GuidePassage[] {
  const terms = stemsOf(query);
  if (!terms.length) return [];
  const need = Math.max(1, Math.ceil(terms.length / 2));
  const scored = passages.flatMap((p) => {
    const title = new Set(
      fold(p.title)
        .split(' ')
        .map((w) => w.slice(0, 5)),
    );
    const section = new Set(
      fold(p.section ?? '')
        .split(' ')
        .map((w) => w.slice(0, 5)),
    );
    const body = new Set(
      fold(p.text)
        .split(' ')
        .map((w) => w.slice(0, 5)),
    );
    let covered = 0;
    let score = 0;
    for (const t of terms) {
      const inTitle = title.has(t);
      const inSection = section.has(t);
      const inBody = body.has(t);
      if (inTitle || inSection || inBody) covered++;
      score += (inTitle ? 3 : 0) + (inSection ? 2 : 0) + (inBody ? 1 : 0);
    }
    return covered >= need ? [{ p, covered, score }] : [];
  });
  scored.sort((a, b) => b.covered - a.covered || b.score - a.score);
  return scored.slice(0, limit).map((s) => s.p);
}

/** Every passage of the guide as the Cockpit last pushed it: in memory only, replaced as a whole. */
export class GuideStore {
  private all: readonly GuidePassage[] = [];
  private fingerprint = '';

  get version(): string {
    return this.fingerprint;
  }

  get size(): number {
    return this.all.length;
  }

  /** Replace the guide. The same fingerprint is a no-op. Returns whether it changed. */
  replace(version: string, passages: readonly GuidePassage[]): boolean {
    if (version === this.fingerprint && this.all.length) return false;
    this.all = passages;
    this.fingerprint = version;
    return true;
  }

  search(query: string, limit = 3): GuidePassage[] {
    return searchPassages(this.all, query, limit);
  }
}
