/**
 * LB46 item 1, Claude Code: Plan on a Claude Code thread is Claude Code's own plan mode. Through the real live
 * session (a fake bridge), the real thread setting, and the real PUT /threads/:id/lab-mode route.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CcSessionInfo } from '../../src/claudecode/bridge-protocol';
import { ClaudeCodeLive, type LiveServiceView } from '../../src/claudecode/live';
import { MAPPER_VERSION } from '../../src/claudecode/map';
import { MemoryClaudeCodeStore } from '../../src/claudecode/store';
import { labModeRoutes } from '../../src/lab/mode-routes';
import { errorHandler } from '../../src/obs/errors';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import type { RunContext } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { FakeBridge, textAnswer } from './fake-live-bridge';

const WS = 'wsp_01TESTWORKSPACE000000000000';
const CWD = join(tmpdir(), 'ancile-cc-plan', 'app');
const S = 'sess-plan-0001';
const NOW = Date.UTC(2026, 10, 22, 9, 0, 0);

let threads: MemoryThreadRepo;
let runs: MemoryRunStore;
let events: MemoryRunEventLog;
let bridge: FakeBridge;
let live: ClaudeCodeLive;

const service: LiveServiceView = {
  cliPath: async () => ({ path: 'C:\\claude.exe', version: '2.1.286' }),
  cliEnv: async () => ({}),
  syncSession: async () => ({ thread_id: 'x', added: 0, notebook_id: null }),
  transcriptModified: async () => null,
  setLiveGuard: () => undefined,
};

async function seed(settings: Record<string, unknown> = {}) {
  const store = new MemoryClaudeCodeStore(threads);
  await threads.createThread({
    id: 'thr_1',
    workspace_id: WS,
    title: 'Fix the login bug',
    notebook_id: 'nbk_1',
    settings: {
      claude_code: { session_id: S, cwd: CWD, last_uuid: 'a1', synced_at: new Date(NOW).toISOString() },
      ...settings,
    } as never,
  });
  await threads.insertMessages([
    {
      id: 'msg_u1',
      thread_id: 'thr_1',
      parent_id: null,
      role: 'user',
      parts: [{ type: 'text', text: 'Fix the login bug' }],
      status: 'complete',
      trace_id: 't',
      provenance: { claude_code: { session_id: S, uuid: 'u1', uuids: ['u1'] } },
    },
  ]);
  await threads.patchThread('thr_1', { active_head_id: 'msg_u1', root_message_id: 'msg_u1' });
  await store.putSession(WS, {
    session_id: S,
    thread_id: 'thr_1',
    title: 'Fix the login bug',
    cwd: CWD,
    last_modified: 1,
    synced_at: new Date(NOW).toISOString(),
    mapper_version: MAPPER_VERSION,
  });
  const perms = new MemoryPermissionStore();
  live = new ClaudeCodeLive({
    workspaceId: WS,
    userId: 'usr_1',
    bridge,
    service,
    sessionInfo: async (id): Promise<CcSessionInfo> => ({
      sessionId: id,
      summary: 't',
      lastModified: 1,
      cwd: CWD,
    }),
    threads,
    store,
    runs,
    events,
    worker: { kick: () => undefined },
    permissions: perms,
    gateFor: (root) => createGate({ policy: new BuiltinPolicy(), store: perms, workspaceRoot: root }),
    mcp: { url: 'http://127.0.0.1:9/mcp/claude', secret: 's'.repeat(32) },
    notebook: async () => ({ title: 'app', grounded: false }),
    now: () => NOW,
    stopGraceMs: 200,
    folderExists: async () => true,
  });
}

async function turn(text: string, key: string) {
  const sent = await live.send('thr_1', { text, idempotency_key: key });
  const run = (await runs.get(sent.run_id)) as NonNullable<Awaited<ReturnType<typeof runs.get>>>;
  const ctx: RunContext = {
    run,
    events,
    signal: new AbortController().signal,
    checkpoint: async () => undefined,
    once: async (seq, kind, input, effect) => {
      const out = await effect();
      await runs.putStep({
        runId: run.id,
        seq,
        kind,
        idempotencyKey: `${run.id}:${seq}`,
        status: 'succeeded',
        input,
        output: out,
      });
      return out;
    },
  };
  return live.handler().execute(ctx);
}

const route = () => {
  const app = new Hono();
  app.route(
    '/',
    labModeRoutes({
      repo: threads,
      runs,
      events,
      claudePlan: { set: (id, on) => live.setPlan(id, on) },
    }),
  );
  app.onError(errorHandler);
  return (mode: string) =>
    app.request('/threads/thr_1/lab-mode', {
      method: 'PUT',
      body: JSON.stringify({ mode }),
      headers: { 'content-type': 'application/json' },
    });
};

beforeEach(() => {
  threads = new MemoryThreadRepo();
  runs = new MemoryRunStore();
  events = new MemoryRunEventLog();
  bridge = new FakeBridge();
});
afterEach(() => live.stop());

describe('Plan on a Claude Code thread', () => {
  it('opens the session in Claude Code’s plan mode when the thread is in Plan', async () => {
    await seed({ lab_mode: 'plan' });
    bridge.script = textAnswer(S, 'a2', 'Here is a plan');
    expect(await turn('Plan the fix', 'key-plan-0001')).toEqual({ kind: 'done' });
    expect(bridge.opened[0]).toMatchObject({ permission_mode: 'plan' });
  });

  it('opens in its default mode when the thread is in Build', async () => {
    await seed();
    bridge.script = textAnswer(S, 'a2', 'Done');
    await turn('Fix it', 'key-plan-0002');
    expect(bridge.opened[0]).toMatchObject({ permission_mode: 'default' });
  });

  it('switching on an open session is one set_permission_mode call, and back again; the thread keeps the choice', async () => {
    await seed();
    bridge.script = textAnswer(S, 'a2', 'Done');
    await turn('Fix it', 'key-plan-0003');
    const put = route();
    const res = await put('plan');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ mode: 'plan', engine: 'claude_code' });
    expect(bridge.controls.at(-1)).toMatchObject({ op: 'set_permission_mode', args: { mode: 'plan' } });
    expect((await live.state('thr_1')).permission_mode).toBe('plan');
    const before = bridge.controls.length;
    await put('plan');
    expect(bridge.controls.length).toBe(before); // already in it: not called again
    await put('build');
    expect(bridge.controls.at(-1)).toMatchObject({ op: 'set_permission_mode', args: { mode: 'default' } });
    expect((await live.state('thr_1')).permission_mode).toBe('default');
  });

  it('with no session open nothing is called, and the next session opens in Plan', async () => {
    await seed();
    const res = await route()('plan');
    expect(res.status).toBe(200);
    expect(bridge.controls).toEqual([]);
    bridge.script = textAnswer(S, 'a2', 'Plan');
    await turn('Plan the fix', 'key-plan-0004');
    expect(bridge.opened[0]).toMatchObject({ permission_mode: 'plan' });
  });
});
