/**
 * LB46: the wiring main.ts calls is the real one. Over the real lab bridge, gate, thread store, tool registry and
 * routes: a switch made through PUT /threads/:id/lab-mode is read by the next ask the lab bridge answers, and the
 * routes for `!command` and for command files are mounted and answer.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessFor } from '../../src/http/localAuth';
import type { Engine, EngineEvent } from '../../src/lab/engine-client';
import { LabMirror } from '../../src/lab/event-mirror';
import { errorHandler } from '../../src/obs/errors';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemorySettings } from '../../src/settings';
import { OutputStore } from '../../src/terminal/agent/handles';
import { CommandRunner } from '../../src/terminal/agent/run';
import { terminalTools } from '../../src/terminal/agent/tools';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { ToolRegistry } from '../../src/tools/registry';
import { wireLb46 } from '../../src/wiring/lb46';
import { testOwnerAction } from '../support/ownerAction';

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'ancile-lb46-wire-'));
});
afterEach(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

describe('who may call the routes LB46 adds', () => {
  it('the writes are the paired window’s alone; the reads are open to the key', () => {
    for (const [method, path] of [
      ['PUT', '/threads/thr_1/lab-mode'],
      ['POST', '/lab/shell'],
      ['POST', '/lab/commands/trust'],
      ['PUT', '/lab/commands/files/nbk_1/ship'],
      ['DELETE', '/lab/commands/files/nbk_1/ship'],
    ] as const)
      expect(accessFor(method, path), `${method} ${path}`).toBe('session');
    for (const [method, path] of [
      ['GET', '/threads/thr_1/lab-mode'],
      ['GET', '/lab/files'],
      ['GET', '/lab/commands'],
      ['GET', '/lab/commands/expand'],
      ['GET', '/lab/commands/files/nbk_1/ship'],
    ] as const)
      expect(accessFor(method, path), `${method} ${path}`).toBe('any');
  });
});

describe('wireLb46', () => {
  it('puts the thread’s mode in front of the lab bridge and mounts the composer routes', async () => {
    const dir = join(base, 'ws');
    const real = join(dir, 'labs', 'thr_1');
    let push: (e: EngineEvent) => void = () => undefined;
    const replies: { id: string; reply: string }[] = [];
    const engine: Engine = {
      createSession: async () => ({ id: 'ses_1', directory: real }),
      prompt: async () => undefined,
      abort: async () => undefined,
      reply: async (id, _d, reply) => {
        replies.push({ id, reply });
      },
      pendingPermissions: async () => [],
      diff: async () => [],
      revert: async () => undefined,
      statuses: async () => ({}),
      messages: async () => [],
      follow: async (on) => {
        push = on;
      },
    };
    const perms = new MemoryPermissionStore();
    const gate = createGate({ policy: new BuiltinPolicy(), store: perms, workspaceRoot: '/workspace' });
    const mirror = new LabMirror({
      engine,
      events: new MemoryRunEventLog(),
      gate,
      permissions: perms,
      userId: 'usr_1',
    });
    mirror.start();
    // A standing yes for edits in the lab: in Build it lets them through.
    await perms.createGrant(
      {
        userId: 'usr_1',
        principal: 'agent:lab',
        actionPattern: 'fs.write',
        resourcePattern: 'fs:/workspace/labs/**',
        effect: 'allow',
        scope: 'always',
        scopeRef: null,
        expiresAt: null,
        fromApprovalId: null,
      },
      testOwnerAction(),
    );

    const threads = new MemoryThreadRepo();
    await threads.createThread({ id: 'thr_1', workspace_id: 'wsp_1', notebook_id: 'nbk_1' });
    const claudePlan = vi.fn(async (): Promise<'plan' | 'default' | null> => 'plan');
    const w = wireLb46({
      mirror,
      threads,
      runStore: new MemoryRunStore(),
      runEvents: new MemoryRunEventLog(),
      claudeLive: { setPlan: claudePlan },
      owner: { workspaceId: 'wsp_1', userId: 'usr_1' },
      repos: undefined,
    });
    const store = new OutputStore();
    const tools = new ToolRegistry();
    for (const t of terminalTools({
      manager: { readLines: async () => [], typeApproved: async () => ({}), list: () => [] } as never,
      store,
      runner: new CommandRunner({ store }),
      baseDir: () => dir,
    }))
      tools.register(t);
    w.composer({
      gate,
      tools,
      workspace: { dir, root: '/workspace' },
      repos: undefined,
      settings: new MemorySettings(),
      dataDir: join(base, 'data'),
    });
    const app = new Hono();
    for (const r of w.routes) app.route('/', r);
    app.onError(errorHandler);
    const call = (method: string, path: string, body?: unknown) =>
      app.request(path, {
        method,
        ...(body !== undefined && {
          body: JSON.stringify(body),
          headers: { 'content-type': 'application/json' },
        }),
      });

    await mirror.attach({
      runId: 'run_1',
      traceId: 't'.repeat(32),
      threadId: 'thr_1',
      workspaceId: 'wsp_1',
      messageId: 'msg_a',
      sessionId: 'ses_1',
      place: { realDir: real, virtualDir: '/workspace/labs/thr_1' },
    });
    const ask = async (id: string, file: string) => {
      push({
        type: 'permission.asked',
        properties: {
          id,
          sessionID: 'ses_1',
          permission: 'edit',
          patterns: [],
          metadata: { filepath: join(real, file) },
        },
      });
      await new Promise((r) => setTimeout(r, 25));
    };

    // Build: the standing yes lets the edit through.
    await ask('per_1', 'a.md');
    await vi.waitFor(() => expect(replies).toEqual([{ id: 'per_1', reply: 'once' }]));

    // The switch, through the route main.ts mounts: the next ask is read in Plan, so it waits for a person.
    expect((await call('PUT', '/threads/thr_1/lab-mode', { mode: 'plan' })).status).toBe(200);
    await ask('per_2', 'b.md');
    await vi.waitFor(async () => expect((await perms.pendingApprovals()).length).toBe(1));
    expect(replies).toEqual([{ id: 'per_1', reply: 'once' }]);

    // The composer routes are mounted: the command list answers, and `!` asks before it runs anything.
    expect((await call('GET', '/lab/commands?thread_id=thr_1')).status).toBe(200);
    const bang = await call('POST', '/lab/shell', { thread_id: 'thr_1', command: 'echo hi' });
    expect(await bang.json()).toMatchObject({ state: 'asks' });
  });
});
