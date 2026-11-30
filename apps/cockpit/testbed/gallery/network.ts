/**
 * ------------------------------------------------------------------
 *  Title    |  The fake Core and the network guard
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  A story never reaches a network. Calls to Core
 *           |  (/api/v1, /internal) are answered from what the story
 *           |  declared with ctx.api(); anything else is refused and
 *           |  written down, and the runner fails the cell.
 *  How      |  fetch, EventSource, WebSocket and sendBeacon are
 *           |  replaced before the app code runs. Own files (scripts,
 *           |  fonts, the frame host) pass through. A call nobody
 *           |  declared gets a 404 in Core's own error shape, so the
 *           |  component shows its real failure state, and the miss is
 *           |  listed in diagnostics().unmocked.
 *  Note     |  DEFAULT_REPLIES are the calls every screen makes in the
 *           |  background (the preference copy, telemetry). Anything a
 *           |  story needs beyond them it declares.
 * ------------------------------------------------------------------
 */

import { API_BASE } from '../../src/lib/api';

type Reply = unknown | ((body: unknown) => unknown);
interface Mock {
  method: string;
  segments: string[];
  reply: Reply;
  status: number;
}

const mocks: Mock[] = [];
const unmocked: string[] = [];
const blocked: string[] = [];
const calls: string[] = [];

/** What the shell asks for in the background, answered with nothing in particular. */
const DEFAULT_REPLIES: [string, string, unknown][] = [
  ['GET', '/ui-state/prefs', { value: null }],
  ['PUT', '/ui-state/*', {}],
  ['POST', '/telemetry/*', {}],
  ['POST', '/telemetry', {}],
];

const split = (path: string) => path.split('?')[0]?.split('/').filter(Boolean) ?? [];

export function declare(method: string, path: string, reply: Reply, status = 200): void {
  mocks.unshift({ method: method.toUpperCase(), segments: split(path), reply, status });
}

export function resetNetwork(): void {
  mocks.length = 0;
  unmocked.length = 0;
  blocked.length = 0;
  calls.length = 0;
  for (const [m, p, r] of DEFAULT_REPLIES) declare(m, p, r);
}

export const diagnostics = () => ({ unmocked: [...unmocked], blocked: [...blocked], calls: [...calls] });

function find(method: string, path: string): Mock | undefined {
  const segs = split(path);
  return mocks.find(
    (m) =>
      m.method === method &&
      m.segments.length === segs.length &&
      m.segments.every((s, i) => s === '*' || s === segs[i]),
  );
}

const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-trace-id': '0'.repeat(32) },
  });

async function answer(method: string, apiPath: string, init?: RequestInit): Promise<Response> {
  const key = `${method} ${apiPath}`;
  calls.push(key);
  const mock = find(method, apiPath);
  if (!mock) {
    unmocked.push(key);
    return json(404, {
      error: {
        code: 'gallery.unmocked',
        title: `The gallery has no answer for ${key}`,
        hint: 'Declare it in the story with ctx.api().',
        retryable: false,
        trace_id: '0'.repeat(32),
        attempts: [],
        context: { service: 'gallery' },
      },
    });
  }
  let body: unknown;
  try {
    body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  } catch {
    body = undefined;
  }
  // A reply may be a promise (one that never settles is how a story shows "still loading").
  const out = await (typeof mock.reply === 'function'
    ? (mock.reply as (b: unknown) => unknown)(body)
    : mock.reply);
  if (out instanceof Response) return out;
  return json(mock.status, out);
}

let installed = false;

/** Replace the browser's network surface. Idempotent. */
export function installNetworkGuard(): void {
  if (installed) return;
  installed = true;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, location.href);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (url.origin !== location.origin) {
      blocked.push(`${method} ${url.href}`);
      throw new TypeError(`The gallery blocks requests to other origins (${url.href}).`);
    }
    if (url.pathname.startsWith(`${API_BASE}/`))
      return answer(method, url.pathname.slice(API_BASE.length) + url.search, init);
    if (url.pathname.startsWith('/internal/')) return answer(method, url.pathname, init);
    return realFetch(input, init);
  };

  const refuse = (what: string, target: string) => {
    blocked.push(`${what} ${target}`);
  };
  class GalleryEventSource extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 2;
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSED = 2;
    readyState = 0;
    onopen: ((e: Event) => void) | null = null;
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;
    readonly withCredentials = false;
    constructor(readonly url: string | URL) {
      super();
      refuse('EventSource', String(url));
    }
    close() {
      this.readyState = 2;
    }
  }
  window.EventSource = GalleryEventSource as unknown as typeof EventSource;
  window.WebSocket = class {
    constructor(url: string | URL) {
      refuse('WebSocket', String(url));
      throw new TypeError('The gallery does not open sockets.');
    }
  } as unknown as typeof WebSocket;
  navigator.sendBeacon = (url: string | URL) => {
    refuse('sendBeacon', String(url));
    return false;
  };
}
