/**
 * ------------------------------------------------------------------
 *  Title    |  JSON-RPC over lines (the wire of ACP)
 *  Ref      |  docs/engines.md · agentclientprotocol.com (transports)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Speak newline-delimited JSON-RPC 2.0 with an engine's
 *           |  process over its stdin and stdout, in both directions:
 *           |  requests we send and wait on, notifications, and the
 *           |  requests the engine sends us (permission, files,
 *           |  terminals) that we must answer.
 *  How      |  One line is one message. A line that is not JSON is the
 *           |  engine talking to itself (a banner, a log) and is
 *           |  counted, not obeyed. A line over the size limit closes
 *           |  the connection. When the stream ends, every request
 *           |  still waiting fails with PeerClosed so a turn never
 *           |  hangs on a dead engine.
 *  Note     |  Written against the stdio transport of the public ACP
 *           |  spec. The types and method names come from the pinned
 *           |  @agentclientprotocol/sdk; contract.test.ts checks them
 *           |  offline against recorded traffic.
 * ------------------------------------------------------------------
 */

import type { Readable, Writable } from 'node:stream';

export const MAX_LINE_BYTES = 16 * 1024 * 1024;

export class PeerClosed extends Error {
  constructor(message = 'The engine closed the connection') {
    super(message);
    this.name = 'PeerClosed';
  }
}

/** The engine answered a request with an error. */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

/** EH1d: the request's own id is passed too, so a peer that later says a request was settled elsewhere can be matched. */
export type RequestHandler = (method: string, params: unknown, id?: number | string) => Promise<unknown>;
export type NotificationHandler = (method: string, params: unknown) => void;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  method: string;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export class JsonRpcPeer {
  private nextId = 1;
  private readonly pending = new Map<number | string, Pending>();
  private buffer = '';
  private closed = false;
  /** Lines that were not JSON-RPC (an engine's own chatter). Counted for the log, never obeyed. */
  noise = 0;
  /** Every message in either direction, newest last (the contract test records and replays these). */
  readonly traffic: { dir: 'in' | 'out'; msg: unknown }[] = [];
  private readonly keepTraffic: boolean;
  /** EH1c: Codex's app-server speaks JSON-RPC 2.0 with the `"jsonrpc":"2.0"` field left off the wire. */
  private readonly omitVersion: boolean;

  constructor(
    input: Readable,
    private readonly output: Writable,
    private readonly handlers: { request: RequestHandler; notification: NotificationHandler },
    opts: { recordTraffic?: boolean; omitVersion?: boolean } = {},
  ) {
    this.keepTraffic = opts.recordTraffic === true;
    this.omitVersion = opts.omitVersion === true;
    input.setEncoding('utf8');
    input.on('data', (chunk: string) => this.onData(chunk));
    input.on('end', () => this.close(new PeerClosed()));
    input.on('close', () => this.close(new PeerClosed()));
    input.on('error', (e) => this.close(e));
    output.on('error', (e) => this.close(e));
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** Close the connection: everything waiting fails. */
  close(reason: Error = new PeerClosed()): void {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values()) p.reject(reason);
    this.pending.clear();
  }

  request<T = unknown>(method: string, params?: unknown, opts: { signal?: AbortSignal } = {}): Promise<T> {
    if (this.closed) return Promise.reject(new PeerClosed());
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, method });
      const onAbort = () => {
        if (this.pending.delete(id)) reject(new PeerClosed('The request was cancelled'));
      };
      if (opts.signal?.aborted) return onAbort();
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      this.send({ jsonrpc: '2.0', id, method, ...(params !== undefined && { params }) });
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.closed) return;
    this.send({ jsonrpc: '2.0', method, ...(params !== undefined && { params }) });
  }

  private send(raw: Record<string, unknown>): void {
    let msg = raw;
    if (this.omitVersion) {
      const { jsonrpc: _v, ...rest } = raw;
      msg = rest;
    }
    if (this.keepTraffic) this.traffic.push({ dir: 'out', msg });
    try {
      this.output.write(`${JSON.stringify(msg)}\n`);
    } catch (e) {
      this.close(e as Error);
    }
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    if (this.buffer.length > MAX_LINE_BYTES) {
      this.close(new PeerClosed('The engine sent a message that is too large'));
      this.buffer = '';
      return;
    }
    let nl = this.buffer.indexOf('\n');
    while (nl >= 0) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (line) this.onLine(line);
      nl = this.buffer.indexOf('\n');
    }
  }

  private onLine(line: string): void {
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      this.noise++;
      return;
    }
    if (!isObj(msg)) {
      this.noise++;
      return;
    }
    if (this.keepTraffic) this.traffic.push({ dir: 'in', msg });
    const hasMethod = typeof msg.method === 'string';
    const id = msg.id;
    if (hasMethod && (typeof id === 'number' || typeof id === 'string')) {
      void this.answer(id, msg.method as string, msg.params);
    } else if (hasMethod) {
      try {
        this.handlers.notification(msg.method as string, msg.params);
      } catch {
        // A notification handler that throws must not take the connection down.
      }
    } else if (typeof id === 'number' || typeof id === 'string') {
      const p = this.pending.get(id);
      if (!p) return;
      this.pending.delete(id);
      if (isObj(msg.error))
        p.reject(
          new RpcError(
            typeof msg.error.code === 'number' ? msg.error.code : -32603,
            typeof msg.error.message === 'string' ? msg.error.message : 'The engine reported an error',
            msg.error.data,
          ),
        );
      else p.resolve(msg.result);
    } else this.noise++;
  }

  private async answer(id: number | string, method: string, params: unknown): Promise<void> {
    try {
      const result = await this.handlers.request(method, params, id);
      this.send({ jsonrpc: '2.0', id, result: result ?? null });
    } catch (e) {
      const code = e instanceof RpcError ? e.code : -32603;
      this.send({
        jsonrpc: '2.0',
        id,
        error: { code, message: e instanceof Error ? e.message : String(e) },
      });
    }
  }
}
