/**
 * ------------------------------------------------------------------
 *  Title    |  Answers about NVX Ancile, from the guide only
 *  Ref      |  K2a · K2a §4 and §6 · K2 row · GD1 (checked dates)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "Why did this answer cost money?" "Where is this chat
 *           |  saved?" answered with two or three sentences quoted from
 *           |  the built-in guide, each article cited by its title, the
 *           |  section and the date it was checked, with a link that
 *           |  opens it there. When the guide has no answer it says so
 *           |  and offers the closest articles. No model writes these.
 *  How      |  Pure. The question's meaningful words are matched (by
 *           |  their first five letters, so "costs" finds "cost")
 *           |  against every article; the best few are read sentence
 *           |  by sentence, each sentence scored by the words it holds,
 *           |  and the best sentences are quoted word for word (only
 *           |  the markdown is taken off). A sentence must hold at
 *           |  least half the words, or nothing is quoted.
 *  Note     |  An article whose sources were last read more than
 *           |  GUIDE_RECHECK_DAYS ago is marked as possibly out of
 *           |  date. Works offline and in a private notebook: the
 *           |  guide is part of the app.
 * ------------------------------------------------------------------
 */

import { ARTICLES, type Article, citeGuide, type GuideCitation, sectionsOf } from '../help/articles';
import { fold } from './match';
import { expand } from './nicknames';

/** Past this many days since its sources were read, an article may be out of date. */
export const GUIDE_RECHECK_DAYS = 90;
export const MAX_QUOTES = 3;

const STOP = new Set([
  'a',
  'an',
  'and',
  'are',
  'be',
  'can',
  'could',
  'did',
  'do',
  'does',
  'for',
  'from',
  'get',
  'has',
  'have',
  'how',
  'i',
  'if',
  'in',
  'is',
  'it',
  'its',
  'me',
  'my',
  'of',
  'on',
  'or',
  'should',
  'so',
  'that',
  'the',
  'this',
  'to',
  'was',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
  'there',
  'about',
  'any',
  'nvx',
  'ancile',
  'keep',
  'kept',
]);

/** A question, rather than a search: a question word first, or a question mark at the end. */
export function isQuestion(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (t.endsWith('?')) return true;
  return /^(why|where|how|what|whats|what's|does|do|can|is|are|will|which|who|when|should|could|would)\b/.test(
    t,
  );
}

/** The words that carry the question's meaning. */
export function termsOf(question: string): string[] {
  const all = fold(question).split(' ').filter(Boolean);
  const kept = all.filter((w) => !STOP.has(w) && w.length > 1);
  return [...new Set(kept.length ? kept : all)];
}

const stem = (w: string) => w.slice(0, Math.min(5, w.length));

/** Words the guide uses for the same thing ("saved" is "kept", a "chat" is a "thread"). */
const SAME: Readonly<Record<string, readonly string[]>> = {
  saved: ['kept', 'keeps', 'stored', 'save', 'holds'],
  stored: ['kept', 'keeps', 'saved', 'store', 'holds'],
  kept: ['saved', 'stored', 'keeps'],
  chat: ['thread', 'conversation'],
  chats: ['threads', 'conversations'],
  conversation: ['thread'],
  money: ['cost', 'price', 'paid', 'pay'],
  pay: ['paid', 'cost', 'price'],
  price: ['cost'],
  delete: ['remove', 'deleted'],
  train: ['training', 'trains'],
  private: ['local', 'privately'],
  key: ['keys'],
  offline: ['away'],
};

/** A term and the words that stand for it. */
const alternatives = (t: string): string[] => [t, ...(SAME[t] ?? []), ...expand(t)];

/** How many of the terms the text holds, by stem or by a word that means the same. */
function hits(terms: readonly string[], text: string): number {
  const words = fold(text).split(' ');
  let n = 0;
  for (const t of terms) {
    const found = alternatives(t).some((alt) => {
      const s = stem(alt);
      return words.some((w) => w.startsWith(s) || (w.length >= 4 && alt.startsWith(w)));
    });
    if (found) n++;
  }
  return n;
}

/** Markdown off, words kept: bold, links, code marks, list marks. */
export function plain(md: string): string {
  return md
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|\s)\*([^*]+)\*/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Sentence {
  text: string;
  sectionId: string | null;
  /** The heading it sits under, which says what it is about. */
  heading: string | null;
}

