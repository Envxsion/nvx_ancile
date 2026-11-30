/**
 * ------------------------------------------------------------------
 *  Title    |  Fact check on the search layer
 *  Ref      |  WB2 §5 · DESIGN.md §10 · factcheck/web.ts
 *  ID       |  core tests
 * ------------------------------------------------------------------
 *  Purpose  |  Fact check's lookup step now asks the layer, with no
 *           |  behaviour lost: the gate still decides each real query,
 *           |  a refusal or a private notebook still searches nothing,
 *           |  the model routes still answer when the layer has
 *           |  nothing, and the evidence is now the page's passage.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope, FactcheckWebStatus } from '@nvx/contracts';
import { describe, expect, it, vi } from 'vitest';
import { lookupWebEvidence } from '../../src/factcheck/steps';
import { gatedWeb, newTally, type WebHit } from '../../src/factcheck/web';
import type { WebChain } from '../../src/factcheck/web-models';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { DEFAULT_SCOPE } from '../../src/scopes/resolve';
import { bestPassage, layerFactcheckWeb, outcomesOf } from '../../src/search/factcheck';
import { json } from './recorded';
import { type TestLayerOpts, testLayer } from './support';

const ARTICLE = `<html><body><article>
<p>Mount Everest is Earth's highest mountain above sea level, located in the Mahalangur Himal sub-range.</p>
<p>Its elevation of 8,849 metres was most recently established in 2020 by the Chinese and Nepali authorities.</p>
</article></body></html>`;

const scopeOf = (priv = false): EffectiveScope => ({
  notebook_id: 'nbk_1',
  thread_id: null,
  private: priv,
  scope: { ...DEFAULT_SCOPE, ...(priv ? { data_leaves_machine: false } : {}) },
  provenance: {} as never,
  clamped: [],
  tool_presets: [],
});

const net: TestLayerOpts['handler'] = (s) =>
  s.url.endsWith('/robots.txt')
    ? new Response('', { status: 404 })
    : s.url === 'https://en.wikipedia.org/wiki/Mount_Everest'
      ? new Response(ARTICLE, { headers: { 'content-type': 'text/html' } })
      : null;

function fakeModels(hits: WebHit[] = []) {
  const describe: FactcheckWebStatus = {
    ready: false,
    via: null,
    reason: 'none',
    spent_today_usd: 0,
    cap_usd: 0.25,
    routes: [
      {
        id: 'google',
        label: 'Gemini with Google Search',
        state: 'no_model',
        model_id: null,
        reason: 'No Google Flash-Lite model is ready.',
        rested_until: null,
        free_left: null,
      },
    ],
  };
  const chain: WebChain = {
    search: vi.fn(async () => hits),
    status: async () => ({ ready: false, reason: 'none' }),
    describe: async () => describe,
    spentToday: async () => 0,
  };
  return chain;
}

function lookupWith(web: WebChain, scope = scopeOf(), leaveOk = false) {
  const gate = createGate({
    policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('balanced')),
    store: new MemoryPermissionStore(),
    workspaceRoot: '/workspace',
    scopes: { effective: async () => scope },
  });
  const tally = newTally();
  const lookup = gatedWeb({
    web,
    gate,
    userId: 'u',
    ctx: { threadId: 'thr_1', notebookId: 'nbk_1', workspaceId: 'wsp_1', runId: null, traceId: 't' },
    tally,
    leaveOk,
  });
  if (!lookup) throw new Error('no lookup');
  return { lookup, tally };
}

const sig = new AbortController().signal;

describe('fact check on the search layer', () => {
  it('searches with no key at all, through the gate, and quotes the page rather than the snippet', async () => {
    const { layer } = await testLayer({ handler: net });
    const models = fakeModels();
    const { lookup, tally } = lookupWith(layerFactcheckWeb({ layer, models }));
    const evidence = await lookupWebEvidence(lookup, 'Mount Everest has an elevation of 8,849 metres', sig);
    expect(evidence.length).toBeGreaterThan(0);
    const top = evidence[0];
    expect(top?.origin).toBe('web');
    expect(top?.ref).toBe('https://en.wikipedia.org/wiki/Mount_Everest');
    expect(top?.quote).toContain('8,849 metres was most recently established');
    expect(top?.via).toMatchObject({ route: 'ancile', cost_usd: 0, free: true });
    expect(tally.searches).toBe(1);
    expect(tally.lookups[0]?.route).toBe('ancile');
    expect(models.search).not.toHaveBeenCalled();
  });

  it('when the layer has nothing quotable, the model routes answer as before', async () => {
    const { layer } = await testLayer({
      handler: (s) => (s.host === 'en.wikipedia.org' ? json({ query: { search: [] } }) : null),
    });
    const models = fakeModels([
      {
        title: 'Everest',
        url: 'https://m.example/e',
        snippet: 'It is 8,849 m.',
        via: { route: 'google', label: 'Gemini', model_id: 'g', cost_usd: 0.002, free: false },
      },
    ]);
    const { lookup } = lookupWith(layerFactcheckWeb({ layer, models }));
    const hits = await lookup('Mount Everest is 8,849 m', sig);
    expect(hits?.[0]?.via?.route).toBe('google');
    expect(models.search).toHaveBeenCalledOnce();
  });

  it('a private notebook: refused by the gate without the setting; with it, the query is shown on the check', async () => {
    const t = await testLayer({
      handler: net,
      privacy: async (_w, leaveOk) => ({ private: true, allowed: leaveOk === true }),
    });
    const models = fakeModels();
    const web = layerFactcheckWeb({ layer: t.layer, models });
    expect(await lookupWith(web, scopeOf(true)).lookup('Mount Everest is 8,849 m', sig)).toBeNull();
    expect(t.net.sent).toHaveLength(0);
    const allowed = await lookupWith(web, scopeOf(true), true).lookup(
      'Mount Everest elevation 8,849 metres',
      sig,
    );
    expect(allowed?.[0]?.via?.label).toMatch(/^Searched for “Mount Everest elevation 8,849 metres” with /);
    expect(models.search).not.toHaveBeenCalled();
  });

  it('a layer that refuses a place never falls back to a model', async () => {
    const t = await testLayer({ privacy: { private: true, allowed: false } });
    const models = fakeModels([{ title: 'x', url: 'https://x.example', snippet: 'x' }]);
    const web = layerFactcheckWeb({ layer: t.layer, models });
    expect(
      await web.search('claim', sig, newTally(), { notebookId: 'nbk_p', threadId: null, leaveOk: false }),
    ).toEqual([]);
    expect(models.search).not.toHaveBeenCalled();
  });

  it('is ready with no key and no SearXNG, and says which route comes first', async () => {
    const { layer } = await testLayer();
    const web = layerFactcheckWeb({ layer, models: fakeModels() });
    expect(await web.status?.()).toEqual({ ready: true, via: 'ancile' });
    const d = await web.describe();
    expect(d.ready).toBe(true);
    expect(d.routes[0]).toMatchObject({ id: 'ancile', state: 'ready' });
    expect(d.routes[1]?.id).toBe('google');
  });

  it('a finished check teaches the reliability counts: agreeing evidence kept, disagreeing contradicted', async () => {
    const t = await testLayer({ handler: net });
    const { lookup } = lookupWith(layerFactcheckWeb({ layer: t.layer, models: fakeModels() }));
    const ev = await lookupWebEvidence(lookup, 'Mount Everest has an elevation of 8,849 metres', sig);
    const ref = ev[0]?.ref ?? '';
    const via = ev[0]?.via;
    const outcomes = outcomesOf([
      {
        claim: 'Mount Everest has an elevation of 8,849 metres',
        verdict: 'verified',
        evidence: [{ ref, kind: 'url', stance: 'supports', ...(via && { via }) }],
      },
      {
        claim: 'Everest is 9,000 metres',
        verdict: 'contradicted',
        evidence: [{ ref, kind: 'url', stance: 'supports', ...(via && { via }) }],
      },
      {
        claim: 'Everest might grow',
        verdict: 'unverified',
        evidence: [{ ref, kind: 'url', stance: 'supports', ...(via && { via }) }],
      },
    ]);
    expect(outcomes.map((o) => o.outcome)).toEqual(['kept', 'contradicted']);
    expect(outcomes[0]?.engines).toContain('wikipedia');
  });

  it('picks the passage that shares most words with the claim', () => {
    const text =
      'Short.\nThe Eiffel Tower is in Paris and was finished in 1889 for the World Fair.\nUnrelated text about gardens and roses that is long enough to count.';
    expect(bestPassage(text, 'When was the Eiffel Tower finished?')).toContain('1889');
    expect(bestPassage(text, 'quantum chromodynamics')).toBe('');
  });
});
