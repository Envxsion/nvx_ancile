/**
 * PT3b, the other two places a remembered path rule is read: an approved Auto
 * mode plan (an allowance, so it reaches no further than the disk would) and
 * the approvals route (a saved deny settles the requests already waiting on
 * it, whatever capitals they were typed in). Platforms are faked.
 */
import type { AutoPlan } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import type { CaseMode, CaseProbe } from '../../src/files/pathrules';
import { errorHandler } from '../../src/obs/errors';
import { planStepFor } from '../../src/permissions/auto';
import { BuiltinPolicy, LayeredPolicy } from '../../src/permissions/cedar';
import { createGate, type GateRequest } from '../../src/permissions/gate';
import { permissionRoutes } from '../../src/permissions/routes';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { MemoryRunEventLog } from '../../src/runs/events';
import { ownerMiddleware } from '../support/ownerAction';

const probe =
  (mode: CaseMode): CaseProbe =>
  async () =>
    mode;

describe('an approved plan fits a path the way the disk compares names, and no further', () => {
  const plan = (resource: string, status: AutoPlan['status'] = 'approved'): AutoPlan => ({
    id: 'apl_1',
    thread_id: 'thr_1',
    run_id: null,
    summary: 'tidy the docs',
    steps: [{ action: 'fs.write', resource, note: 'tidy the docs' }],
    status,
    created_at: '2026-10-22T00:00:00Z',
    decided_at: '2026-10-22T00:00:00Z',
  });
  const call = (resource: string) => ({ action: 'fs.write', resource });

  it('fits another spelling on Windows and on macOS that ignores case', async () => {
    expect(
      await planStepFor(plan('fs:/C:/Docs/**'), call('fs:/c:/docs/a.md'), { platform: 'win32' }),
    ).toBeDefined();
    expect(
      await planStepFor(plan('fs:/Users/me/Docs/**'), call('fs:/users/me/docs/a.md'), {
        platform: 'darwin',
        caseProbe: probe('insensitive'),
      }),
    ).toBeDefined();
  });

  it('does not fit on Linux, on a case-sensitive macOS volume, or when the volume cannot be checked', async () => {
    const step = plan('fs:/Users/me/Docs/**');
    const other = call('fs:/users/me/docs/a.md');
    expect(await planStepFor(step, other, { platform: 'linux' })).toBeUndefined();
    expect(
      await planStepFor(step, other, { platform: 'darwin', caseProbe: probe('sensitive') }),
    ).toBeUndefined();
    expect(
      await planStepFor(step, other, { platform: 'darwin', caseProbe: probe('unknown') }),
    ).toBeUndefined();
  });

  it('still fits its own spelling, and still needs the plan to be approved', async () => {
    expect(
      await planStepFor(plan('fs:/home/me/docs/**'), call('fs:/home/me/docs/a.md'), { platform: 'linux' }),
    ).toBeDefined();
    expect(
      await planStepFor(plan('fs:/home/me/docs/**', 'proposed'), call('fs:/home/me/docs/a.md')),
    ).toBeUndefined();
  });
});

describe('a remembered deny settles waiting requests in other capitals', () => {
  const WS = 'wsp_1';
  const gateReq = (resource: string): GateRequest => ({
    userId: 'u',
    principal: 'agent:default',
    action: 'fs.read',
    resource,
    toolTier: 'gated',
    destructive: false,
    scope: { threadId: 'thr_1', notebookId: 'nbk_1', workspaceId: WS },
    runId: 'run_1',
    traceId: 't',
  });

  function harness(platform: NodeJS.Platform) {
    const store = new MemoryPermissionStore();
    const gate = createGate({
      policy: new LayeredPolicy([new BuiltinPolicy()]),
      store,
      workspaceRoot: '/workspace',
      platform,
    });
    const app = new Hono<AppEnv>();
    app.use('*', ownerMiddleware);
    app.onError(errorHandler);
    app.route(
      '/',
      permissionRoutes({
        store,
        events: new MemoryRunEventLog(),
        worker: { resume: async () => true },
        userId: 'u',
        disk: { platform },
        scopeRefs: async (a) => ({ threadId: a.thread_id, notebookId: 'nbk_1', workspaceId: WS }),
        decideAgain: (a) => gate.check(gateReq(a.resource)),
      }),
    );
    let n = 0;
    const ask = async (resource: string) => {
      const d = await gate.check(gateReq(resource));
      if (d.outcome !== 'ask') throw new Error(`expected an ask, got ${d.outcome}`);
      n += 1;
      return store.createApproval({
        runId: 'run_1',
        stepSeq: n,
        threadId: 'thr_1',
        callId: `c${n}`,
        principal: 'agent:default',
        tool: 'fs_read',
        action: 'fs.read',
        resource: d.resource,
        args: {},
        argsPreview: {},
        tier: d.tier,
        suggestions: d.suggestions,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
    };
    const answer = (id: string, body: unknown) =>
      app.request(`/approvals/${id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    return { store, ask, answer };
  }

  it('on Windows the request for secrets is denied by a deny saved for Secrets', async () => {
    const { store, ask, answer } = harness('win32');
    const first = await ask('fs:/workspace/Secrets/a.txt');
    const variant = await ask('fs:/workspace/secrets/b.txt');
    const elsewhere = await ask('fs:/workspace/Other/c.txt');
    const res = await answer(first.id, {
      decision: 'deny',
      scope: 'thread',
      pattern: 'fs:/workspace/Secrets/**',
    });
    expect(res.status).toBe(200);
    expect((await store.getApproval(variant.id))?.status).toBe('denied');
    expect((await store.getApproval(elsewhere.id))?.status).toBe('pending');
  });

  it('on Linux the same request is another folder and keeps waiting', async () => {
    const { store, ask, answer } = harness('linux');
    const first = await ask('fs:/workspace/Secrets/a.txt');
    const variant = await ask('fs:/workspace/secrets/b.txt');
    const res = await answer(first.id, {
      decision: 'deny',
      scope: 'thread',
      pattern: 'fs:/workspace/Secrets/**',
    });
    expect(res.status).toBe(200);
    expect((await store.getApproval(variant.id))?.status).toBe('pending');
  });
});
