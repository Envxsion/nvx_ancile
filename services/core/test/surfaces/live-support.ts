/**
 * ------------------------------------------------------------------
 *  Title    |  DI3e test support: a real turn with surface_emit, the real
 *           |  gate and the real undo store
 *  Ref      |  DI3e
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Build the harness once for the plan and changes tests:
 *           |  the surface tool with the live hooks, the undo store
 *           |  wired to the tools (so a file write through the real
 *           |  fs tool is checkpointed), the routes, and the helpers
 *           |  that approve a write through the real gate and read
 *           |  the tool results.
 * ------------------------------------------------------------------
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Message, Part, RunEvent } from '@nvx/contracts';
import { Hono } from 'hono';
import { errorHandler } from '../../src/obs/errors';
import { SurfaceService } from '../../src/surfaces/ask';
import { ChangesService } from '../../src/surfaces/live/changes';
import { LiveKinds } from '../../src/surfaces/live/hooks';
import { type PlanRecorder, PlanService } from '../../src/surfaces/live/plan';
import { MemoryProgressStore } from '../../src/surfaces/live/progress';
import { liveRoutes } from '../../src/surfaces/live/routes';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { surfaceTool } from '../../src/surfaces/tool';
import { wireUndo } from '../../src/undo/wire';
import { runStateOf } from '../../src/wiring/rp2a';
import { type Harness, harness } from '../support/harness';

export interface Recorded {
  plan: { runId: string; steps: string[]; source: string }[];
  next: { runId: string; text: string; source: string }[];
}

export interface Live {
  h: Harness;
  store: MemorySurfaceStore;
  progress: MemoryProgressStore;
  plan: PlanService;
  changes: ChangesService;
  svc: SurfaceService;
  undo: ReturnType<typeof wireUndo>;
  recorded: Recorded;
  app: Hono;
  /** The surface id a tool result carried. */
  data: string;
}

export const WS = 'ws_1';

/** The harness with surface_emit (with its live hooks), the real undo store and the live routes. */
export async function liveHarness(o: { withUndo?: boolean } = {}): Promise<Live> {
  const store = new MemorySurfaceStore();
  const progress = new MemoryProgressStore();
  const recorded: Recorded = { plan: [], next: [] };
  const recorder: PlanRecorder = {
    plan: async (runId, steps, source) => void recorded.plan.push({ runId, steps, source }),
    next: async (runId, text, source) => void recorded.next.push({ runId, text, source }),
  };
  // Everything below refers to `live` after the harness exists (the tool is made before it).
  const late = {} as { live: Live };
  const svc = new SurfaceService({
    store,
    workspaceId: WS,
    keepsLocal: async () => false,
    tier: async () => 'balanced',
    tainted: async () => false,
    openApproval: async (t) => (await late.live.h.perms.pendingApprovals()).some((a) => a.thread_id === t),
    resume: (id) => late.live.h.worker.resume(id),
  });
  let tick = Date.now();
  const runState = (id: string) => runStateOf(late.live.h.runs)(id);
  const changes = new ChangesService({
    worktrees: () => null,
    undo: () => {
      const u = late.live.undo?.service;
      return u
        ? { covers: (id) => u.covers(id), diffAgainstBase: (id, f) => u.diffAgainstBase(id, f) }
        : null;
    },
    runState,
    threadOf: async (id) => (await late.live.h.runs.get(id))?.threadId ?? null,
    now: () => (tick += 2000), // every read is fresh: the cache keeps a read for a second and a half
  });
  const plan = new PlanService({
    surfaces: store,
    progress,
    workspaceId: WS,
    runState,
    signatures: (id) => changes.signatures(id),
    recorder,
    cancel: (id) => late.live.h.worker.cancel(id),
  });
  const h = await harness({ extraTools: [surfaceTool(svc, new LiveKinds(plan, changes))] });
  const data = mkdtempSync(join(tmpdir(), 'di3e-undo-'));
  const undo = wireUndo({
    dataDir: data,
    tools: h.tools,
    workspace: { dir: h.dir },
    hostGuard: { guard: { diskLevel: () => 'ok' } },
    runStore: h.runs,
    threads: h.repo,
  });
  const app = new Hono();
  app.route('/', liveRoutes({ surfaces: store, workspaceId: WS, plan, changes }));
  if (o.withUndo !== false) app.route('/', undo.routes(h.runs) as never);
  app.onError(errorHandler as never);
  const live = { h, store, progress, plan, changes, svc, undo, recorded, app, data } as unknown as Live;
  late.live = live;
  return live;
}

export const of = <T extends RunEvent['type']>(evs: RunEvent[], type: T) =>
  evs.filter((e): e is Extract<RunEvent, { type: T }> => e.type === type);

export const resultsOf = async (h: Harness, messageId: string) =>
  ((await h.repo.getMessage(messageId)) as Message).parts.filter(
    (p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result',
  );

/** Approve each write the run asks about, through the real gate, until the run is over. */
export async function finish(h: Harness, runId: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const status = (await h.settle(runId)).status;
    if (status !== 'waiting_approval') return status;
    const ask = of(await h.eventsOf(runId), 'approval.required').at(-1);
    const ok = await h.call('POST', `/approvals/${ask?.approval_id}`, { decision: 'approve', scope: 'once' });
    if (ok.status !== 200) throw new Error(`approval refused: ${ok.status}`);
  }
  throw new Error('the run kept asking');
}

/** The fake model's /seq: the first line carries the directive, the rest are `name json`, one call after each result. */
export const seq = (...calls: [string, unknown][]) =>
  `/seq ${calls.map(([n, a]) => `${n} ${JSON.stringify(a)}`).join('\n')}`;

export const emit = (kind: string, spec: unknown): [string, unknown] => ['surface_emit', { kind, spec }];
export const move = (step: string, status: string, extra: object = {}): [string, unknown] =>
  emit('plan', { step, status, ...extra });
export const write = (path: string, content: string): [string, unknown] => ['fs_write', { path, content }];

/** A plain JSON read: the tests look into what Core answered. */
// biome-ignore lint/suspicious/noExplicitAny: a JSON answer
export type Json = Record<string, any>;

export async function liveOf(l: Live, id: string, tail = ''): Promise<Json> {
  const r = await l.app.request(`/surfaces/${id}/live${tail}`);
  return (await r.json()) as Json;
}
