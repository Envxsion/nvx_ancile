/**
 * ------------------------------------------------------------------
 *  Title    |  MCP stdio bridge: one line in, the lines to print out
 *  Ref      |  DESIGN.md §4.4 · FB-review-16nov T15 · GH1g item 9 (B14)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The logic of src/mcp/stdio.ts, apart from the process
 *           |  (stdin, stdout, the exit code), so it can be tested.
 *           |  A client that can only start a command speaks JSON-RPC
 *           |  on stdin and stdout; each message goes to NVX Ancile's
 *           |  /mcp endpoint with the person's token.
 *  How      |  handle(line) returns the lines to print. Every request
 *           |  gets exactly one answer or error, never silence: a line
 *           |  that is not JSON is a parse error (-32700, id null), JSON
 *           |  that is not a JSON-RPC message an invalid request
 *           |  (-32600, id null), no answer in time or no connection an
 *           |  internal error (-32603) with the request's own id. The
 *           |  call is guarded by a timeout from packages/resilience, so
 *           |  a hung Core cannot hang the client. An event-stream
 *           |  answer is read as messages (the `data:` lines of each
 *           |  event); the framing is never printed. A reply is parsed
 *           |  and written back as one line, so a line break inside it
 *           |  cannot split it. The `Mcp-Session-Id` the server gives is
 *           |  sent on the calls after it. A notification gets no reply,
 *           |  as the protocol says, even when it fails.
 *  Note     |  The token is only ever sent to the address given; it is
 *           |  never printed.
 * ------------------------------------------------------------------
 */

import { DeadlineExceededError, withTimeout } from '@nvx/resilience';

export interface BridgeOptions {
  url: string;
  token: string;
  fetch?: typeof fetch;
  /** How long to wait for NVX Ancile (ms). Default 60 seconds: a tool call can take a while. */
  timeoutMs?: number;
}

export const DEFAULT_BRIDGE_TIMEOUT_MS = 60_000;

const rpcError = (id: unknown, code: number, message: string) =>
  JSON.stringify({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

const isMessage = (v: unknown): v is { jsonrpc?: unknown; id?: unknown; method?: unknown } =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The JSON messages in an event stream: each event's `data:` lines joined, then parsed. */
export function messagesFromEvents(text: string): unknown[] {
  const out: unknown[] = [];
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!data.trim()) continue;
    try {
      out.push(JSON.parse(data));
    } catch {
      /* not a message: skipped, never printed */
    }
  }
  return out;
}

export class StdioBridge {
  private session: string | undefined;

  constructor(private readonly o: BridgeOptions) {}

  /** The lines to print for one line of input (none for a notification, or a blank line). */
  async handle(line: string): Promise<string[]> {
    if (!line.trim()) return [];
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      return [rpcError(null, -32700, 'That line is not JSON.')];
    }
    const batch = Array.isArray(msg) && msg.length > 0 && msg.every(isMessage);
    if (!batch && !(isMessage(msg) && (typeof msg.method === 'string' || 'id' in msg)))
      return [rpcError(null, -32600, 'That is not a JSON-RPC message.')];
    const id = isMessage(msg) ? msg.id : null;
    // A notification has a method and no id: no reply, whatever happens.
    const note = isMessage(msg) && typeof msg.method === 'string' && !('id' in msg);

    const timeoutMs = this.o.timeoutMs ?? DEFAULT_BRIDGE_TIMEOUT_MS;
    try {
      const { status, type, text } = await withTimeout(
        async (signal) => {
          const res = await (this.o.fetch ?? fetch)(this.o.url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              authorization: `Bearer ${this.o.token}`,
              ...(this.session && { 'mcp-session-id': this.session }),
            },
            body: line,
            signal,
          });
          const given = res.headers.get('mcp-session-id');
          if (given) this.session = given;
          return {
            status: res.status,
            type: res.headers.get('content-type') ?? '',
            text: await res.text(),
          };
        },
        { ms: timeoutMs },
      );
      if (note) return [];
      const parsed: unknown[] = /text\/event-stream/i.test(type)
        ? messagesFromEvents(text)
        : (() => {
            try {
              return text.trim() ? [JSON.parse(text)] : [];
            } catch {
              return [];
            }
          })();
      // A reply is a JSON-RPC message (or a batch of them): an error page or `{ "error": … }` is not one.
      const replies = parsed.filter((p) => Array.isArray(p) || (isMessage(p) && p.jsonrpc === '2.0'));
      if (replies.length === 0)
        return [rpcError(id, -32603, `NVX Ancile answered ${status} without a JSON-RPC reply.`)];
      // One line each: a line break inside a reply (pretty-printed JSON) never splits it.
      return replies.map((r) => JSON.stringify(r));
    } catch (err) {
      if (note) return [];
      if (err instanceof DeadlineExceededError)
        return [
          rpcError(
            id,
            -32603,
            `NVX Ancile did not answer within ${Math.round(timeoutMs / 1000)} seconds (${this.o.url}). Check that it is running.`,
          ),
        ];
      return [
        rpcError(id, -32603, `NVX Ancile is not reachable at ${this.o.url}: ${(err as Error).message}`),
      ];
    }
  }
}
