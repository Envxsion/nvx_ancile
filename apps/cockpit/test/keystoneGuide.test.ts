/**
 * K2a: questions about NVX Ancile are answered from the built-in guide only:
 * two or three sentences quoted word for word, each article cited by title,
 * section and checked date. No answer says so and offers the closest articles.
 * An article past its re-check date is marked as possibly out of date.
 */
import { describe, expect, it } from 'vitest';
import { type Article, registerChapter } from '../src/help/articles';
import {
  answerFromGuide,
  GUIDE_RECHECK_DAYS,
  isQuestion,
  isStale,
  plain,
  sentencesOf,
  termsOf,
} from '../src/keystone/guideAnswer';

const NOW = new Date('2026-11-07T00:00:00Z');

const COSTS: Article = {
  id: 'kx-costs',
  title: 'What an answer costs',
  summary: 'Why an answer can cost money, and where to see it.',
  keywords: 'cost money price receipt',
  checked: '2026-10-20',
  body: `Every answer has a receipt.

### Why an answer costs money
A model you pay for by the token charges for what it reads and what it writes. **Long threads cost more**, because the model reads the thread again each time. A plan or a model on your own computer costs nothing per token.

### Where to see it
Open the receipt under an answer to see its tokens and its cost.`,
};
const SAVED: Article = {
  id: 'kx-saved',
  title: 'Where your chat is kept',
  summary: 'Every thread lives in the data folder.',
  checked: '2025-01-10',
  body: `Every thread lives in NVX Ancile's data folder on this computer. A coding engine also keeps a session file of its own, which the thread's details list under Stored in.`,
};
const OTHER: Article = {
  id: 'kx-kites',
  title: 'Flying kites',
  summary: 'Nothing to do with money.',
  body: 'Kites fly on windy days.',
};

registerChapter({ id: 'kx', title: 'Test chapter', articles: [COSTS, SAVED, OTHER] });
const articles = [COSTS, SAVED, OTHER];

describe('what is a question', () => {
  it.each([
    'why did this answer cost money?',
    'where is this chat saved',
    'does Kimi train on my chats',
    'How do I pin?',
  ])('“%s” is', (q) => expect(isQuestion(q)).toBe(true));
  it.each(['tide tables', 'open settings', '200k tokens on sonnet'])('“%s” is not', (q) =>
    expect(isQuestion(q)).toBe(false),
  );
  it('keeps the words that carry the meaning', () => {
    expect(termsOf('Why did this answer cost money?')).toEqual(['answer', 'cost', 'money']);
  });
});

describe('answers', () => {
  it('quotes the guide word for word and cites the article, the section and the checked date', () => {
    const a = answerFromGuide('why did this answer cost money?', { articles, now: NOW });
    if (a.kind !== 'answer') throw new Error('expected an answer');
    expect(a.quotes.length).toBeGreaterThanOrEqual(1);
    expect(a.quotes.length).toBeLessThanOrEqual(3);
    // Every quote is a sentence of an article (or its one-line summary), with only its markdown taken off.
    for (const q of a.quotes) {
      const from = articles.find((x) => x.id === a.cites[q.cite]?.articleId) as Article;
      expect([...sentencesOf(from).map((s) => s.text), plain(from.summary)]).toContain(q.text);
      expect(`${plain(from.summary)} ${plain(from.body)}`).toContain(q.text);
    }
    const cite = a.cites.find((c) => c.section);
    expect(cite).toMatchObject({
      articleId: 'kx-costs',
      title: 'What an answer costs',
      section: 'Why an answer costs money',
      checked: '2026-10-20',
      stale: false,
      url: '/open/help?topic=kx-costs#why-an-answer-costs-money',
    });
  });

  it('marks an article past its re-check date as possibly out of date', () => {
    const a = answerFromGuide('where is my chat saved?', { articles, now: NOW });
    if (a.kind !== 'answer') throw new Error('expected an answer');
    expect(a.cites[0]).toMatchObject({ articleId: 'kx-saved', stale: true, section: null });
    expect(isStale('2026-10-20', NOW)).toBe(false);
    expect(isStale(new Date(NOW.getTime() - (GUIDE_RECHECK_DAYS + 1) * 86_400_000).toISOString(), NOW)).toBe(
      true,
    );
    expect(isStale(null, NOW)).toBe(false);
  });

  it('says when the guide has no answer, and offers the closest articles', () => {
    const a = answerFromGuide('why is the moon made of cheese?', { articles, now: NOW });
    expect(a).toEqual({ kind: 'none', closest: [] });
    const near = answerFromGuide('what does a receipt weigh in grams on mars?', { articles, now: NOW });
    expect(near.kind).toBe('none');
    if (near.kind === 'none') expect(near.closest.map((c) => c.id)).toContain('kx-costs');
  });

  it('cites at most two articles, so the answer stays an answer', () => {
    const a = answerFromGuide('thread', { articles, now: NOW });
    if (a.kind === 'answer') expect(new Set(a.cites.map((c) => c.articleId)).size).toBeLessThanOrEqual(2);
  });
});

describe('the real guide', () => {
  it('answers “why did this answer cost money?” from the core chapters, offline', async () => {
    const { loadGuide } = await import('../src/help/lazyGuide');
    await loadGuide();
    const a = answerFromGuide('why did this answer cost money?', { now: NOW });
    expect(a.kind).toBe('answer');
    if (a.kind === 'answer') {
      expect(a.quotes.length).toBeGreaterThan(0);
      for (const c of a.cites) expect(c.url).toMatch(/^\/open\/help\?topic=/);
    }
  });
});
