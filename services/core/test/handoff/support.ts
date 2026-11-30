/**
 * Test support for the handoff pack: the real service and routes over the in-memory Core's threads and task
 * state, a memory store, a scripted clock, and a repository probe the test controls.
 */

import { AncileError } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../../src/app';
import type { RepoProbe } from '../../src/handoff/repo';
import { handoffRoutes } from '../../src/handoff/routes';
import { type HandoffDeps, HandoffService } from '../../src/handoff/service';
import { MemoryHandoffStore } from '../../src/handoff/store';
import { errorHandler } from '../../src/obs/errors';
import { threadSummariser } from '../../src/taskstate/handover';
import { type Harness, WORKSPACE_ID } from '../support/harness';

export const NO_REPO: RepoProbe = { now: async () => null, between: async () => null };

export interface PackKit {
  store: MemoryHandoffStore;
  service: HandoffService;
  app: Hono<AppEnv>;
  clock: { at: Date };
  call<T = unknown>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }>;
}

/** The pack over a harness built with `taskState: {}`. */
export function packKit(h: Harness, over: Partial<HandoffDeps> = {}): PackKit {
  if (!h.task) throw new Error('the harness needs taskState');
  const task = h.task;
  const store = new MemoryHandoffStore();
  const clock = { at: new Date('2026-11-22T03:10:00.000Z') };
  let n = 0;
  const deps: HandoffDeps = {
    workspaceId: WORKSPACE_ID,
    store,
    taskRow: (threadId) => task.service.currentRow(threadId),
    thread: async (id) => {
      const t = await h.repo.getThread(id);
      return t && t.workspace_id === WORKSPACE_ID
        ? { id: t.id, notebook_id: t.notebook_id ?? null, title: t.title }
        : null;
    },
    summarise: threadSummariser(h.repo),
    keepsLocal: async () => false,
    repo: NO_REPO,
    now: () => new Date(clock.at),
    newId: (prefix) => `${prefix}_${String(++n).padStart(4, '0')}`,
    threads: h.repo,
    ...over,
  };
  const service = new HandoffService(deps);
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.route('/', handoffRoutes({ service, workspaceId: WORKSPACE_ID }));
  const call = async <T>(method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  return { store, service, app, clock, call };
}

export const codeOf = (e: unknown): string | undefined => (e instanceof AncileError ? e.code : undefined);

type Ev = { kind: string; payload: unknown; trust?: string };

/** Append task-state events to the run's state, as the writers do. */
export async function writeState(h: Harness, runId: string, events: Ev[]): Promise<void> {
  const ctx = await h.task?.contextOf(runId);
  if (!ctx) throw new Error('no context');
  for (const e of events) await h.task?.log.append(ctx, e as never);
}

/** One answered turn on a thread; returns the ids. */
export async function turn(h: Harness, threadId: string, text: string, parent: string | null = null) {
  const sent = await h.send(threadId, text, { parent_id: parent });
  await h.settle(sent.run_id);
  return sent;
}
