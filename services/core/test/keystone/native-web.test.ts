/**
 * ------------------------------------------------------------------
 *  Title    |  The bar answers with its own model's web search
 *  Ref      |  NW1 · design note: native web search · keystone/web.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  `webFor(model)` has its native branch: a model with a
 *           |  search of its own searches by itself (the toolbox asks
 *           |  the permission gate once on the tools offered); a model
 *           |  without one, a private scope, the setting "NVX Ancile's
 *           |  search" or a refusal keep the bar's own web tools; the
 *           |  setting Off leaves no web at all. What the model searched
 *           |  shows as steps, and its pages as numbered sources.
 * ------------------------------------------------------------------
 */

import type { KeystoneAnswerEvent, ModelConfig } from '@nvx/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { GatewayEvent, ModelRequest } from '../../src/gateway/types';
import { type AgentIn, agentLoop, newOut } from '../../src/keystone/loop';
import { citer, KeystoneToolbox } from '../../src/keystone/toolbox';
import { BAR_NATIVE_USES, type WebLayer, webFor } from '../../src/keystone/web';

const model = (provider: string, provider_model: string): ModelConfig => ({
  id: `${provider}/${provider_model}`,
  provider,
  provider_model,
  display_name: provider_model,
  via: 'direct',
  family: provider,
  context_window: 200_000,
  max_output: 8_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 3, output_per_mtok: 15 },
  enabled: true,
});

const layer: WebLayer = {
  search: async () => ({ ok: true, results: [], note: null, costUsd: 0 }),
  read: async () => ({ ok: false }),
};
const sonnet = model('anthropic', 'claude-sonnet-5-5');
const scope = { private: false, notebookId: 'n1', threadId: 't1', traceId: 'tr1', workspaceId: 'w1' };

describe('webFor', () => {
  it('goes native for a model that has a search of its own', () => {
    const access = webFor(sonnet, layer);
    expect(access).toEqual({
      native: [
        { type: 'web_search_20260209', name: 'web_search', max_uses: BAR_NATIVE_USES },
        { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: BAR_NATIVE_USES },
      ],
    });
    // 29 Nov: Gemini 2.x drops every function tool beside its own search, so the bar keeps NVX Ancile's instead.
    expect(webFor(model('google', 'gemini-2.5-flash'), layer)).toEqual({ layer });
    expect(webFor(model('google', 'gemini-3-pro'), layer)).toEqual({
      native: [{ type: 'google_search', name: 'web_search', max_uses: BAR_NATIVE_USES }],
    });
  });

  it('keeps the search layer for a model without one, for the "NVX Ancile’s search" setting and for a private scope', () => {
    expect(webFor(model('ollama', 'llama3'), layer)).toEqual({ layer });
    expect(webFor(sonnet, layer, { mode: 'ancile' })).toEqual({ layer });
    expect(webFor(sonnet, layer, { private: true })).toEqual({ layer });
    expect(webFor(model('ollama', 'llama3'), null)).toBeNull();
  });

  it('is no web at all when the setting is Off', () => {
    expect(webFor(sonnet, layer, { mode: 'off' })).toBeNull();
  });
});

function toolbox(
  o: { mode?: 'native' | 'ancile' | 'off'; outcome?: 'allow' | 'ask' | 'deny'; online?: boolean } = {},
) {
  const check = vi.fn(async (_req: unknown) => ({ outcome: o.outcome ?? 'allow' }));
  const tb = new KeystoneToolbox();
  tb.bind({
    tools: {
      get: (n: string) => ({ description: n, inputSchema: {}, action: 'web.search', resource: () => n }),
    } as never,
    gate: () => ({ check }) as never,
    online: async () => o.online ?? true,
    web: layer,
    webMode: async () => o.mode ?? 'native',
    guide: { search: () => [], size: 0 },
  });
  return { tb, check };
}

const has = (tb: KeystoneToolbox, web: boolean) => tb.defs({ web }).map((d) => d.name);

