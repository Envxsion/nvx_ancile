/**
 * The fast matcher against the slow one it replaced (25 Nov). A seeded sweep of typed text
 * (words with a letter swapped, dropped, added or changed, starts of words, initials, accents,
 * nicknames, stop words, very long words) against titles with and without extra words must give
 * the same kind and the same score, to the last digit, from both; and the bounded edit distance
 * must agree with the full one wherever the answer is within the bound.
 */
import { describe, expect, it } from 'vitest';
import * as fast from '../src/keystone/match';
import { corpus } from './support/keystoneCorpus';
import * as legacy from './support/keystoneLegacyMatch';

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rnd = seeded(7);
const int = (n: number) => Math.floor(rnd() * n);
const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)] as T;
const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** One small mistake of the kinds people make. */
function slip(w: string): string {
  if (w.length < 2) return w;
  const i = int(w.length - 1);
  switch (int(4)) {
    case 0:
      return w.slice(0, i) + (w[i + 1] ?? '') + (w[i] ?? '') + w.slice(i + 2);
    case 1:
      return w.slice(0, i) + w.slice(i + 1);
    case 2:
      return w.slice(0, i) + pick([...LETTERS]) + w.slice(i);
    default:
      return w.slice(0, i) + pick([...LETTERS]) + w.slice(i + 1);
  }
}

const EXTRA_TITLES = [
  'Zürich café',
  'naïve Bayes',
  'İstanbul trip',
  'Résumé tips',
  'ＦＵＬＬ width text',
  '日本語 notes',
  'emoji 🚀 launch',
  'x'.repeat(90),
  `${'long'.repeat(25)} word`,
  'a-b_c.d/e f',
  'Claude Code',
  'Night',
  'Open settings',
  'New thread',
  '',
  '   ',
  '2026 tax return',
];
const EXTRA_WORDS = [
  '',
  'theme world',
  'dark light',
  'cc',
  '#notion notion',
  'claude code sessions',
  'thread',
];
const NICK_QUERIES = [
  'cc',
  'dark mode',
  'light mode',
  'prefs',
  'convo',
  'nb',
  'hotkeys',
  'side panel',
  'chatgpt',
];
const STOPS = ['the', 'of', 'with', 'my', 'a', 'to'];

describe('the fast matcher finds what the slow one did', () => {
  const titles = [...new Set([...corpus().map((i) => i.title), ...EXTRA_TITLES])];
  const hays = titles.map((title) => ({ title, words: pick(EXTRA_WORDS) || undefined }));
  const vocabulary = [
    ...new Set(
      titles
        .join(' ')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length > 1 && w.length < 40),
    ),
  ];

  function query(): string {
    const hay = pick(hays);
    const own = hay.title.split(/\s+/).filter(Boolean);
    const word = () => (rnd() < 0.5 && own.length ? pick(own) : pick(vocabulary));
    let q: string;
    switch (int(8)) {
      case 0:
        q = word();
        break;
      case 1:
        q = slip(word());
        break;
      case 2:
        q = word().slice(0, 1 + int(5));
        break;
      case 3:
        q = [word(), slip(word()), word()].slice(0, 1 + int(3)).join(' ');
        break;
      case 4:
        q = own
          .map((w) => w[0] ?? '')
          .join('')
          .slice(0, 2 + int(4));
        break;
      case 5:
        q = `${pick(STOPS)} ${word()} ${pick(STOPS)} ${slip(word())}`;
        break;
      case 6:
        q = pick(NICK_QUERIES);
        break;
      default:
        q = hay.title.toUpperCase().slice(0, 3 + int(30));
    }
    return rnd() < 0.15 ? ` ${q}, ` : q;
  }

  it('gives the same kind and score for 2,000 typed texts against every title', () => {
    let compared = 0;
    let matched = 0;
    for (let n = 0; n < 2000; n++) {
      const q = query();
      // Every title for a few, a sample for the rest: the sweep is wide and the run stays short.
      const sample = n % 20 === 0 ? hays : Array.from({ length: 120 }, () => pick(hays));
      for (const hay of sample) {
        const a = legacy.match(q, hay);
        const b = fast.match(q, hay);
        compared++;
        if (a.score) matched++;
        if (a.kind !== b.kind || a.score !== b.score)
          expect({ q, hay, got: b }, `legacy said ${JSON.stringify(a)}`).toEqual({ q, hay, got: a });
      }
    }
    expect(compared).toBeGreaterThan(100_000);
    // The sweep is no use if almost nothing matches: typos, starts and nicknames must be well represented.
    expect(matched).toBeGreaterThan(5_000);
  });

  it('folds as it did, for plain text, accents, width forms, marks and symbols', () => {
    for (const s of [
      ...titles,
      'Ｃａｆé  ',
      "it's a \u2014 dash",
      'école',
      '  ',
      '',
      'a\tb\nc',
      'ǅ lj',
      '٣ arabic digit',
      '#tag-1',
    ]) {
      expect(fast.fold(s), JSON.stringify(s)).toBe(legacy.fold(s));
    }
  });

  it('measures the edit distance as before wherever it is within the bound', () => {
    for (let n = 0; n < 20_000; n++) {
      const a = pick(vocabulary);
      const b = rnd() < 0.5 ? slip(slip(a)) : pick(vocabulary);
      const max = 1 + int(2);
      const want = legacy.distance(a, b, max);
      const got = fast.distance(a, b, max);
      expect(got <= max, `${a} ${b} ${max}`).toBe(want <= max);
      if (want <= max) expect(got).toBe(want);
    }
  });
});
