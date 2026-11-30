/**
 * ------------------------------------------------------------------
 *  Title    |  Adaptive bar: the Answer row is first, judged generically (Cockpit)
 *  Ref      |  design note: adaptive bar · scripts/fixtures/keystone-eval.json
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  No phrase list decides what is a question: three words
 *           |  (or a few characters where words are not spaced) are
 *           |  enough, and the Answer row is first unless one of the
 *           |  person's OWN things (a thread, setting, command, notebook)
 *           |  holds most of the words. Guide passages and workspace
 *           |  hits never take its place. What the model looks up arrives
 *           |  as steps and sources, which the state keeps in order.
 *  How      |  The eval set's 42 prompts through `questionOf` and
 *           |  `strongOwnMatch`, and the stream reducer on recorded
 *           |  events. Pure: no Palette, no network.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { askable, begin, reduce } from '../src/keystone/ask';
import { coverage, questionOf, strongOwnMatch } from '../src/keystone/askRows';
import { webUrl } from '../src/keystone/citations';
import type { KItem } from '../src/keystone/types';

interface Prompt {
  id: string;
  group: string;
  q: string;
  answerFirst: boolean;
}
const SET = JSON.parse(
  readFileSync(resolve(process.cwd(), '../../scripts/fixtures/keystone-eval.json'), 'utf8'),
) as { prompts: Prompt[]; own_items: { section: KItem['section']; title: string }[] };

const own: KItem[] = SET.own_items.map((o, i) => ({
  key: `own ${i}`,
  section: o.section,
  title: o.title,
  icon: 'sparkle',
}));

describe('the Answer row for every prompt in the eval set', () => {
  for (const p of SET.prompts) {
    const row = questionOf(p.q) !== null && !strongOwnMatch(p.q, own);
    it(`${p.id}: "${p.q}" ${p.answerFirst ? 'has the Answer row first' : 'is a command or one of your own things, which comes first'}`, () => {
      expect(row).toBe(p.answerFirst);
    });
  }

  it('is not decided by any phrase: the same words in another order or another language still read as a question', () => {
    for (const q of [
      'engine four stroke how work does',
      'ik wil weten hoe een viertaktmotor werkt',
      '四冲程发动机是怎么工作的',
    ])
      expect(questionOf(q), q).not.toBeNull();
  });

  it('keeps the Answer row from a guide or workspace row: only the person’s own things can come first', () => {
    const guide: KItem = { key: 'g', section: 'guide', title: 'Engines', icon: 'sparkle' };
    const hit: KItem = {
      key: 'm',
      section: 'messages',
      title: 'how does a four stroke engine work',
      icon: 'sparkle',
    };
    expect(strongOwnMatch('how does a four stroke engine work', [guide, hit])).toBe(false);
    const thread: KItem = {
      key: 't',
      section: 'threads',
      title: 'How a four stroke engine works',
      icon: 'sparkle',
    };
    expect(strongOwnMatch('how does a four stroke engine work', [thread])).toBe(true);
    expect(coverage('how does a four stroke engine work', guide)).toBeLessThan(0.5);
  });

  it('a short search is not a question (two words), and an unspaced script needs a few characters', () => {
    expect(questionOf('drift report')).toBeNull();
    expect(askable('東京')).toBe(false);
    expect(askable('東京の天気')).toBe(true);
  });
});

describe('what the model looked up, in the answer state', () => {
  it('keeps each step in order, ends a running one with the same id, and adds sources after the first ones', () => {
    let s = reduce(begin('weather in Hobart'), {
      type: 'start',
      model: null,
      private: false,
      read: { notebook: false, thread: false },
      citations: [],
    });
    s = reduce(s, {
      type: 'step',
      id: 'c1',
      tool: 'lookup_weather',
      label: 'Looking up the weather in Hobart',
      state: 'running',
    });
    expect(s.steps).toHaveLength(1);
    s = reduce(s, {
      type: 'step',
      id: 'c1',
      tool: 'lookup_weather',
      label: 'Looked up the weather in Hobart',
      state: 'done',
      sources: [{ title: 'Open-Meteo' }],
    });
    s = reduce(s, {
      type: 'citations',
      add: [
        { n: 1, kind: 'web', title: 'A page', snippet: 'x', notebook_id: null, url: 'https://example.com/a' },
      ],
    });
    s = reduce(s, {
      type: 'citations',
      add: [{ n: 1, kind: 'web', title: 'A page', snippet: 'x', notebook_id: null }],
    });
    expect(s.steps).toEqual([
      {
        id: 'c1',
        tool: 'lookup_weather',
        label: 'Looked up the weather in Hobart',
        state: 'done',
        sources: [{ title: 'Open-Meteo' }],
      },
    ]);
    expect(s.citations).toHaveLength(1);
    s = reduce(s, {
      type: 'step',
      id: 'c2',
      tool: 'web_search',
      label: 'Searching the web: x',
      state: 'running',
    });
    s = reduce(s, {
      type: 'done',
      model_id: 'm',
      cited: [],
      input_tokens: 1,
      output_tokens: 1,
      cost_usd: 0,
      answer_id: 'ans_1',
    });
    expect(s.steps[1]?.state).toBe('failed'); // still running when the answer ended: it did not finish
    expect(s.answerId).toBe('ans_1');
  });

  it('opens only a web address that is http or https', () => {
    expect(webUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(webUrl('javascript:alert(1)')).toBeNull();
    expect(webUrl('data:text/html,<b>x</b>')).toBeNull();
    expect(webUrl(null)).toBeNull();
  });
});
