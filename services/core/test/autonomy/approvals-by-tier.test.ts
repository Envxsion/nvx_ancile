/**
 * ------------------------------------------------------------------
 *  Title    |  R1: approvals by tier, and "Allow similar"
 *  Ref      |  spec R1 (Tests: approvals by tier)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Manual: an approval covers that one call. Balanced:
 *           |  "Allow similar in this thread". Auto: one approval also
 *           |  allows similar calls in the tier's scope, as a grant you
 *           |  can see and revoke, exactly as the card showed it. Each
 *           |  class that never generalises is refused in every tier.
 *           |  Every answer keeps the full approved arguments.
 *  How      |  The real routes and gate over a memory store; the tier
 *           |  comes from the Autonomy resolver.
 * ------------------------------------------------------------------
 */

import type { Approval, AutonomyTier } from '@nvx/contracts';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate, type Gate, type GateRequest } from '../../src/permissions/gate';
import { permissionRoutes } from '../../src/permissions/routes';
import { type SimilarCall, shellShape, similarFor } from '../../src/permissions/similar';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { suggestPatterns } from '../../src/permissions/suggest';
import { Autonomy, MemoryTierRows } from '../../src/permissions/tiers';
import { MemoryRunEventLog } from '../../src/runs/events';
import { ownerMiddleware, testOwnerAction } from '../support/ownerAction';

const WS = 'wsp_1';
const TIERS: AutonomyTier[] = ['manual', 'balanced', 'auto'];

const tierOf = (tier: AutonomyTier, scope: 'global' | 'thread' | 'notebook' = 'global') => ({
  tier,
  scope,
  target_id: scope === 'global' ? null : 'x',
  reason: `${tier}, ${scope}`,
});

const call = (over: Partial<SimilarCall> = {}): SimilarCall => {
  const resource = over.resource ?? 'shell:pnpm test --filter core';
  return {
    tool: 'Bash',
    action: 'shell.exec',
    args: { command: resource.slice(6) },
    tier: 'gated',
    suggestions: suggestPatterns(resource, { workspaceRoot: '/workspace' }),
    ...over,
    resource,
  };
};
const refs = { threadId: 'thr_1', notebookId: 'nbk_1' };

