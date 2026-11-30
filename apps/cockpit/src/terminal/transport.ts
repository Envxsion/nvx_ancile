/**
 * ------------------------------------------------------------------
 *  Title    |  The terminal's line to Core
 *  Ref      |  docs/terminal.md · packages/contracts/src/terminal.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One stream per terminal (SSE), resumable from a sequence
 *           |  number, and the two calls a tile makes: keys and size.
 *  How      |  `TerminalTransport` is the interface the tile uses, so a
 *           |  story or a test gives it a scripted one. `httpTransport`
 *           |  is Core's own: an EventSource that is opened again from
 *           |  the last seq it saw when it drops (a short wait, longer
 *           |  each time), and `api.post` for input and resize.
 *           |  `InputBatcher` joins what is typed in the same 16 ms
 *           |  into one request and keeps them in order.
 *  Note     |  What the stream carries is a terminal's own output. It
 *           |  goes to the screen and nowhere else: not to storage, not
 *           |  to a log, not to a toast.
 * ------------------------------------------------------------------
 */

import { TERMINAL_INPUT_BATCH_MS, TERMINAL_INPUT_MAX_BYTES, TerminalEvent } from '@nvx/contracts';
import { API_BASE, api } from '../lib/api';

export type StreamState = 'live' | 'reconnecting';

export interface StreamHandlers {
  onEvent(e: TerminalEvent): void;
  onState?(s: StreamState): void;
}

export interface TerminalTransport {
  /** Open the stream for a terminal from after `after`; returns the way to close it. */
  open(id: string, after: number, h: StreamHandlers): () => void;
  input(id: string, data: string): Promise<void>;
  resize(id: string, cols: number, rows: number): Promise<void>;
}

const WAIT_MIN_MS = 500;
const WAIT_MAX_MS = 8000;

export const httpTransport: TerminalTransport = {
  open(id, after, h) {
    let last = after;
    let es: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wait = WAIT_MIN_MS;
    let closed = false;
    const connect = () => {
      if (closed) return;
      es = new EventSource(`${API_BASE}/terminals/${encodeURIComponent(id)}/stream?after=${last}`);
      es.onopen = () => {
        wait = WAIT_MIN_MS;
        h.onState?.('live');
      };
      es.onmessage = (m: MessageEvent<string>) => {
        let parsed: ReturnType<typeof TerminalEvent.safeParse>;
        try {
          parsed = TerminalEvent.safeParse(JSON.parse(m.data));
        } catch {
          return;
        }
        if (!parsed.success) return;
        if (parsed.data.type !== 'reset' && parsed.data.seq > last) last = parsed.data.seq;
        h.onEvent(parsed.data);
      };
      es.onerror = () => {
        // The browser would retry by itself, but from the seq it last saw by id; this keeps the wait growing.
        es?.close();
        es = null;
        h.onState?.('reconnecting');
        timer = setTimeout(connect, wait);
        wait = Math.min(WAIT_MAX_MS, wait * 2);
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      es?.close();
    };
  },
  input: (id, data) => api.post<void>(`/terminals/${encodeURIComponent(id)}/input`, { data }),
  resize: (id, cols, rows) => api.post<void>(`/terminals/${encodeURIComponent(id)}/resize`, { cols, rows }),
};

/** Base64 to bytes, for `output.data`. */
export function decodeBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * What is typed within `ms` is sent as one request, and requests go one after another so the shell sees the
 * keys in the order they were pressed. A batch never goes over what Core accepts at once.
 */
export class InputBatcher {
  private buf = '';
  private timer: ReturnType<typeof setTimeout> | undefined;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly send: (data: string) => Promise<void>,
    private readonly ms: number = TERMINAL_INPUT_BATCH_MS,
    private readonly onError?: (e: unknown) => void,
  ) {}

  push(data: string): void {
    if (!data) return;
    this.buf += data;
    if (this.timer === undefined) this.timer = setTimeout(() => this.flush(), this.ms);
  }

  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    let rest = this.buf;
    this.buf = '';
    while (rest.length > 0) {
      // Characters, not bytes: stay well under the byte limit even when every one takes four.
      const part = rest.slice(0, Math.floor(TERMINAL_INPUT_MAX_BYTES / 4));
      rest = rest.slice(part.length);
      this.chain = this.chain.then(() => this.send(part)).catch((e) => this.onError?.(e));
    }
  }

  /** Send what is waiting, now (the tile is closing). */
  dispose(): void {
    this.flush();
  }

  /** Resolves when everything pushed so far has been sent. */
  idle(): Promise<void> {
    return this.chain;
  }
}
