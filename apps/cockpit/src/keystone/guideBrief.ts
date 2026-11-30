/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the guide passages that go with a question
 *  Ref      |  K5 · guideAnswer.ts (K2a) · services/core keystone/answer.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A question about NVX Ancile ("how do I float a window?")
 *           |  is answered by the bar's one cheap model from the guide
 *           |  and nothing else. The guide lives in the app, so the app
 *           |  finds the passages and sends them with the question.
 *  How      |  The guide's own search (answerFromGuide) picks the best
 *           |  sentences, at most three, each with its article and
 *           |  section. They are grouped by section and capped, so the
 *           |  call stays small (a few hundred input tokens). No
 *           |  match: nothing is sent and the bar answers as before.
 *  Note     |  No model is asked here. The text is the guide's, cut at
 *           |  the sentence, never the model's.
 * ------------------------------------------------------------------
 */

import type { KeystoneGuidePassage } from '@nvx/contracts';
import { ARTICLES, articleById, sectionsOf } from '../help/articles';
import { loadGuide } from '../help/lazyGuide';
import { api } from '../lib/api';
import { answerFromGuide, plain } from './guideAnswer';

/** The words of one section of an article (up to its next heading), markdown off; empty when there is none. */
function sectionText(articleId: string, heading: string | null): string {
  const body = articleById(articleId)?.article.body;
  if (!body) return '';
  const lines = body.split('\n');
  // No section: the article's opening, up to its first heading.
  const start = heading
    ? lines.findIndex((l) => l.startsWith('###') && l.replace(/^###\s+/, '').trim() === heading)
    : -1;
  if (heading && start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,3}\s+/.test(l));
  return rest
    .slice(0, end < 0 ? rest.length : end)
    .map((l) => plain(l))
    .filter(Boolean)
    .join(' ');
}

export interface GuidePassage {
  title: string;
  section?: string;
  text: string;
}

/** Every passage of the guide: each article's opening, and each of its sections, capped. */
export function allPassages(): KeystoneGuidePassage[] {
  const out: KeystoneGuidePassage[] = [];
  for (const a of ARTICLES) {
    const lead = [plain(a.summary), sectionText(a.id, null)].filter(Boolean).join(' ').slice(0, 700);
    if (lead) out.push({ title: a.title, text: lead });
    for (const s of sectionsOf(a.body)) {
      const text = sectionText(a.id, s.title).slice(0, 700);
      if (text) out.push({ title: a.title, section: s.title, text });
    }
  }
  return out.slice(0, 4000);
}

let pushed = false;

/**
 * Give Core the whole guide once a page load, so the model of the bar and of a thread can search it (`guide_search`).
 * Core says which version it holds; the guide is sent only when that is not this one. Fire and forget: never throws.
 */
export async function pushGuide(): Promise<void> {
  if (pushed) return;
  pushed = true;
  try {
    await loadGuide();
    const passages = allPassages();
    if (!passages.length) return;
    const version = `${passages.length}-${passages.reduce((n, p) => (n * 31 + p.text.length) % 1_000_003, 7)}`;
    const held = await api.get<{ version: string }>('/keystone/guide').catch(() => null);
    if (held?.version === version) return;
    await api.put('/keystone/guide', { version, passages });
  } catch {
    pushed = false; // try again next time the bar opens
  }
}

/** The guide passages that answer this question, or none. Loads the guide first; never throws. */
export async function guidePassages(question: string): Promise<GuidePassage[]> {
  try {
    await loadGuide();
    const a = answerFromGuide(question);
    if (a.kind !== 'answer') return [];
    const out: GuidePassage[] = [];
    a.cites.forEach((c, i) => {
      const quoted = a.quotes
        .filter((q) => q.cite === i)
        .map((q) => q.text)
        .join(' ');
      // The whole section a quote sits in says more than the sentence (the steps, the shortcut), still capped.
      const text = (sectionText(c.articleId, c.section) || quoted).slice(0, 700);
      if (text) out.push({ title: c.title, ...(c.section ? { section: c.section } : {}), text });
    });
    return out.slice(0, 3);
  } catch {
    return [];
  }
}
