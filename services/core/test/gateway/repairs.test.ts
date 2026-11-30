/**
 * ------------------------------------------------------------------
 *  Title    |  Repairs in the adapter (PV4)
 *  Ref      |  0.2.0 row PV4 · services/core/src/gateway/repairs.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Each repair works against a fake provider (a stubbed
 *           |  fetch that says what a real one said), shows as a
 *           |  `repair` chunk for the Why panel, and changes nothing
 *           |  else: a field is dropped only when the provider named
 *           |  it, a stand-in name is mapped back before the call
 *           |  leaves the adapter, a filled result invents nothing.
 * ------------------------------------------------------------------
 */

import type { ModelConfig } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiSdkClient } from '../../src/gateway/providers';
import {
  NO_RESULT_RECORDED,
  nameRuleFor,
  optionalFieldNamed,
  repairPairs,
  shortenTools,
} from '../../src/gateway/repairs';
import type { ModelRequest, StreamChunk } from '../../src/gateway/types';

const model: ModelConfig = {
  id: 'node/qwen',
  provider: 'endpoint-pod',
  provider_model: 'qwen',
  display_name: 'Qwen on a pod',
  via: 'direct',
  family: 'qwen',
  context_window: 8_000,
  max_output: 512,
  capabilities: ['tools'],
  price: { input_per_mtok: 0, output_per_mtok: 0 },
  enabled: true,
  base_url: 'http://pod.test/v1',
};

const chunk = (delta: unknown, finish: string | null = null) => ({
  id: '1',
  object: 'chat.completion.chunk',
  created: 1,
  model: 'qwen',
  choices: [{ index: 0, delta, finish_reason: finish }],
});
const sse = (chunks: unknown[]) =>
  new Response(`${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('')}data: [DONE]\n\n`, {
    headers: { 'content-type': 'text/event-stream' },
  });
const answer = () => sse([chunk({ role: 'assistant', content: 'Hi' }), chunk({}, 'stop')]);
const refusal = (message: string) =>
  new Response(JSON.stringify({ error: { message, type: 'invalid_request_error' } }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });

afterEach(() => vi.unstubAllGlobals());

/** A fake provider: the replies in order, and every body it was sent. */
function provider(replies: Array<() => Response>) {
  const bodies: Record<string, any>[] = [];
  let n = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      const reply = replies[Math.min(n++, replies.length - 1)] as () => Response;
      return reply();
    }),
  );
  return bodies;
}

async function run(client: AiSdkClient, req: ModelRequest): Promise<StreamChunk[]> {
  const out: StreamChunk[] = [];
  for await (const c of client.stream(model, req, new AbortController().signal)) out.push(c);
  return out;
}
const repairsOf = (out: StreamChunk[]) =>
  out.flatMap((c) => (c.type === 'repair' ? [`${c.kind}:${c.subject}`] : []));
const newClient = () => new AiSdkClient({ get: async () => undefined }, {});

describe('an optional field the provider does not take', () => {
  it('is dropped when the provider names it, the call is asked again once, and the repair is noted', async () => {
    const bodies = provider([
      () => refusal("Unsupported parameter: 'temperature' is not supported."),
      answer,
    ]);
    const out = await run(newClient(), { messages: [{ role: 'user', content: 'hi' }], temperature: 0.2 });
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.temperature).toBe(0.2);
    expect(bodies[1]).not.toHaveProperty('temperature');
    expect(repairsOf(out)).toEqual(['dropped_field:temperature']);
    expect(out.some((c) => c.type === 'text' && c.delta === 'Hi')).toBe(true);
  });

  it('is remembered for that model, so the next call leaves it out from the start', async () => {
    const bodies = provider([() => refusal('Unrecognized request argument supplied: temperature'), answer]);
    const client = newClient();
    await run(client, { messages: [{ role: 'user', content: 'one' }], temperature: 0.2 });
    const second = await run(client, { messages: [{ role: 'user', content: 'two' }], temperature: 0.2 });
    expect(bodies).toHaveLength(3);
    expect(bodies[2]).not.toHaveProperty('temperature');
    expect(repairsOf(second)).toEqual(['dropped_field:temperature']);
  });

  it('is not dropped for an error that does not name an optional field, and a second refusal is not retried', async () => {
    const bodies = provider([() => refusal('The prompt is too long for this model.')]);
    await expect(
      run(newClient(), { messages: [{ role: 'user', content: 'hi' }], temperature: 0.2 }),
    ).rejects.toBeDefined();
    expect(bodies).toHaveLength(1);

    const again = provider([
      () => refusal("Unsupported parameter: 'temperature'"),
      () => refusal('Something else is wrong with the request.'),
    ]);
    await expect(
      run(newClient(), { messages: [{ role: 'user', content: 'hi' }], temperature: 0.2 }),
    ).rejects.toBeDefined();
    expect(again).toHaveLength(2);
  });

  it('only names a field this request sent, and only for a 400 or 422', () => {
    const named = { status: 400, message: "Unsupported parameter: 'reasoning_effort'" };
    expect(optionalFieldNamed(named, new Set(['effort']))).toBe('effort');
    expect(optionalFieldNamed(named, new Set(['temperature']))).toBeNull();
    expect(optionalFieldNamed({ ...named, status: 500 }, new Set(['effort']))).toBeNull();
    expect(
      optionalFieldNamed({ status: 400, message: 'temperature must be below 2' }, new Set(['temperature'])),
    ).toBeNull();
  });
});