describe('the bar’s plan for the web', () => {
  it('asks the gate once on the tools offered, and sends them instead of the bar’s own web tools', async () => {
    const { tb, check } = toolbox();
    const plan = await tb.webPlan(sonnet, scope);
    expect(plan).toEqual({
      serverTools: { web: { search: true, fetch: true, maxUses: BAR_NATIVE_USES } },
      ownTools: false,
    });
    expect(check).toHaveBeenCalledTimes(1);
    expect(check.mock.calls[0]?.[0]).toMatchObject({
      action: 'web.search',
      resource: 'web:search/native',
      scope: { threadId: 't1', notebookId: 'n1', workspaceId: 'w1' },
      args: { native: true, tools: ['web_search_20260209', 'web_fetch_20260209'], max_uses: BAR_NATIVE_USES },
    });
    expect(has(tb, true)).toEqual(expect.arrayContaining(['web_search', 'web_fetch']));
    expect(has(tb, false)).not.toContain('web_search');
    expect(has(tb, false)).not.toContain('web_fetch');
  });

  it.each(['ask', 'deny'] as const)(
    'falls back to the bar’s own web tools when the gate says %s',
    async (outcome) => {
      const { tb } = toolbox({ outcome });
      expect(await tb.webPlan(sonnet, scope)).toEqual({ ownTools: true });
    },
  );

  it('uses the bar’s own tools for a private scope, a model without search, or the NVX Ancile setting, and asks nobody', async () => {
    for (const [m, s, mode] of [
      [sonnet, { ...scope, private: true }, 'native'],
      [model('ollama', 'llama3'), scope, 'native'],
      [sonnet, scope, 'ancile'],
    ] as const) {
      const { tb, check } = toolbox({ mode });
      expect(await tb.webPlan(m, s)).toEqual({ ownTools: true });
      expect(check).not.toHaveBeenCalled();
    }
  });

  it('is no web at all when the setting is Off, and none when online lookups are off', async () => {
    expect(await toolbox({ mode: 'off' }).tb.webPlan(sonnet, scope)).toEqual({ ownTools: false });
    // Online lookups off: native is refused, and the bar's own tools say so themselves when run.
    expect(await toolbox({ online: false }).tb.webPlan(sonnet, scope)).toEqual({ ownTools: true });
  });
});

describe('an answer where the model searches by itself', () => {
  it('sends the tools, shows each search and its pages, and counts the searches in the cost', async () => {
    const { tb } = toolbox();
    const plan = await tb.webPlan(sonnet, scope);
    const seen: ModelRequest[] = [];
    const gateway = {
      async *stream(_chain: ModelConfig[], req: ModelRequest): AsyncGenerator<GatewayEvent> {
        seen.push(req);
        yield { type: 'model', modelId: sonnet.id };
        const c = (
          chunk: GatewayEvent extends infer E ? (E extends { chunk: infer K } ? K : never) : never,
        ) => ({ type: 'chunk', modelId: sonnet.id, chunk }) as GatewayEvent;
        yield c({
          type: 'server_tool',
          phase: 'start',
          callId: 's1',
          tool: 'web_search',
          query: 'tasmania ferry timetable',
        });
        yield c({
          type: 'server_tool',
          phase: 'result',
          callId: 's1',
          tool: 'web_search',
          pages: [
            {
              title: 'Spirit of Tasmania timetable',
              url: 'https://www.spiritoftasmania.com.au/timetable',
              age: null,
            },
            { title: null, url: 'https://example.org/ferry', age: null },
          ],
        });
        yield c({ type: 'text', delta: 'The ferry leaves Devonport at 7:30 pm. '.repeat(6) });
        yield c({
          type: 'finish',
          finishReason: 'stop',
          usage: { inputTokens: 900, outputTokens: 60 },
          costUsd: 0.0187,
          serverTools: { searches: 1, fetches: 0, usd: 0.01 },
        });
      },
    };
    const out = newOut(sonnet.id);
    const a = {
      gateway,
      chain: [sonnet],
      system: 's',
      user: 'when is the ferry',
      tools: tb.defs({ web: false }),
      ...(plan.serverTools && { serverTools: plan.serverTools }),
      cardTool: 'surface_emit',
      maxOutput: 600,
      stop: new AbortController().signal,
      toolbox: tb,
      ctx: { ...scope, urls: new Set<string>(), cite: citer(0), localModel: false } as never,
      emit: async () => ({ ok: false, reason: 'x' }) as never,
      draw: async () => null,
      cardLine: () => undefined,
    } as unknown as AgentIn;
    const events: KeystoneAnswerEvent[] = [];
    for await (const e of agentLoop(a, out)) events.push(e);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.serverTools).toEqual({ web: { search: true, fetch: true, maxUses: BAR_NATIVE_USES } });
    expect((seen[0]?.tools ?? []).map((t) => t.name)).not.toContain('web_search');

    const steps = events.filter((e) => e.type === 'step');
    expect(steps.map((s) => (s.type === 'step' ? [s.state, s.label] : null))).toEqual([
      ['running', 'Searching the web: tasmania ferry timetable'],
      ['done', 'Searched the web: tasmania ferry timetable'],
    ]);
    const done = steps[1];
    expect(done?.type === 'step' && done.sources).toEqual([
      { title: 'Spirit of Tasmania timetable', url: 'https://www.spiritoftasmania.com.au/timetable', n: 1 },
      { title: 'example.org', url: 'https://example.org/ferry', n: 2 },
    ]);
    expect(events.some((e) => e.type === 'citations')).toBe(true);
    expect(out.citations).toHaveLength(2);
    expect(out.outside).toBe(true);
    expect(out.cost).toBeCloseTo(0.0187, 8); // the search is in the call's cost
    expect(out.text).toContain('Devonport');
  });
});
