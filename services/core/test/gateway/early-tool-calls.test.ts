/**
 * ------------------------------------------------------------------
 *  Title    |  A drawing call is announced when it begins (GEN2)
 *  Ref      |  gateway/earlyToolCalls.ts · providers.ts · deltaBatcher.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The wireframe starts when a model begins writing a
 *           |  surface_emit call, not when its arguments are done.
 *  How      |  A fake Anthropic stream through the real adapter
 *           |  (content_block_start with the tool name, then
 *           |  input_json_delta pieces): tool_start comes first, then
 *           |  throttled tool_args, all before the complete tool_call,
 *           |  and nothing at all for another tool.
 * ------------------------------------------------------------------
 */

import type { ModelConfig } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { ScrubbingBatcher } from '../../src/conductor/deltaBatcher';
import { EARLY_ARGS_CAP, EarlyToolCalls } from '../../src/gateway/earlyToolCalls';
import { AiSdkClient } from '../../src/gateway/providers';
import type { StreamChunk } from '../../src/gateway/types';

const model = {
  id: 'anthropic/claude-sonnet-5-5',
  provider: 'anthropic',
  provider_model: 'claude-sonnet-5-5',
  display_name: 'Sonnet',
  via: 'direct',
  family: 'claude',
  context_window: 200_000,
  max_output: 8000,
  capabilities: ['tools'],
  price: { input_per_mtok: 1, output_per_mtok: 2 },
  enabled: true,
  base_url: 'http://anthropic.test/v1',
} as ModelConfig;

const sse = (events: [string, unknown][]) =>
  new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });

/** An Anthropic stream that calls `tool` with the argument text in `pieces`. */
function anthropicCall(tool: string, pieces: string[]) {
  return sse([
    [
      'message_start',
      {
        type: 'message_start',
        message: { id: 'm', model: 'x', usage: { input_tokens: 5, output_tokens: 0 } },
      },
    ],
    [
      'content_block_start',
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'toolu_1', name: tool, input: {} },
      },
    ],
    ...pieces.map((p): [string, unknown] => [
      'content_block_delta',
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: p } },
    ]),
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    [
      'message_delta',
      { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 9 } },
    ],
    ['message_stop', { type: 'message_stop' }],
  ]);
}

async function run(tool: string, pieces: string[]): Promise<StreamChunk[]> {
  const client = new AiSdkClient(
    { get: async () => 'k' },
    { fetch: (async () => anthropicCall(tool, pieces)) as typeof fetch },
  );
  const out: StreamChunk[] = [];
  for await (const c of client.stream(
    model,
    {
      messages: [{ role: 'user', content: 'draw it' }],
      tools: [{ name: tool, description: 'd', inputSchema: { type: 'object', properties: {} } }],
    },
    new AbortController().signal,
  ))
    out.push(c);
  return out;
}

const PIECES = ['{"ki', 'nd":"fo', 'rm","spec":{"title":"Trip"', ',"fields":[]}}'];

describe('the adapter announces a surface_emit call when it begins', () => {
  it('sends tool_start, then tool_args, then the whole tool_call', async () => {
    const out = await run('surface_emit', PIECES);
    const types = out.map((c) => c.type);
    expect(types[0]).toBe('tool_start');
    expect(out[0]).toMatchObject({ callId: 'toolu_1', tool: 'surface_emit' });
    const call = types.indexOf('tool_call');
    expect(call).toBeGreaterThan(0);
    expect(types.indexOf('tool_args')).toBeGreaterThan(0);
    expect(types.lastIndexOf('tool_args')).toBeLessThan(call);
    // Throttled in a burst: the first piece is sent, the pieces right behind it are held back.
    expect(out.find((c) => c.type === 'tool_args')).toMatchObject({ partial: '{"ki' });
    expect(out[call]).toMatchObject({ type: 'tool_call', callId: 'toolu_1', args: { kind: 'form' } });
  });

  it('sends nothing early for another tool', async () => {
    const types = (await run('fs_read', ['{"path":"a.md"}'])).map((c) => c.type);
    expect(types).toContain('tool_call');
    expect(types).not.toContain('tool_start');
    expect(types).not.toContain('tool_args');
  });
});

