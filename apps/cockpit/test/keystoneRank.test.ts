/**
 * K2a: Keystone's matching and ranking. Typos, initials and nicknames find
 * what was meant; Top matches lifts what you chose often and lately, and what
 * belongs to the notebook you are in; the counts it learns are ids and numbers.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { boostOf, forgetCounts, LEARN_KEY, learn, readCounts } from '../src/keystone/learn';
import { distance, fold, match } from '../src/keystone/match';
import { rank, TOP_MAX } from '../src/keystone/rank';
import type { KItem } from '../src/keystone/types';

const item = (key: string, title: string, extra: Partial<KItem> = {}): KItem => ({
  key,
  section: 'commands',
  title,
  icon: 'command',
  ...extra,
});

describe('matching', () => {
  it('folds case, accents and punctuation', () => {
    expect(fold('  Café  Crème\u2014nvx-gauges ')).toBe('cafe creme nvx gauges');
  });

  it('counts a swapped pair of letters as one typo', () => {
    expect(distance('setings', 'settings', 2)).toBe(1);
    expect(distance('stetings', 'settings', 2)).toBe(1);
    expect(distance('abc', 'xyz', 1)).toBe(2);
  });

  it('finds through a typo, but never a short word with one', () => {
    expect(match('setings', { title: 'Open settings' }).score).toBeGreaterThan(0.5);
    expect(match('setings', { title: 'Open settings' }).kind).toBe('typo');
    expect(match('termnal', { title: 'Open terminal' }).score).toBeGreaterThan(0);
    // "at" with one wrong letter would match everything.
    expect(match('xt', { title: 'Open terminal' }).score).toBe(0);
  });

  it('takes initials', () => {
    const m = match('nt', { title: 'New thread' });
    expect(m.kind).toBe('acronym');
    expect(m.score).toBeGreaterThan(0.8);
    expect(match('sost', { title: 'Show or hide the side panel' }).score).toBe(0);
    expect(match('soh', { title: 'Show or hide the side panel' }).kind).toBe('acronym');
  });

  it('takes nicknames', () => {
    expect(match('cc', { title: 'Open Claude Code sessions' }).kind).toBe('nickname');
    expect(match('prefs', { title: 'Open settings' }).score).toBeGreaterThan(0.6);
    expect(match('dark mode', { title: 'Night', words: 'theme world' }).score).toBeGreaterThan(0);
    expect(match('convo', { title: 'New thread' }).score).toBeGreaterThan(0);
  });

  it('ranks the whole title over its start over a word inside it', () => {
    const exact = match('tide tables', { title: 'Tide tables' }).score;
    const start = match('tide', { title: 'Tide tables' }).score;
    const inside = match('tables', { title: 'Tide tables' }).score;
    expect(exact).toBe(1);
    expect(start).toBeGreaterThan(inside);
  });

  it('needs every word typed, and weighs extra words below the title', () => {
    expect(match('tide kite', { title: 'Tide tables' }).score).toBe(0);
    const title = match('energy', { title: 'Energy plan' }).score;
    const words = match('energy', { title: 'Tide tables', words: '#energy' }).score;
    expect(words).toBeGreaterThan(0);
    expect(title).toBeGreaterThan(words);
  });
});

describe('Top matches', () => {
  const now = Date.parse('2026-11-07T10:00:00Z');
  const items = [
    item('thread a', 'Drift study', { section: 'threads', learn: 'thread:a' }),
    item('thread b', 'Drift notes', { section: 'threads', learn: 'thread:b', notebookId: 'nb_research' }),
    item('notebook c', 'Drift archive', { section: 'notebooks', learn: 'notebook:c' }),
    item('setting d', 'Drift alarm', { section: 'settings' }),
    item('command e', 'Open drift log', { learn: 'command:e' }),
  ];

  it('takes good matches from across the sections, at most three, and does not repeat them below', () => {
    const r = rank(items, { query: 'drift', notebookId: null, counts: {}, now });
    expect(r.top.length).toBeLessThanOrEqual(TOP_MAX);
    expect(r.top.length).toBeGreaterThanOrEqual(2);
    const below = r.sections.flatMap((s) => s.items.map((i) => i.key));
    for (const t of r.top) expect(below).not.toContain(t.key);
    expect(r.count).toBe(items.length);
  });

  it('lifts what you chose often and lately', () => {
    const counts = { 'thread:a': { n: 12, last: now - 3_600_000 } };
    const r = rank(items, { query: 'drift', notebookId: null, counts, now });
    expect(r.top[0]?.key).toBe('thread a');
  });

  it('a week of silence halves the lift', () => {
    const fresh = boostOf({ n: 8, last: now }, null, now);
    const old = boostOf({ n: 8, last: now - 7 * 86_400_000 }, null, now);
    expect(old).toBeCloseTo(fresh / 2, 5);
  });

  it('lifts what belongs to the notebook you are in', () => {
    const away = rank(items, { query: 'drift', notebookId: null, counts: {}, now });
    const here = rank(items, { query: 'drift', notebookId: 'nb_research', counts: {}, now });
    expect(away.top[0]?.key).toBe('thread a');
    expect(here.top[0]?.key).toBe('thread b');
  });

  it('learned use in this notebook lifts a result more here than elsewhere', () => {
    const counts = { 'command:e': { n: 3, last: now, nb: { nb_x: 3 } } };
    expect(boostOf(counts['command:e'], 'nb_x', now)).toBeGreaterThan(
      boostOf(counts['command:e'], 'nb_y', now),
    );
  });

  it('a typo alone is never a top match', () => {
    const r = rank([item('a', 'Settings'), item('b', 'Setting sun')], {
      query: 'setinsg',
      notebookId: null,
      counts: {},
      now,
    });
    expect(r.top).toEqual([]);
  });

  it('a prefix narrows: no Top matches row, and longer lists', () => {
    const many = Array.from({ length: 30 }, (_, i) => item(`c${i}`, `Command ${i}`));
    const all = rank(many, { query: 'command', notebookId: null, counts: {}, now });
    const scoped = rank(many, { query: 'command', notebookId: null, counts: {}, now, scoped: true });
    expect(all.top.length).toBeGreaterThan(0);
    expect(scoped.top).toEqual([]);
    expect(scoped.count).toBe(30);
    expect(all.count).toBeLessThan(30);
  });

  it('keeps the order its provider gave (Core ranked the message hits)', () => {
    const hits = [
      item('m1', 'Zebra', { section: 'messages', score: 1 }),
      item('m2', 'Apple', { section: 'messages', score: 0.5 }),
    ];
    const r = rank(hits, { query: 'anything at all', notebookId: null, counts: {}, now, scoped: true });
    expect(r.sections[0]?.items.map((i) => i.key)).toEqual(['m1', 'm2']);
  });
});

describe('what is learned', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('is counts and ids only, never words that were typed or titles', () => {
    learn('thread:thr_1', 'nb_1', 1000);
    learn('thread:thr_1', 'nb_1', 2000);
    learn('command:new', null, 3000);
    const raw = localStorage.getItem(LEARN_KEY) ?? '';
    expect(JSON.parse(raw)).toEqual({
      'thread:thr_1': { n: 2, last: 2000, nb: { nb_1: 2 } },
      'command:new': { n: 1, last: 3000 },
    });
    expect(raw).not.toMatch(/Tide|drift/);
  });

  it('keeps the strongest 300 and can be forgotten', () => {
    for (let i = 0; i < 320; i++) learn(`thread:t${i}`, null, 1000 + i);
    expect(Object.keys(readCounts()).length).toBe(300);
    forgetCounts();
    expect(readCounts()).toEqual({});
  });
});