describe('a tool name the provider will not take', () => {
  const long = `mcp__${'a-very-long-server-name-'.repeat(3)}__read_file`;

  it('goes out as a stand-in, and the call comes back under its real name', async () => {
    const bodies = provider([
      () =>
        sse([
          chunk({
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: 'c1',
                type: 'function',
                function: { name: undefined, arguments: '' },
              },
            ],
          }),
          chunk({}, 'tool_calls'),
        ]),
    ]);
    // The stand-in the adapter will send, which the fake provider then calls.
    const rule = nameRuleFor(model.provider);
    const stand = shortenTools([long], rule).out(long);
    expect(stand.length).toBeLessThanOrEqual(64);
    expect(stand).not.toBe(long);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return sse([
          chunk({
            role: 'assistant',
            tool_calls: [
              { index: 0, id: 'c1', type: 'function', function: { name: stand, arguments: '{}' } },
            ],
          }),
          chunk({}, 'tool_calls'),
        ]);
      }),
    );
    const out = await run(newClient(), {
      messages: [{ role: 'user', content: 'read it' }],
      tools: [{ name: long, description: 'Read', inputSchema: { type: 'object', properties: {} } }],
    });
    const sent = bodies.at(-1)?.tools?.[0]?.function?.name;
    expect(sent).toBe(stand);
    const call = out.find((c) => c.type === 'tool_call');
    expect(call).toMatchObject({ type: 'tool_call', tool: long });
    expect(repairsOf(out)).toEqual([`tool_name_shortened:${long}`]);
  });

  it('leaves names that fit alone, and gives the same stand-in every time', () => {
    const rule = nameRuleFor('openai');
    const s = shortenTools(['fs_read', long, 'has space'], rule);
    expect(s.out('fs_read')).toBe('fs_read');
    expect(s.out(long)).toBe(shortenTools([long], rule).out(long));
    expect(s.out('has space')).toMatch(/^has_space_[0-9a-f]{8}$/);
    expect(s.back(s.out(long))).toBe(long);
    expect(s.repairs.map((r) => r.subject)).toEqual([long, 'has space']);
  });

  it('Google names must start with a letter or underscore', () => {
    const s = shortenTools(['9lives'], nameRuleFor('google'));
    expect(s.out('9lives')).toMatch(/^t_9lives_[0-9a-f]{8}$/);
  });
});

describe('calls and results that do not pair', () => {
  const call = (id: string, name = 'fs_read') => ({
    role: 'assistant',
    content: [{ type: 'tool-call', toolCallId: id, toolName: name, input: {} }],
  });
  const result = (id: string, name = 'fs_read') => ({
    role: 'tool',
    content: [{ type: 'tool-result', toolCallId: id, toolName: name, output: { type: 'text', value: 'ok' } }],
  });

  it('drops a result with no call before it', () => {
    const out = repairPairs([{ role: 'user', content: 'x' }, result('lost'), call('a'), result('a')]);
    expect(out.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);
    expect(out.repairs).toEqual([{ kind: 'orphan_result_dropped', subject: 'fs_read' }]);
  });

  it('gives a call with no result a plain one, with the results that are there', () => {
    const two = {
      role: 'assistant',
      content: [
        { type: 'tool-call', toolCallId: 'a', toolName: 'fs_read', input: {} },
        { type: 'tool-call', toolCallId: 'b', toolName: 'fs_write', input: {} },
      ],
    };
    const out = repairPairs([two, result('a'), { role: 'user', content: 'next' }]);
    expect(out.messages.map((m) => m.role)).toEqual(['assistant', 'tool', 'user']);
    const results =
      (out.messages[1]?.content as Array<{ toolCallId: string; output: { value: string } }>) ?? [];
    expect(results.map((r) => r.toolCallId)).toEqual(['a', 'b']);
    expect(results[1]?.output.value).toBe(NO_RESULT_RECORDED);
    expect(out.repairs).toEqual([{ kind: 'missing_result_filled', subject: 'fs_write' }]);
  });

  it('adds a result message when none follows, and leaves a clean history as it was', () => {
    const lonely = repairPairs([call('a'), { role: 'user', content: 'next' }]);
    expect(lonely.messages.map((m) => m.role)).toEqual(['assistant', 'tool', 'user']);
    const clean = [{ role: 'user', content: 'x' }, call('a'), result('a')];
    const same = repairPairs(clean);
    expect(same.repairs).toEqual([]);
    expect(same.messages).toEqual(clean);
  });

  it('is applied to what goes to the provider, and shown as repairs', async () => {
    const bodies = provider([answer]);
    const out = await run(newClient(), {
      messages: [
        { role: 'user', content: 'go' },
        {
          role: 'assistant',
          content: '',
          parts: [
            { type: 'tool_call', call_id: 'c9', tool: 'fs_read', args: {} },
            { type: 'text', text: 'done' },
          ],
        },
        { role: 'user', content: 'and now?' },
      ],
      tools: [{ name: 'fs_read', description: 'Read', inputSchema: { type: 'object', properties: {} } }],
    });
    const roles = ((bodies[0]?.messages ?? []) as Array<{ role: string }>).map((m) => m.role);
    expect(roles).toContain('tool');
    expect(JSON.stringify(bodies[0]?.messages)).toContain(NO_RESULT_RECORDED);
    expect(repairsOf(out)).toEqual(['missing_result_filled:fs_read']);
  });
});
