/**
 * ------------------------------------------------------------------
 *  Title    |  K5: the bar draws the weather first, and explains NVX Ancile from its guide
 *  Ref      |  K5 · keystone/ask.ts, viewMatch.ts, guideBrief.ts, help/workspaceGuide.ts
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The row for "weather in Melbourne" says no model is asked
 *           |  before Enter; the stream puts the cards on screen before
 *           |  any words; the guide finds a passage, with its section,
 *           |  for the four example questions, and none for a
 *           |  feature it does not have.
 *  How      |  Pure state and the real guide. No Core, no network.
 * ------------------------------------------------------------------
 */

import type { KeystoneViewDecl, Surface } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { begin, reduce } from '../src/keystone/ask';
import { guidePassages } from '../src/keystone/guideBrief';
import { viewRow } from '../src/keystone/viewMatch';

const WEATHER: KeystoneViewDecl = {
  id: 'lookup.weather',
  title: 'Weather',
  from: 'Open-Meteo',
  phrases: ['weather'],
  params: {
    defaults: {},
    label: 'Weather in {place}',
    capture: { param: 'place', patterns: ['weather in {x}', 'is it raining in {x}', 'forecast for {x}'] },
  },
};

const surface = (id: string, kind: string): Surface =>
  ({
    id,
    kind,
    spec: {},
    source: 'ancile',
    status: 'open',
    private: false,
    tainted: false,
    created_at: '2026-11-25T00:00:00Z',
    answered_at: null,
  }) as unknown as Surface;

describe('the weather row and its surfaces', () => {
  it('offers the row before Enter and sends nothing; it says where it is from and that no model is asked', () => {
    let sent = 0;
    const row = viewRow('weather in melbourne', [WEATHER], () => {
      sent += 1;
    });
    expect(row?.title).toBe('Weather in Melbourne');
    expect(row?.meta).toBe('Drawn from Open-Meteo. No model asked');
    expect(sent).toBe(0);
    expect(viewRow('is it raining in Sydney?', [WEATHER], () => {})?.title).toBe('Weather in Sydney');
    expect(viewRow('weather in Melbourne tomorrow', [WEATHER], () => {})).toBeNull();
  });

  it('puts both cards on screen before any words, the second under the first, with the source line', () => {
    let s = begin('weather in Melbourne');
    s = reduce(s, {
      type: 'surface_open',
      surface: surface('sf_aaaaaaaaaaaaaaaa', 'figures'),
      size: 'compact',
      rung: 1,
      view: 'lookup.weather',
      line: 'Melbourne: Partly cloudy. From Open-Meteo. No model asked.',
    });
    s = reduce(s, {
      type: 'surface_open',
      surface: surface('sf_bbbbbbbbbbbbbbbb', 'chart'),
      size: 'tall',
      rung: 1,
      also: true,
    });
    expect(s.text).toBe('');
    expect(s.surface?.surface.kind).toBe('figures');
    expect(s.more.map((m) => m.surface.kind)).toEqual(['chart']);
    s = reduce(s, { type: 'surface_done', surface_id: 'sf_bbbbbbbbbbbbbbbb' });
    expect(s.more[0]?.done).toBe(true);
    expect(s.surface?.line).toContain('From Open-Meteo. No model asked.');
  });
});

describe('the guide passages for a question about NVX Ancile', () => {
  const cases: [string, string, RegExp][] = [
    ['how do I float a window?', 'Panes and floating windows', /Ctrl Alt F/],
    ['how does the agents board work?', 'The agents board', /agents board as a pane/],
    ['what are surfaces?', 'Surfaces: cards and charts in answers', /small card|surface/i],
    ['what can Ctrl K do?', 'What Ctrl K can do with a question', /Ctrl K/],
  ];
  for (const [q, title, text] of cases)
    it(`finds the section for "${q}"`, async () => {
      const got = await guidePassages(q);
      expect(got.length).toBeGreaterThan(0);
      expect(got.length).toBeLessThanOrEqual(3);
      expect(got.some((g) => g.title === title || g.title === 'Keystone (Ctrl K)')).toBe(true);
      expect(got.map((g) => g.text).join(' ')).toMatch(text);
      expect(got.every((g) => g.text.length <= 700)).toBe(true);
    });

  it('sends nothing for a feature the guide does not have', async () => {
    expect(await guidePassages('how do I teleport my notebook to Mars?')).toEqual([]);
  });
});
