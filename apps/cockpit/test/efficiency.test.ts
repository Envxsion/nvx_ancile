/**
 * RF1a in the Cockpit: the value map's words ("Opus 5.5, low: 80 s, $0.55, kept 9 of 10") and the Why lines
 * for the stuck check and lean context. Quiet: a look that spared the turn says nothing.
 */
import type { ValueDot } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { costWords, dotWords, timeWords } from '../src/efficiency/ValueMap';
import { efficiencyLines } from '../src/efficiency/words';

const dot = (over: Partial<ValueDot> = {}): ValueDot => ({
  model_id: 'anthropic/claude-opus-5-5',
  name: 'Opus 5.5',
  effort: 'low',
  tasks: 10,
  ms: 80_000,
  cost_usd: 0.55,
  kept: 9,
  cache_share: 0.6,
  hollow: false,
  private_only: false,
  ...over,
});

describe('the value map in words', () => {
  it('reads a dot as the brief says', () => {
    expect(dotWords(dot())).toBe('Opus 5.5, low: 80 s, $0.55, kept 9 of 10');
    expect(dotWords(dot({ effort: null, cost_usd: 0, ms: 4_200 }))).toBe(
      'Opus 5.5: 4.2 s, free, kept 9 of 10',
    );
  });

  it('times and costs at every size', () => {
    expect(timeWords(300_000)).toBe('5 min');
    expect(costWords(0.0012)).toBe('$0.0012');
    expect(costWords(1.4)).toBe('$1.40');
  });
});

describe('the Why lines', () => {
  it('says what the stuck check did, and nothing for a look that spared the turn', () => {
    const lines = efficiencyLines({
      stuck: [
        {
          act: 'spared_productive',
          basis: 'decider',
          confidence: 0.1,
          at_call: 5,
          failures: 3,
          repeats: 0,
          route: 'x',
        },
        {
          act: 'redirected',
          basis: 'decider',
          confidence: 0.82,
          at_call: 14,
          failures: 6,
          repeats: 4,
          route: 'x',
        },
        { act: 'told', basis: 'free', confidence: 0.75, at_call: 21, failures: 5, repeats: 4, route: null },
      ],
    });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/at step 14.*\(82% sure\)/);
    expect(lines[1]).toMatch(/^Still stuck after that, at step 21: you were told/);
  });

  it('says which tools a lean thread started without', () => {
    expect(efficiencyLines({ left_out: ['web_search'], saved_tokens: 1200 })).toEqual([
      'This thread started without 1 tool its notebook never uses (about 1,200 tokens a request); find_tools can still reach it.',
    ]);
    expect(efficiencyLines(undefined)).toEqual([]);
  });
});
