/**
 * ------------------------------------------------------------------
 *  Title    |  GH1g B14: the MCP stdio bridge
 *  Ref      |  FB-review-16nov T15 · DESIGN §4.4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A hung Core no longer hangs the client for ever (a
 *           |  timeout through packages/resilience); a line that is
 *           |  not JSON, or not a JSON-RPC message, gets a JSON-RPC
 *           |  error instead of silence; an event-stream answer is read
 *           |  as messages and never printed as raw framing; a reply
 *           |  with a line break in it is one line; the session id the
 *           |  server gives is sent back.
 *  How      |  The bridge's own line handler over a fake fetch.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { StdioBridge } from '../../src/mcp/stdioBridge';

type Fetch = typeof fetch;
const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });

const bridge = (f: Fetch, timeoutMs = 2_000) =>
  new StdioBridge({ url: 'http://127.0.0.1:7700/mcp', token: 'tok', fetch: f, timeoutMs });

const req = (id: unknown, method = 'tools/list') => JSON.stringify({ jsonrpc: '2.0', id, method });

describe('GH1g B14: the stdio bridge', () => {
  it('answers a line that is not JSON with a parse error, not silence', async () => {
    const out = await bridge((() => Promise.reject(new Error('never called'))) as Fetch).handle('{not json');
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0] as string)).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32700 } });
  });

  it('answers JSON that is not a JSON-RPC message with an invalid-request error', async () => {
    for (const line of ['42', '"hello"', '{"foo":1}', '[]']) {
      const out = await bridge((() => Promise.reject(new Error('never called'))) as Fetch).handle(line);
      expect(JSON.parse(out[0] as string), line).toMatchObject({ id: null, error: { code: -32600 } });
    }
  });

  it('stops waiting for a Core that never answers, and says so, with the request’s id', async () => {
    const hang: Fetch = ((_url: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as Fetch;
    const started = Date.now();
    const out = await bridge(hang, 60).handle(req(7));
    expect(Date.now() - started).toBeLessThan(1_500);
    const reply = JSON.parse(out[0] as string);
    expect(reply).toMatchObject({ jsonrpc: '2.0', id: 7, error: { code: -32603 } });
    expect(reply.error.message).toMatch(/did not answer/);
  });

  it('is silent about a notification, even when it fails', async () => {
    const note = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(await bridge((async () => json('')) as Fetch).handle(note)).toEqual([]);
    expect(await bridge((() => Promise.reject(new Error('down'))) as Fetch).handle(note)).toEqual([]);
  });

  it('reads an event-stream answer as messages and never prints the framing', async () => {
    const sse = 'event: message\nid: 1\ndata: {"jsonrpc":"2.0","id":3,\ndata: "result":{"ok":true}}\n\n';
    const f: Fetch = (async () =>
      new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })) as Fetch;
    const out = await bridge(f).handle(req(3));
    expect(out).toHaveLength(1);
    expect(out[0]).not.toMatch(/event:|data:/);
    expect(JSON.parse(out[0] as string)).toEqual({ jsonrpc: '2.0', id: 3, result: { ok: true } });
  });

  it('prints a reply that holds a line break as one line', async () => {
    const pretty = '{\n  "jsonrpc": "2.0",\n  "id": 4,\n  "result": { "text": "a\\nb" }\n}\n';
    const out = await bridge((async () => json(pretty)) as Fetch).handle(req(4));
    expect(out).toHaveLength(1);
    expect(out[0]).not.toContain('\n');
    expect(JSON.parse(out[0] as string)).toEqual({ jsonrpc: '2.0', id: 4, result: { text: 'a\nb' } });
  });

  it('turns an answer that is not JSON-RPC into an error with the status', async () => {
    const out = await bridge(
      (async () => new Response('<html>nope</html>', { status: 502 })) as Fetch,
    ).handle(req(5));
    expect(JSON.parse(out[0] as string)).toMatchObject({ id: 5, error: { code: -32603 } });
    expect((JSON.parse(out[0] as string) as { error: { message: string } }).error.message).toContain('502');
  });

  it('sends back the session id the server gave', async () => {
    const seen: (string | null)[] = [];
    const f: Fetch = (async (_u: unknown, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get('mcp-session-id'));
      return json(
        { jsonrpc: '2.0', id: 1, result: {} },
        { headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess-1' } },
      );
    }) as Fetch;
    const b = bridge(f);
    await b.handle(req(1));
    await b.handle(req(2));
    expect(seen).toEqual([null, 'sess-1']);
  });

  it('sends the token and the line it was given', async () => {
    let init: RequestInit | undefined;
    const f: Fetch = (async (_u: unknown, i?: RequestInit) => {
      init = i;
      return json({ jsonrpc: '2.0', id: 8, result: {} });
    }) as Fetch;
    await bridge(f).handle(req(8));
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer tok');
    expect(init?.body).toBe(req(8));
  });
});