describe('EarlyToolCalls', () => {
  it('throttles to about five a second, never repeats and stops at the cap', () => {
    let t = 0;
    const e = new EarlyToolCalls(undefined, () => t);
    expect(e.start('c', 'surface_emit')).toEqual([{ type: 'tool_start', callId: 'c', tool: 'surface_emit' }]);
    expect(e.start('d', 'fs_read')).toEqual([]);
    expect(e.delta('c', '')).toEqual([]);
    expect(e.delta('c', '{"kind":')).toHaveLength(1);
    t = 100;
    expect(e.delta('c', '"chart"')).toEqual([]);
    t = 250;
    expect(e.delta('c', ',')).toEqual([
      { type: 'tool_args', callId: 'c', tool: 'surface_emit', partial: '{"kind":"chart",' },
    ]);
    t = 600;
    expect(e.delta('c', 'x'.repeat(5000))).toHaveLength(1);
    t = 900;
    expect(e.delta('c', 'more')).toEqual([]);
    expect(e.delta('nobody', 'x')).toEqual([]);
  });

  it('keeps only the first characters', () => {
    const e = new EarlyToolCalls(undefined, () => 0);
    e.start('c', 'surface_emit');
    const [a] = e.delta('c', 'y'.repeat(EARLY_ARGS_CAP * 3));
    expect(a && a.type === 'tool_args' && a.partial.length).toBe(EARLY_ARGS_CAP);
  });
});

describe('the run log gets the early events, with a secret masked', () => {
  it('writes tool.call.started and tool.call.args, and ignores every other chunk', async () => {
    const events: Record<string, unknown>[] = [];
    const b = new ScrubbingBatcher(async (e) => events.push(e as Record<string, unknown>), 'm1', 0);
    expect(await b.early({ type: 'text' })).toBe(false);
    expect(await b.early({ type: 'tool_start', callId: 'c1', tool: 'surface_emit' })).toBe(true);
    expect(
      await b.early({
        type: 'tool_args',
        callId: 'c1',
        tool: 'surface_emit',
        partial: '{"kind":"form","note":"token: abc123def456ghi789"',
      }),
    ).toBe(true);
    expect(events[0]).toEqual({ type: 'tool.call.started', call_id: 'c1', tool: 'surface_emit' });
    expect(events[1]).toMatchObject({ type: 'tool.call.args', call_id: 'c1' });
    expect(String(events[1]?.partial)).toContain('"kind":"form"');
    expect(String(events[1]?.partial)).not.toContain('abc123def456ghi789');
  });
});

describe('the gateway lets the early chunks through at once', () => {
  it('yields tool_start before the next chunk is read, not held for the refusal probe until the call is whole', async () => {
    const { Gateway } = await import('../../src/gateway/gateway');
    const { CircuitBreaker, instantClock } = await import('@nvx/resilience');
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const client = {
      async *stream(): AsyncGenerator<StreamChunk> {
        yield { type: 'tool_start', callId: 'c', tool: 'surface_emit' };
        yield { type: 'tool_args', callId: 'c', tool: 'surface_emit', partial: '{"kind":"form"' };
        await gate;
        yield { type: 'tool_call', callId: 'c', tool: 'surface_emit', args: { kind: 'form' } };
      },
    };
    const gw = new Gateway({ client, breaker: new CircuitBreaker({ clock: instantClock() }) });
    const seen: string[] = [];
    const it = gw
      .stream([model], { messages: [{ role: 'user', content: 'x' }] }, new AbortController().signal)
      [Symbol.asyncIterator]();
    for (let i = 0; i < 4; i++) {
      const r = await Promise.race([
        it.next(),
        new Promise<'stuck'>((res) => setTimeout(() => res('stuck'), 500)),
      ]);
      if (r === 'stuck' || r.done) break;
      if (r.value.type === 'chunk') seen.push(r.value.chunk.type);
    }
    expect(seen).toEqual(['tool_start', 'tool_args']);
    release();
    await it.return?.(undefined);
  });
});