describe('what "similar" covers', () => {
  it('Manual offers nothing: an approval covers that one call', () => {
    expect(similarFor(call(), { tier: tierOf('manual'), tainted: false, refs })).toEqual({ kind: 'none' });
  });

  it('Balanced offers the same program and subcommand, in this thread', () => {
    const r = similarFor(call(), { tier: tierOf('balanced'), tainted: false, refs });
    expect(r).toMatchObject({
      kind: 'offer',
      offer: {
        action_pattern: 'shell.exec',
        resource_pattern: 'shell:pnpm test*',
        scope: 'thread',
        tier: 'balanced',
      },
    });
  });

  it('Auto offers it in the scope its tier was set for', () => {
    const at = (scope: 'global' | 'thread' | 'notebook') =>
      similarFor(call(), { tier: tierOf('auto', scope), tainted: false, refs });
    expect(at('thread')).toMatchObject({ offer: { scope: 'thread' } });
    expect(at('notebook')).toMatchObject({ offer: { scope: 'notebook' } });
    // Set for everywhere, it still stops at the notebook it was approved in.
    expect(at('global')).toMatchObject({ offer: { scope: 'notebook' } });
    const bare = (r: { threadId: string | null; notebookId: string | null }) =>
      similarFor(call(), { tier: tierOf('auto', 'global'), tainted: false, refs: r });
    expect(bare({ ...refs, notebookId: null })).toMatchObject({ offer: { scope: 'thread' } });
    expect(bare({ ...refs, notebookId: null, threadId: null })).toMatchObject({ kind: 'never' });
  });

  it('files: the same folder; pages: the same host; MCP: the same tool', () => {
    const t = { tier: tierOf('auto', 'thread'), tainted: false, refs };
    expect(
      similarFor(
        call({ tool: 'fs_write', action: 'fs.write', resource: 'fs:/workspace/notes/2026/a.md', args: {} }),
        t,
      ),
    ).toMatchObject({
      offer: {
        resource_pattern: 'fs:/workspace/notes/2026/*',
        covers: 'Writing files directly in /workspace/notes/2026',
      },
    });
    expect(
      similarFor(
        call({
          tool: 'WebFetch',
          action: 'web.fetch',
          resource: 'http:https://docs.example.com/a/b',
          args: {},
        }),
        t,
      ),
    ).toMatchObject({ offer: { resource_pattern: 'http:https://docs.example.com/**' } });
    expect(
      similarFor(
        call({
          tool: 'mcp__gh__list_issues',
          action: 'mcp.gh.list_issues',
          resource: 'mcp:gh/list_issues',
          args: { q: 1 },
        }),
        t,
      ),
    ).toMatchObject({ offer: { resource_pattern: 'mcp:gh/list_issues' } });
  });

  it('a shape it cannot read is the exact call only', () => {
    const t = { tier: tierOf('auto'), tainted: false, refs };
    for (const cmd of ['ls | wc -l', 'echo $(whoami)', 'ls > out.txt', 'FOO=1 make', 'git -C x status'])
      expect(similarFor(call({ resource: `shell:${cmd}` }), t)).toMatchObject({
        kind: 'never',
        code: 'unknown_shape',
      });
    expect(shellShape('git commit -m "x"')).toMatchObject({ program: 'git', sub: 'commit' });
  });

  describe('never generalises, in every tier', () => {
    const cases: [string, Partial<SimilarCall>, string][] = [
      [
        'spending money',
        { action: 'compute.create', resource: 'compute:node/new', tool: 'compute_create_node' },
        'spend',
      ],
      ['a cloud CLI', { resource: 'shell:aws ec2 run-instances' }, 'spend'],
      [
        'a permanent deletion',
        { action: 'fs.delete', resource: 'fs:/workspace/a.md', tool: 'fs_delete' },
        'permanent_delete',
      ],
      ['rm in the shell', { resource: 'shell:rm -rf build' }, 'permanent_delete'],
      ['git clean', { resource: 'shell:git clean -fdx' }, 'permanent_delete'],
      [
        'sending outside',
        { action: 'email.send', resource: 'email:to/x', tool: 'email_send' },
        'send_outside',
      ],
      [
        'a network write',
        { action: 'http.post', resource: 'http:https://x.example/api', tool: 'http' },
        'send_outside',
      ],
      ['git push', { resource: 'shell:git push origin main' }, 'send_outside'],
      ['curl', { resource: 'shell:curl https://x.example' }, 'send_outside'],
      [
        'an MCP write',
        { action: 'mcp.slack.post_message', resource: 'mcp:slack/post_message', tool: 'slack' },
        'send_outside',
      ],
      ['a launcher', { resource: 'shell:python -c "print(1)"' }, 'launcher'],
      ['npx', { resource: 'shell:npx some-tool --flag' }, 'launcher'],
      [
        'a critical call',
        { action: 'fs.write', resource: 'fs:/etc/hosts', tool: 'fs_write', tier: 'critical' },
        'critical',
      ],
    ];
    for (const [what, over, code] of cases)
      it(what, () => {
        for (const tier of TIERS) {
          const r = similarFor(call(over), { tier: tierOf(tier), tainted: false, refs });
          if (tier === 'manual') expect(r).toEqual({ kind: 'none' });
          else expect(r, `${tier}: ${what}`).toMatchObject({ kind: 'never', code });
        }
      });

    it('an outward call from a run that read outside content', () => {
      for (const tier of ['balanced', 'auto'] as const)
        expect(
          similarFor(call({ resource: 'shell:make build' }), { tier: tierOf(tier), tainted: true, refs }),
        ).toMatchObject({
          kind: 'never',
          code: 'tainted_outward',
        });
    });
  });
});

/* ---- through the routes and the gate ------------------------------------------------ */

