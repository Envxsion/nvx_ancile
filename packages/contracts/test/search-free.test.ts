/**
 * ------------------------------------------------------------------
 *  Title    |  Free web search and the rotation: the contract
 *  Ref      |  ROADMAP WB3 · search-free.ts
 *  ID       |  contracts tests
 * ------------------------------------------------------------------
 *  Purpose  |  The request and reply Core and Knowledge agree on, the
 *           |  one Free web search setting, and the rotation view.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import {
  DdgsReply,
  DdgsRequest,
  PutWebSearchSettings,
  WebEngineId,
  WebRotationView,
  WebSearchSettings,
} from '../src/search';

describe('free web search', () => {
  it('is an engine, and the setting is on by default', () => {
    expect(WebEngineId.options).toContain('ddgs');
    expect(WebSearchSettings.parse({}).free_web).toBe(true);
    expect(PutWebSearchSettings.parse({ free_web: false })).toEqual({ free_web: false });
  });

  it('asks Knowledge for a query only, with limits', () => {
    expect(DdgsRequest.parse({ query: ' everest ' })).toEqual({
      query: 'everest',
      kind: 'general',
      max_results: 10,
      proxy: null,
      timeout_s: 4,
    });
    expect(DdgsRequest.safeParse({ query: 'x', notebook_text: 'secret' }).success).toBe(false);
    expect(DdgsRequest.safeParse({ query: '' }).success).toBe(false);
    expect(DdgsRequest.safeParse({ query: 'x'.repeat(401) }).success).toBe(false);
    expect(DdgsRequest.safeParse({ query: 'x', kind: 'images' }).success).toBe(false);
  });

  it('answers with a state, results and every backend it skipped and why', () => {
    const reply = {
      state: 'ok',
      results: [{ url: 'https://a.example', title: 'A', snippet: 's', published: null, source: null }],
      skipped: [{ backend: 'bing', reason: 'bot_check', note: 'It showed a robot check.' }],
      note: null,
      ms: 90,
    };
    expect(DdgsReply.parse(reply).skipped[0]?.reason).toBe('bot_check');
    expect(DdgsReply.safeParse({ ...reply, state: 'solved' }).success).toBe(false);
    expect(
      DdgsReply.safeParse({ ...reply, skipped: [{ backend: 'bing', reason: 'captcha_solved', note: '' }] })
        .success,
    ).toBe(false);
  });

  it('shows the rotation as lanes with positions, and what can be added', () => {
    const view = {
      free_web: true,
      last: { engine: 'ddgs', name: 'Free web search', at: '2026-11-26T10:00:00.000Z', kind: 'general' },
      entries: [
        {
          engine: 'ddgs',
          name: 'Free web search',
          lane: 'free',
          position: 1,
          state: 'ready',
          rested_until: null,
          quota: { period: 'day', used: 3, limit: 500 },
          last_asked_at: '2026-11-26T10:00:00.000Z',
          last_answered_at: '2026-11-26T10:00:00.000Z',
          answered: 3,
        },
      ],
      add: [{ engine: 'tavily', name: 'Tavily', done: false, how: 'Paste a key.' }],
    };
    expect(WebRotationView.parse(view).entries[0]?.lane).toBe('free');
    expect(WebRotationView.safeParse({ ...view, add: [{ ...view.add[0], engine: 'brave' }] }).success).toBe(
      false,
    );
  });
});
