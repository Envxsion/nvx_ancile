/**
 * LB46 item 1: Plan and Build. Through the real lab bridge (the mirror, the gate, the permission store) and the
 * real routes: Plan makes every edit and command ask whatever a grant says, never creates a grant, applies from
 * the next step when switched mid-run and says so, and on a Claude Code thread is Claude Code's own plan mode.
 */
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { Engine, EngineEvent } from '../../src/lab/engine-client';
import { LabMirror } from '../../src/lab/event-mirror';
import { labModeRoutes } from '../../src/lab/mode-routes';
import { errorHandler } from '../../src/obs/errors';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { ToolRegistry, type ToolSpec } from '../../src/tools/registry';
import { testOwnerAction } from '../support/ownerAction';

const place = { realDir: '/srv/ws/labs/thr_1', virtualDir: '/workspace/labs/thr_1' };

function bridge(initial: 'plan' | 'build' = 'build', tools?: ToolRegistry) {
  let push: (e: EngineEvent) => void = () => undefined;
  const replies: { id: string; reply: string; message?: string }[] = [];
  const engine: Engine = {
    createSession: async () => ({ id: 'ses_1', directory: place.realDir }),
    prompt: async () => undefined,
    abort: async () => undefined,
    reply: async (id, _d, reply, message) => {
      replies.push({ id, reply, ...(message && { message }) });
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
  const events = new MemoryRunEventLog();
  const perms = new MemoryPermissionStore();
  const gate = createGate({ policy: new BuiltinPolicy(), store: perms, workspaceRoot: '/workspace' });
  const mirror = new LabMirror({
    engine,
    events,
    gate,
    permissions: perms,
    userId: 'usr_1',
    ...(tools && { tools }),
  });
  const mode = { now: initial as 'plan' | 'build' };
  mirror.useMode(async () => mode.now);
  mirror.start();
  const send = async (type: string, properties: Record<string, unknown>) => {
    push({ type, properties });
    await new Promise((r) => setTimeout(r, 5));
  };
  const attach = () =>
    mirror.attach({
      runId: 'run_1',
      traceId: 't'.repeat(32),
      threadId: 'thr_1',
      workspaceId: 'wsp_1',
      messageId: 'msg_a',
      sessionId: 'ses_1',
      place,
    });
  const allowEdits = (effect: 'allow' | 'deny' = 'allow') =>
    perms.createGrant(
      {
        userId: 'usr_1',
        principal: 'agent:lab',
        actionPattern: 'fs.write',
        resourcePattern: 'fs:/workspace/labs/**',
        effect,
        scope: 'always',
        scopeRef: null,
        expiresAt: null,
        fromApprovalId: null,
      },
      testOwnerAction(),
    );
  return { mirror, perms, replies, send, attach, mode, allowEdits };
}

const ask = (id: string, permission: string, metadata: Record<string, unknown>, patterns: string[] = []) => ({
  id,
  sessionID: 'ses_1',
  permission,
  patterns,
  metadata,
});

describe('Plan and Build in the lab bridge', () => {
  it('Build keeps the notebook preset: a remembered edit grant lets the edit through', async () => {
    const t = bridge('build');
    await t.allowEdits();
    await t.attach();
    await t.send('permission.asked', ask('per_1', 'edit', { filepath: `${place.realDir}/a.md` }));
    await vi.waitFor(() => expect(t.replies).toEqual([{ id: 'per_1', reply: 'once' }]));
  });

  it('Plan asks before an edit even when a grant would allow it, and a grant is not made by asking', async () => {
    const t = bridge('plan');
    await t.allowEdits();
    const grantsBefore = (await t.perms.forPrincipal('agent:lab')).length;
    await t.attach();
    await t.send('permission.asked', ask('per_2', 'edit', { filepath: `${place.realDir}/a.md` }));
    const list = await vi.waitFor(async () => {
      const l = await t.perms.pendingApprovals();
      if (!l.length) throw new Error('no approval yet');
      return l;
    });
    expect(t.replies).toEqual([]);
    expect(list[0]).toMatchObject({ action: 'fs.write', resource: 'fs:/workspace/labs/thr_1/a.md' });
    // Nothing to remember from this question: there is no "always" to offer, and none is made.
    expect(list[0]?.suggestions).toEqual([]);
    expect((await t.perms.forPrincipal('agent:lab')).length).toBe(grantsBefore);
    if (!list[0]) throw new Error('no approval');
    await t.mirror.resolved(list[0], 'approved');
    expect(t.replies).toEqual([{ id: 'per_2', reply: 'once' }]);
    expect((await t.perms.forPrincipal('agent:lab')).length).toBe(grantsBefore);
  });

  it('AZ1: in the Auto tier Plan declines an edit instead of asking, says why, and logs it', async () => {
    const t = bridge('plan');
    t.mirror.useAutoTier(async () => true);
    await t.allowEdits();
    await t.attach();
    await t.send('permission.asked', ask('per_az', 'edit', { filepath: `${place.realDir}/a.md` }));
    await vi.waitFor(() => expect(t.replies.map((r) => r.reply)).toEqual(['reject']));
    expect(t.replies[0]?.message).toMatch(/nobody was asked/);
    expect(await t.perms.pendingApprovals()).toEqual([]);
    expect(t.perms.decisions[0]).toMatchObject({
      az: 'declined',
      policy_id: 'az.declined',
      action: 'fs.write',
    });
    // One line, and it says declined: the log never first says the edit was allowed (the grant would have let it through).
    expect(t.perms.decisions.map((d) => [d.outcome, d.az])).toEqual([['denied', 'declined']]);
  });

  it('AZ1: in any other tier Plan still asks, and a thread whose tier cannot be read asks too', async () => {
    for (const tier of [async () => false, async () => Promise.reject(new Error('down'))]) {
      const t = bridge('plan');
      t.mirror.useAutoTier(tier);
      await t.allowEdits();
      await t.attach();
      await t.send('permission.asked', ask('per_az2', 'edit', { filepath: `${place.realDir}/a.md` }));
      await vi.waitFor(async () => expect((await t.perms.pendingApprovals()).length).toBe(1));
      expect(t.replies).toEqual([]);
    }
  });

  it('Plan lets reads run without asking', async () => {
    const t = bridge('plan');
    await t.attach();
    await t.send('permission.asked', ask('per_3', 'read', { filepath: `${place.realDir}/a.md` }));
    await vi.waitFor(() => expect(t.replies).toEqual([{ id: 'per_3', reply: 'once' }]));
    expect(await t.perms.pendingApprovals()).toEqual([]);
  });

  it('Plan does not turn a refusal into a question: an always-deny grant still refuses', async () => {
    const t = bridge('plan');
    await t.allowEdits('deny');
    await t.attach();
    await t.send('permission.asked', ask('per_4', 'edit', { filepath: `${place.realDir}/a.md` }));
    await vi.waitFor(() => expect(t.replies.map((r) => r.reply)).toEqual(['reject']));
    expect(await t.perms.pendingApprovals()).toEqual([]);
  });

  it('switching to Plan mid-run applies from the next step: the one before it ran as Build', async () => {
    const t = bridge('build');
    await t.allowEdits();
    await t.attach();
    await t.send('permission.asked', ask('per_5', 'edit', { filepath: `${place.realDir}/one.md` }));
    await vi.waitFor(() => expect(t.replies).toEqual([{ id: 'per_5', reply: 'once' }]));
    t.mode.now = 'plan';
    await t.send('permission.asked', ask('per_6', 'edit', { filepath: `${place.realDir}/two.md` }));
    await vi.waitFor(async () => expect((await t.perms.pendingApprovals()).length).toBe(1));
    expect(t.replies).toEqual([{ id: 'per_5', reply: 'once' }]);
  });

  it('a mode that cannot be read is Plan, never Build', async () => {
    const t = bridge('build');
    t.mirror.useMode(async () => {
      throw new Error('settings are down');
    });
    await t.allowEdits();
    await t.attach();
    await t.send('permission.asked', ask('per_7', 'edit', { filepath: `${place.realDir}/a.md` }));
    await vi.waitFor(async () => expect((await t.perms.pendingApprovals()).length).toBe(1));
    expect(t.replies).toEqual([]);
  });
});

describe('Plan and the tools Core hosts for the lab', () => {
  const hosted = (name: string, over: Partial<ToolSpec>): ToolSpec => ({
    name,
    description: name,
    inputSchema: { type: 'object', properties: {} },
    action: 'code.rename',
    tier: 'gated',
    destructive: false,
    source: { kind: 'builtin' },
    offerToEngines: true,
    resource: () => 'code:project',
    execute: async () => 'ok',
    ...over,
  });
  const registry = () => {
    const r = new ToolRegistry();
    r.register(hosted('code_rename', {}));
    r.register(hosted('code_definition', { action: 'code.definition', tier: 'auto', readOnly: true }));
    return r;
  };
  const grant = (t: ReturnType<typeof bridge>, action: string) =>
    t.perms.createGrant(
      {
        userId: 'usr_1',
        principal: 'agent:lab',
        actionPattern: action,
        resourcePattern: 'code:**',
        effect: 'allow',
        scope: 'always',
        scopeRef: null,
        expiresAt: null,
        fromApprovalId: null,
      },
      testOwnerAction(),
    );

  it('a tool that changes the project (a rename) asks in Plan even under a grant; Build lets it through', async () => {
    const build = bridge('build', registry());
    await grant(build, 'code.rename');
    await build.attach();
    await build.send('permission.asked', ask('per_h1', 'ancile_code_rename', {}));
    await vi.waitFor(() => expect(build.replies).toEqual([{ id: 'per_h1', reply: 'once' }]));

    const plan = bridge('plan', registry());
    await grant(plan, 'code.rename');
    await plan.attach();
    await plan.send('permission.asked', ask('per_h2', 'ancile_code_rename', {}));
    await vi.waitFor(async () => expect((await plan.perms.pendingApprovals()).length).toBe(1));
    expect(plan.replies).toEqual([]);
  });

  it('a tool that only reads runs in Plan as it always did', async () => {
    const plan = bridge('plan', registry());
    await plan.attach();
    await plan.send('permission.asked', ask('per_h3', 'ancile_code_definition', {}));
    await vi.waitFor(() => expect(plan.replies).toEqual([{ id: 'per_h3', reply: 'once' }]));
    expect(await plan.perms.pendingApprovals()).toEqual([]);
  });
});

describe('PUT /threads/:id/lab-mode', () => {
  function app(opts: { claudeCode?: boolean; linked?: boolean } = {}) {
    const repo = new MemoryThreadRepo();
    const runs = new MemoryRunStore();
    const events = new MemoryRunEventLog();
    const plan = vi.fn(async (_threadId: string, _on: boolean) => 'plan' as string | null);
    const routes = labModeRoutes({
      repo,
      runs,
      events,
      claudePlan: { set: plan },
      coding: async () => opts.linked === true,
    });
    const root = new Hono().route('/', routes);
    root.onError(errorHandler);
    const call = (method: string, path: string, body?: unknown) =>
      root.request(path, {
        method,
        ...(body !== undefined && {
          body: JSON.stringify(body),
          headers: { 'content-type': 'application/json' },
        }),
      });
    const make = (id: string) =>
      repo.createThread({
        id,
        workspace_id: 'wsp_1',
        settings: opts.claudeCode ? { claude_code: { session_id: 's', cwd: '/x' } as never } : {},
      });
    return { repo, runs, events, plan, call, make };
  }

  it('is Build until it is switched, and the choice is kept on the thread', async () => {
    const t = app();
    await t.make('thr_1');
    expect(await (await t.call('GET', '/threads/thr_1/lab-mode')).json()).toMatchObject({
      mode: 'build',
      engine: 'lab',
      running: false,
      coding: false,
    });
    const res = await t.call('PUT', '/threads/thr_1/lab-mode', { mode: 'plan' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ mode: 'plan', applies: 'now', running: false });
    expect(((await t.repo.getThread('thr_1'))?.settings as { lab_mode?: string } | undefined)?.lab_mode).toBe(
      'plan',
    );
  });

  it('a thread linked to a repository, or one that has run in the lab, is a coding thread: the switch shows there only', async () => {
    const linked = app({ linked: true });
    await linked.make('thr_1');
    expect(await (await linked.call('GET', '/threads/thr_1/lab-mode')).json()).toMatchObject({
      coding: true,
    });
    const ran = app();
    await ran.repo.createThread({ id: 'thr_2', workspace_id: 'wsp_1', settings: { lab_session: 'ses_1' } });
    expect(await (await ran.call('GET', '/threads/thr_2/lab-mode')).json()).toMatchObject({ coding: true });
    const cc = app({ claudeCode: true });
    await cc.make('thr_3');
    expect(await (await cc.call('GET', '/threads/thr_3/lab-mode')).json()).toMatchObject({ coding: true });
  });

  it('while a run is working it says the change applies from the next step, in the run too', async () => {
    const t = app();
    await t.make('thr_1');
    await t.runs.create({
      id: 'run_1',
      kind: 'agent',
      traceId: 't'.repeat(32),
      threadId: 'thr_1',
      messageId: 'msg_a',
      checkpoint: {},
    });
    const body = (await (await t.call('PUT', '/threads/thr_1/lab-mode', { mode: 'plan' })).json()) as {
      applies: string;
      says: string;
      running: boolean;
    };
    expect(body).toMatchObject({ applies: 'next_step', running: true });
    expect(body.says).toMatch(/next step/i);
    const evs = await t.events.since('run_1', 0);
    expect(evs.find((e) => e.type === 'warning')).toMatchObject({ code: 'lab.mode_changed' });
  });

  it('on a Claude Code thread Plan is Claude Code’s own plan mode', async () => {
    const t = app({ claudeCode: true });
    await t.make('thr_cc');
    const body = (await (await t.call('PUT', '/threads/thr_cc/lab-mode', { mode: 'plan' })).json()) as {
      engine: string;
      says: string;
    };
    expect(t.plan).toHaveBeenCalledWith('thr_cc', true);
    expect(body.engine).toBe('claude_code');
    expect(body.says).toMatch(/Claude Code/);
    await t.call('PUT', '/threads/thr_cc/lab-mode', { mode: 'build' });
    expect(t.plan).toHaveBeenLastCalledWith('thr_cc', false);
  });

  it('refuses an unknown mode and an unknown thread', async () => {
    const t = app();
    await t.make('thr_1');
    expect((await t.call('PUT', '/threads/thr_1/lab-mode', { mode: 'yolo' })).status).toBeGreaterThanOrEqual(
      400,
    );
    expect((await t.call('PUT', '/threads/nope/lab-mode', { mode: 'plan' })).status).toBe(404);
  });
});