describe('approving by tier', () => {
  let store: MemoryPermissionStore;
  let gate: Gate;
  let app: Hono<AppEnv>;
  let autonomy: Autonomy;

  const req = (over: Partial<GateRequest> = {}): GateRequest => ({
    userId: 'u',
    principal: 'agent:default',
    action: 'shell.exec',
    resource: 'shell:pnpm test --filter core',
    tool: 'Bash',
    args: { command: 'pnpm test --filter core' },
    toolTier: 'gated',
    destructive: false,
    scope: { threadId: 'thr_1', notebookId: 'nbk_1', workspaceId: WS },
    runId: 'run_1',
    traceId: 't',
    ...over,
  });

  const ask = async (r: GateRequest, callId: string) => {
    const d = await gate.check(r);
    expect(d.outcome).toBe('ask');
    if (d.outcome !== 'ask') throw new Error('expected an ask');
    return store.createApproval({
      runId: r.runId ?? 'run_1',
      stepSeq: 1,
      threadId: r.scope.threadId ?? null,
      callId,
      principal: r.principal,
      tool: r.tool ?? 'Bash',
      action: r.action,
      resource: d.resource,
      args: r.args,
      argsPreview: r.args,
      tier: d.tier,
      suggestions: d.suggestions,
    });
  };
  const post = (id: string, b: unknown) =>
    app.request(`/approvals/${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(b),
    });
  const get = async (id: string) => (await (await app.request(`/approvals/${id}`)).json()) as Approval;

  const setUp = async (global: AutonomyTier) => {
    store = new MemoryPermissionStore();
    autonomy = new Autonomy({ rows: new MemoryTierRows() });
    await autonomy.load(global);
    gate = createGate({
      policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('balanced'), true),
      store,
      workspaceRoot: '/workspace',
    });
    app = new Hono<AppEnv>();
    app.use('*', ownerMiddleware);
    app.onError(errorHandler);
    app.route(
      '/',
      permissionRoutes({
        store,
        events: new MemoryRunEventLog(),
        worker: { resume: async () => true },
        userId: 'u',
        scopeRefs: async (a) => ({ threadId: a.thread_id, notebookId: 'nbk_1', workspaceId: WS }),
        decideAgain: (a) =>
          gate.check(
            req({
              resource: a.resource,
              args: a.args,
              scope: { threadId: a.thread_id, notebookId: 'nbk_1', workspaceId: WS },
            }),
          ),
        autonomyOf: async (a) => {
          const tier = autonomy.for({ threadId: a.thread_id, notebookId: 'nbk_1' });
          return {
            tier,
            similar: similarFor(
              {
                tool: a.tool,
                action: a.action,
                resource: a.resource,
                args: a.args,
                tier: a.tier,
                suggestions: a.suggestions,
              },
              { tier, tainted: false, refs: { threadId: a.thread_id, notebookId: 'nbk_1' } },
            ),
          };
        },
      }),
    );
  };

  beforeEach(async () => setUp('balanced'));

  it('Manual: the card offers nothing similar, and an approval covers that one call', async () => {
    await setUp('manual');
    const a = await ask(req(), 'c1');
    const shown = await get(a.id);
    expect(shown.autonomy).toMatchObject({ tier: 'manual', scope: 'global' });
    expect(shown.similar ?? null).toBeNull();
    const refused = await post(a.id, { decision: 'approve', similar: true });
    expect(refused.status).toBe(422);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
      'autonomy.similar_not_offered',
    );
    expect((await post(a.id, { decision: 'approve', scope: 'once' })).status).toBe(200);
    expect(await store.listGrants()).toEqual([]);
    expect(
      (
        await gate.check(
          req({ resource: 'shell:pnpm test --filter web', args: { command: 'pnpm test --filter web' } }),
        )
      ).outcome,
    ).toBe('ask');
  });

  it('Balanced: "Allow similar in this thread" becomes a thread grant that covers the next one there only', async () => {
    const a = await ask(req(), 'c1');
    const shown = await get(a.id);
    expect(shown.similar).toMatchObject({
      resource_pattern: 'shell:pnpm test*',
      scope: 'thread',
      tier: 'balanced',
    });
    const res = await post(a.id, { decision: 'approve', similar: true });
    expect(res.status).toBe(200);
    const [grant] = await store.listGrants();
    expect(grant).toMatchObject({
      action_pattern: 'shell.exec',
      resource_pattern: 'shell:pnpm test*',
      scope: 'thread',
      scope_ref: 'thr_1',
      created_from_approval_id: a.id,
    });
    const next = req({
      resource: 'shell:pnpm test --filter web',
      args: { command: 'pnpm test --filter web' },
    });
    expect(await gate.check(next)).toMatchObject({ outcome: 'allow', via: 'grant' });
    // Not another program, not another thread, and never past a pipeline.
    expect(
      (await gate.check(req({ resource: 'shell:pnpm build', args: { command: 'pnpm build' } }))).outcome,
    ).toBe('ask');
    expect((await gate.check({ ...next, scope: { ...next.scope, threadId: 'thr_2' } })).outcome).toBe('ask');
    expect(
      (
        await gate.check(
          req({ resource: 'shell:pnpm test; rm -rf x', args: { command: 'pnpm test; rm -rf x' } }),
        )
      ).outcome,
    ).toBe('ask');
  });

  it('Auto: one approval allows similar calls in the tier scope, as a grant you can see and revoke', async () => {
    await setUp('balanced');
    await autonomy.set('notebook', 'nbk_1', 'auto', testOwnerAction());
    const a = await ask(req(), 'c1');
    const shown = await get(a.id);
    expect(shown.autonomy).toMatchObject({ tier: 'auto', scope: 'notebook' });
    expect(shown.similar).toMatchObject({ scope: 'notebook', covers: 'Running pnpm test, with any options' });
    expect((await post(a.id, { decision: 'approve', similar: true })).status).toBe(200);
    const [grant] = await store.listGrants();
    expect(grant).toMatchObject({
      scope: 'notebook',
      scope_ref: 'nbk_1',
      resource_pattern: 'shell:pnpm test*',
    });
    // The record keeps what "similar" covered, and the full approved arguments.
    const rec = await store.getApproval(a.id);
    expect(rec?.similar).toMatchObject({ resource_pattern: 'shell:pnpm test*' });
    expect(rec?.approved_args).toEqual({ command: 'pnpm test --filter core' });
    // Revoked: the next similar call asks again.
    const other = req({
      resource: 'shell:pnpm test --filter web',
      args: { command: 'pnpm test --filter web' },
    });
    expect((await gate.check(other)).outcome).toBe('allow');
    await store.revokeGrant(grant?.id as string);
    expect((await gate.check(other)).outcome).toBe('ask');
  });

  it('nothing widens after the yes: the grant is exactly the pattern shown, whatever the client sends', async () => {
    const a = await ask(req(), 'c1');
    const res = await post(a.id, { decision: 'approve', similar: true, pattern: 'shell:*', scope: 'always' });
    expect(res.status).toBe(200);
    const [grant] = await store.listGrants();
    expect(grant).toMatchObject({ resource_pattern: 'shell:pnpm test*', scope: 'thread' });
  });

  it('a call that never generalises is refused "similar" in every tier, and can still be approved once', async () => {
    for (const tier of TIERS) {
      await setUp(tier);
      const r = req({ resource: 'shell:git push origin main', args: { command: 'git push origin main' } });
      const a = await ask(r, `c_${tier}`);
      const shown = await get(a.id);
      expect(shown.similar ?? null).toBeNull();
      if (tier !== 'manual') expect(shown.never_generalise).toMatchObject({ code: 'send_outside' });
      const refused = await post(a.id, { decision: 'approve', similar: true });
      expect(refused.status, tier).toBe(422);
      expect(await store.listGrants()).toEqual([]);
      expect((await post(a.id, { decision: 'approve', scope: 'once' })).status).toBe(200);
    }
  });

  it('a decline with "similar" is refused; a once approval keeps the full approved arguments', async () => {
    const a = await ask(req(), 'c1');
    expect((await post(a.id, { decision: 'deny', similar: true })).status).toBe(422);
    expect((await post(a.id, { decision: 'approve', scope: 'once' })).status).toBe(200);
    expect((await store.getApproval(a.id))?.approved_args).toEqual({ command: 'pnpm test --filter core' });
    expect((await store.getApproval(a.id))?.similar).toBeNull();
  });
});
