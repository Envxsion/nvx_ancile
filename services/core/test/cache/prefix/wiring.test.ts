/**
 * ------------------------------------------------------------------
 *  Title    |  CA6a: the guard on the real bus, as main.ts wires it
 *  Ref      |  ROADMAP.md CA6 · wiring/ca6a.ts · docs/events.md
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  `prefixGuardFor(bus)` is the one call main.ts makes.
 *           |  A real chat send through the Gateway that moves the
 *           |  start of the request reaches a listener on the real
 *           |  in-memory bus as `cache.prefix_break`, checked against
 *           |  the declared topic (its schema, its scope, its 8 KB);
 *           |  an extension may not read it; and a bus that fails
 *           |  never fails the send.
 * ------------------------------------------------------------------
 */
import type { ModelConfig } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { MemoryEventBus } from '../../../src/events/bus';
import { Gateway } from '../../../src/gateway/gateway';
import type { ModelClient, ModelRequest, StreamChunk } from '../../../src/gateway/types';
import { prefixGuardFor } from '../../../src/wiring/ca6a';

const A: ModelConfig = {
  id: 'fake/a',
  provider: 'fake',
  provider_model: 'a',
  display_name: 'a',
  via: 'direct',
  family: 'fake',
  context_window: 200_000,
  max_output: 4_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 3, output_per_mtok: 15 },
  enabled: true,
};

class Script implements ModelClient {
  async *stream(): AsyncIterable<StreamChunk> {
    yield { type: 'text', delta: 'The answer, in full.' };
    yield {
      type: 'finish',
      finishReason: 'stop',
      usage: { inputTokens: 100, outputTokens: 10, cachedTokens: 0, cacheReported: true },
    };
  }
}

const req = (rules: string): ModelRequest => ({
  systemBlocks: [rules, 'the snapshot'],
  system: `${rules}\n\nthe snapshot`,
  messages: [{ role: 'user', content: 'a question' }],
  cache: { threadId: 'thr_1', branch: 'msg_1', epochId: 'ep_1' },
  meta: { threadId: 'thr_1', notebookId: 'nbk_1' },
});

async function send(gw: Gateway, r: ModelRequest): Promise<string> {
  let out = '';
  for await (const e of gw.stream([A], r, new AbortController().signal, { purpose: 'chat' }))
    if (e.type === 'chunk' && e.chunk.type === 'text') out += e.chunk.delta;
  return out;
}

describe('the prefix guard on the bus', () => {
  it('publishes cache.prefix_break for a real chat send that moved the start, with the thread and notebook as scope', async () => {
    const bus = new MemoryEventBus();
    const seen: { topic: string; payload: unknown; scope: unknown }[] = [];
    bus.listen({ name: 'test', topics: ['cache.prefix_break'] }, (m) => {
      seen.push({ topic: m.topic, payload: m.payload, scope: m.scope });
    });
    const gw = new Gateway({ client: new Script(), prefixGuard: prefixGuardFor(bus) });
    await send(gw, req('the rules'));
    await send(gw, req('the rules'));
    await send(gw, req('different rules'));
    await bus.idle();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      topic: 'cache.prefix_break',
      scope: { thread: 'thr_1', notebook: 'nbk_1' },
      payload: {
        thread: 'thr_1',
        notebook: 'nbk_1',
        model: 'fake/a',
        layer: 'system',
        reason: 'system_changed',
        index: 0,
        expected: false,
        compared: 4,
      },
    });
    // Nothing of the request's words is in the message.
    expect(JSON.stringify(seen[0])).not.toMatch(/rules|snapshot|question/);
  });

  it('is not readable by an extension', () => {
    const bus = new MemoryEventBus();
    expect(() =>
      bus.listen({ name: 'ext', access: 'extension', topics: ['cache.prefix_break'] }, () => undefined),
    ).toThrow(/may not read cache.prefix_break/);
  });

  it('never fails a send when the bus fails', async () => {
    const down = {
      publishMessage: async () => {
        throw new Error('bus is down');
      },
    };
    const gw = new Gateway({ client: new Script(), prefixGuard: prefixGuardFor(down) });
    await send(gw, req('the rules'));
    await expect(send(gw, req('different rules'))).resolves.toContain('answer');
  });
});
