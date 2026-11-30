/**
 * ------------------------------------------------------------------
 *  Title    |  JSON-RPC over stdio, as language servers speak it
 *  Ref      |  CD1a · adapted from vendor/opencode lsp/client.ts (MIT,
 *           |  see NOTICE.md); the framing is the LSP base protocol
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Send requests and notifications to a child process and
 *           |  match its answers, with a timeout on every request
 *           |  (packages/resilience), so a server that stops talking
 *           |  never holds a caller.
 *  How      |  Messages are `Content-Length: n` headers and a UTF-8
 *           |  JSON body. A request that times out tells the server
 *           |  to cancel it ($/cancelRequest). When the stream ends,
 *           |  every request still waiting is rejected with
 *           |  RpcClosed, and `closed` resolves once.
 *  Note     |  No dependency on vscode-jsonrpc: the framing is
 *           |  small, and Core carries nothing it does not need.
 * ------------------------------------------------------------------
 */

import type { Readable, Writable } from 'node:stream';
import { DeadlineExceededError, withTimeout } from '@nvx/resilience';

/** The server answered with an error object. */
export class RpcError extends Error {
  constructor(
    readonly rpcCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

/** The stream ended (the process exited or its pipe broke) before the answer came. */
export class RpcClosed extends Error {
  constructor(message = 'The connection closed') {
    super(message);
    this.name = 'RpcClosed';
  }
}

/** The request got no answer in time. */
export class RpcTimeout extends Error {
  constructor(
    readonly method: string,
    readonly ms: number,
  ) {
    super(`${method} got no answer in ${ms} ms`);
    this.name = 'RpcTimeout';
  }
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
type RequestHandler = (params: unknown) => unknown | Promise<unknown>;

const MAX_BODY_BYTES = 64 * 1024 * 1024;

export class RpcConnection {
  private buf: Buffer = Buffer.alloc(0);
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly notifications = new Map<string, (params: unknown) => void>();
  private readonly requests = new Map<string, RequestHandler>();
  private ended = false;
  private resolveClosed: () => void = () => undefined;
  /** Resolves once, when the stream ends. */
  readonly closed: Promise<void> = new Promise((r) => {
    this.resolveClosed = r;
  });

  constructor(
    input: Readable,
    private readonly output: Writable,
  ) {
    input.on('data', (c: Buffer) => this.feed(c));
    input.on('end', () => this.end('The server closed its output'));
    input.on('close', () => this.end('The server closed its output'));
    input.on('error', (e) => this.end(e.message));
    output.on('error', (e) => this.end(e.message));
  }

  get isClosed(): boolean {
    return this.ended;
  }

  onNotification(method: string, fn: (params: unknown) => void): void {
    this.notifications.set(method, fn);
  }

  onRequest(method: string, fn: RequestHandler): void {
    this.requests.set(method, fn);
  }

  notify(method: string, params?: unknown): void {
    this.write({ jsonrpc: '2.0', method, ...(params !== undefined && { params }) });
  }

  /** Send a request. Rejects with RpcTimeout, RpcError or RpcClosed. */
  async request<T = unknown>(method: string, params: unknown, timeoutMs: number): Promise<T> {
    if (this.ended) throw new RpcClosed();
    const id = this.nextId++;
    try {
      return await withTimeout(
        () =>
          new Promise<T>((resolve, reject) => {
            this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
            try {
              this.write({ jsonrpc: '2.0', id, method, params });
            } catch (e) {
              this.pending.delete(id);
              reject(e as Error);
            }
          }),
        { ms: timeoutMs },
      );
    } catch (e) {
      this.pending.delete(id);
      if (e instanceof DeadlineExceededError) {
        if (!this.ended) this.notify('$/cancelRequest', { id });
        throw new RpcTimeout(method, timeoutMs);
      }
      throw e;
    }
  }

  /** Stop listening. Requests still waiting are rejected. */
  close(): void {
    this.end('The connection was closed here');
  }

  private write(msg: object): void {
    if (this.ended || !this.output.writable) throw new RpcClosed();
    const body = JSON.stringify(msg);
    this.output.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  }

  private end(why: string): void {
    if (this.ended) return;
    this.ended = true;
    for (const p of this.pending.values()) p.reject(new RpcClosed(why));
    this.pending.clear();
    this.resolveClosed();
  }

  private feed(chunk: Buffer): void {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      const head = this.buf.indexOf('\r\n\r\n');
      if (head < 0) return;
      const m = /content-length:\s*(\d+)/i.exec(this.buf.subarray(0, head).toString('ascii'));
      const len = Number(m?.[1] ?? Number.NaN);
      if (!Number.isFinite(len) || len > MAX_BODY_BYTES) {
        // Not a language server's framing: stop reading rather than guess.
        this.buf = Buffer.alloc(0);
        this.end('The server sent something that is not a language server message');
        return;
      }
      if (this.buf.length < head + 4 + len) return;
      const body = this.buf.subarray(head + 4, head + 4 + len).toString('utf8');
      this.buf = this.buf.subarray(head + 4 + len);
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(body) as Record<string, unknown>;
      } catch {
        continue;
      }
      this.dispatch(msg);
    }
  }

  private dispatch(msg: Record<string, unknown>): void {
    const id = msg.id;
    const method = msg.method;
    if (typeof method === 'string') {
      if (id === undefined || id === null) {
        this.notifications.get(method)?.(msg.params);
        return;
      }
      // A request from the server: answer it, with null when there is no handler (the spec asks for an answer).
      const handler = this.requests.get(method);
      void Promise.resolve()
        .then(() => (handler ? handler(msg.params) : null))
        .then(
          (result) => this.safeWrite({ jsonrpc: '2.0', id, result: result ?? null }),
          (e: Error) => this.safeWrite({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } }),
        );
      return;
    }
    if (typeof id !== 'number') return;
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    const err = msg.error as { code?: number; message?: string } | undefined;
    if (err) p.reject(new RpcError(err.code ?? -32603, err.message ?? 'The server reported an error'));
    else p.resolve(msg.result);
  }

  private safeWrite(msg: object): void {
    try {
      this.write(msg);
    } catch {
      // The stream is gone; end() has already rejected what was waiting.
    }
  }
}
