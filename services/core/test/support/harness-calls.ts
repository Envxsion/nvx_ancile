/**
 * ------------------------------------------------------------------
 *  Title    |  Calling the in-memory Core: request, call, send, settle
 *  Ref      |  LF1 · moved out of harness.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The helpers a test uses to talk to the harness app as a
 *           |  paired browser or as another caller, and to wait for a
 *           |  run.
 *  How      |  callsOver is given the app, its local auth, the run
 *           |  store and the run event log, and returns the functions
 *           |  the harness hands back.
 *  Note     |  One Cockpit window by default; pass another client id to
 *           |  be a second window.
 * ------------------------------------------------------------------
 */

import { CLIENT_ID_HEADER, type RunEvent } from '@nvx/contracts';
import type { createApp } from '../../src/app';
import type { MemoryRunEventLog } from '../../src/runs/events';
import type { MemoryRunStore } from '../../src/runs/store';
import { BROWSER, type Credentials, headersFor as headersForAuth, type testLocalAuth } from './local';

export function callsOver(d: {
  app: ReturnType<typeof createApp>;
  localAuth: ReturnType<typeof testLocalAuth>;
  runs: MemoryRunStore;
  events: MemoryRunEventLog;
}) {
  const { app, localAuth, runs, events } = d;
  /** The headers a caller with these credentials sends. */
  const headersFor = (who: Credentials) => headersForAuth(localAuth, who);

  /** A request to /api/v1 as a paired browser on the Cockpit, unless `who` says otherwise. */
  const request = (path: string, init: RequestInit = {}, who: Credentials = BROWSER) =>
    app.request(`/api/v1${path}`, {
      ...init,
      headers: { ...headersFor(who), ...(init.headers as Record<string, string> | undefined) },
    });

  /** One Cockpit window by default (a paired browser); pass another client id to be a second window. */
  const callAs = async <T = unknown>(
    who: Credentials,
    method: string,
    path: string,
    body?: unknown,
    client = 'harness-window-1',
  ): Promise<{ status: number; body: T }> => {
    const res = await request(
      path,
      {
        method,
        headers: { 'content-type': 'application/json', [CLIENT_ID_HEADER]: client },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      },
      who,
    );
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  const call = <T = unknown>(method: string, path: string, body?: unknown, client = 'harness-window-1') =>
    callAs<T>(BROWSER, method, path, body, client);

  /** Wait until the run is no longer queued or running. */
  const settle = async (runId: string, timeoutMs = 3_000) => {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const r = await runs.get(runId);
      if (r && !['queued', 'running'].includes(r.status)) return r;
      if (Date.now() > end) throw new Error(`run ${runId} did not settle (status ${r?.status})`);
      await new Promise((res) => setTimeout(res, 10));
    }
  };

  const eventsOf = async (runId: string): Promise<RunEvent[]> => events.since(runId, 0);

  const text = (evs: RunEvent[]) => evs.flatMap((e) => (e.type === 'text.delta' ? [e.delta] : [])).join('');

  const newThread = async (body: Record<string, unknown> = {}) =>
    (await call<{ id: string }>('POST', '/threads', body)).body.id;

  const send = async (threadId: string, text: string, extra: Record<string, unknown> = {}) => {
    const r = await call<{ run_id: string; user_message_id: string; assistant_message_id: string }>(
      'POST',
      `/threads/${threadId}/messages`,
      {
        parent_id: null,
        parts: [{ type: 'text', text }],
        ...extra,
      },
    );
    if (r.status !== 202) throw new Error(`send failed: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };

  return { headersFor, request, callAs, call, settle, eventsOf, text, newThread, send };
}