/** The article's sentences, each with the section it sits under. */
export function sentencesOf(a: Article): Sentence[] {
  const sections = sectionsOf(a.body);
  let n = -1;
  const out: Sentence[] = [];
  for (const line of a.body.split('\n')) {
    if (/^###\s+/.test(line)) {
      n++;
      continue;
    }
    if (/^#{1,2}\s+/.test(line) || !line.trim()) continue;
    const text = plain(line);
    for (const s of text.split(/(?<=[.!?])\s+(?=[A-Z0-9“"(])/)) {
      const t = s.trim();
      if (t.length >= 12)
        out.push({
          text: t,
          sectionId: n >= 0 ? (sections[n]?.id ?? null) : null,
          heading: n >= 0 ? (sections[n]?.title ?? null) : null,
        });
    }
  }
  return out;
}

export interface GuideCite extends GuideCitation {
  articleId: string;
  /** Checked longer ago than GUIDE_RECHECK_DAYS. */
  stale: boolean;
}

export interface GuideQuote {
  text: string;
  /** Index into `cites`. */
  cite: number;
}

export type GuideAnswer =
  | { kind: 'answer'; quotes: GuideQuote[]; cites: GuideCite[] }
  | { kind: 'none'; closest: { id: string; title: string; summary: string }[] };

export function isStale(checked: string | null | undefined, now: Date): boolean {
  if (!checked) return false;
  const at = Date.parse(checked);
  if (Number.isNaN(at)) return false;
  return (now.getTime() - at) / 86_400_000 > GUIDE_RECHECK_DAYS;
}

/** Score every article for these terms: the title counts most, then the summary and keywords, then the body. */
function scoreArticles(terms: readonly string[], articles: readonly Article[]) {
  return articles
    .map((a) => {
      const title = hits(terms, a.title);
      const meta = hits(terms, `${a.summary} ${a.keywords ?? ''}`);
      const body = hits(terms, a.body);
      const found = new Set<number>();
      terms.forEach((t, i) => {
        if (hits([t], `${a.title} ${a.summary} ${a.keywords ?? ''} ${a.body}`)) found.add(i);
      });
      return { a, score: title * 3 + meta * 2 + body, covered: found.size };
    })
    .filter((x) => x.covered > 0)
    .sort((x, y) => y.covered - x.covered || y.score - x.score);
}

/**
 * A sentence that starts with the subject: "a flow answers…". Not one that starts with a longer name the
 * article is about ("the flow lab runs…" in the article "Flow lab").
 */
function definesSubject(sentence: string, subject: string, title: string): boolean {
  const m = new RegExp(`^(?:an? |the )?${subject}s? (\\w+)`).exec(sentence);
  if (!m) return false;
  const longer = title.startsWith(`${subject} `) ? title.slice(subject.length + 1).split(' ')[0] : null;
  return m[1] !== longer;
}

/** Answer a question from the guide, or say it has none. */
export function answerFromGuide(
  question: string,
  opts: { articles?: readonly Article[]; now?: Date } = {},
): GuideAnswer {
  const articles = opts.articles ?? ARTICLES;
  const now = opts.now ?? new Date();
  const terms = termsOf(question);
  const ranked = scoreArticles(terms, articles);
  const need = Math.max(1, Math.ceil(terms.length / 2));
  const candidates = ranked.filter((r) => r.covered >= need).slice(0, 4);

  const picked: { sentence: Sentence; article: Article; score: number; order: number }[] = [];
  const asksWhat = /^(?:what|whats|what s) (?:is|are) (?:an? |the )?([a-z0-9 ]{2,40}?)$/.exec(fold(question));
  const subject = asksWhat?.[1]?.replace(/s$/, '') ?? null;
  candidates.forEach((c, order) => {
    const titled = hits(terms, c.a.title);
    // The summary is the guide's own one-line answer to "what is this article about".
    const summary: Sentence = { text: plain(c.a.summary), sectionId: null, heading: c.a.title };
    [summary, ...sentencesOf(c.a)].forEach((s, at) => {
      const h = hits(terms, s.text);
      // The heading a sentence sits under says what it answers: it counts, but a sentence must hold a word itself.
      const under = s.heading ? hits(terms, s.heading) : 0;
      if (h < 1 || h + under < need) return;
      // A whole sentence reads as an answer; a list fragment does not. An article named for the question
      // answers it in its opening lines.
      const whole = /[.!?”"]$/.test(s.text) && /^[A-Z0-9“"]/.test(s.text) ? 0 : -6;
      // The summary (at 0) is a fallback, not the answer: it never takes the opening's lift.
      const opening = at === 0 ? -2 : titled && at < 3 ? 4 : 0;
      // "What is a flow?": a sentence that starts with its subject defines it ("A flow answers…").
      const defines = subject && definesSubject(fold(s.text), subject, fold(c.a.title)) ? 12 : 0;
      picked.push({
        sentence: s,
        article: c.a,
        score: h * 10 + under * 6 + titled * 3 + opening + defines + whole - order * 2 - s.text.length / 400,
        order,
      });
    });
  });
  picked.sort((x, y) => y.score - x.score);

  const quotes: GuideQuote[] = [];
  const cites: GuideCite[] = [];
  const seen = new Set<string>();
  for (const p of picked) {
    if (quotes.length >= MAX_QUOTES) break;
    if (seen.has(p.sentence.text)) continue;
    // One citation per article, at most two articles, so the answer stays an answer.
    let at = cites.findIndex((c) => c.articleId === p.article.id);
    if (at < 0) {
      if (cites.length >= 2) continue;
      const cite = citeGuide(p.article.id, p.sentence.sectionId ?? undefined) ?? citeGuide(p.article.id);
      if (!cite) continue;
      cites.push({ ...cite, articleId: p.article.id, stale: isStale(cite.checked, now) });
      at = cites.length - 1;
    } else if (!cites[at]?.section && p.sentence.sectionId) {
      // A later quote that sits in a section points the citation there.
      const cite = citeGuide(p.article.id, p.sentence.sectionId);
      if (cite) cites[at] = { ...cite, articleId: p.article.id, stale: isStale(cite.checked, now) };
    }
    seen.add(p.sentence.text);
    quotes.push({ text: p.sentence.text, cite: at });
  }
  if (quotes.length) return { kind: 'answer', quotes, cites };
  return {
    kind: 'none',
    closest: ranked.slice(0, 3).map((r) => ({ id: r.a.id, title: r.a.title, summary: r.a.summary })),
  };
}
