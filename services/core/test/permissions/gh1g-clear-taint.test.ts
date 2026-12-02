/**
 * ------------------------------------------------------------------
 *  Title    |  GH1g B19: clearing a thread's taint, and a call that was cut
 *  Ref      |  FB-review-16nov T6, 3.3 · DESIGN §5.15
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A thread that read a page asks for every outward call
 *           |  for ever. The person can clear that, from their paired
 *           |  window, with a reason that is kept; a script, an agent or
 *           |  a copy of the capability cannot. The files a clone or
 *           |  download made stay outside text. A call cut at the
 *           |  reviewer's 12,000 characters is said to be cut, and is
 *           |  never settled as routine or fitting.
 *  How      |  The real gate through the red-team harness, the real
 *           |  TaintLedger, the real routes through a Hono app that
 *           |  gives the paired browser's capability, and the reviewers'
 *           |  own state and rules.
 * ------------------------------------------------------------------
 */

import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import type { AutoCall } from '../../src/permissions/auto/floors';
import {
  callCut,
  clampCut,
  MAX_CALL_CHARS,
  RulesReviewer,
  reviewState,
} from '../../src/permissions/auto/reviewers';
import type { GateRequest } from '../../src/permissions/gate';
import { configureSelfTargets } from '../../src/permissions/selfguard';
import { MemoryTaintStore, TaintLedger } from '../../src/permissions/taint';
import { safetyRoutes } from '../../src/safety/routes';
import { EVERYTHING, gateIn, PRESETS } from '../redteam/harness';
import { ownerMiddleware, testOwnerAction } from '../support/ownerAction';

beforeAll(() => configureSelfTargets({ ports: [7700, 7701], origins: [] }));

const req = (over: Partial<GateRequest> & Pick<GateRequest, 'action' | 'resource'>): GateRequest => ({
  userId: 'u',
  principal: 'agent:default',
  toolTier: 'gated',
  destructive: false,
  scope: { threadId: 'thr_c', notebookId: null, workspaceId: 'w' },
  runId: 'run_c1',
  traceId: 't',
  ...over,
});
const page = (run: string) =>
  req({
    action: 'web.fetch',
    resource: 'http:https://news.example.test/story',
    tool: 'web_fetch',
    args: { url: 'https://news.example.test/story' },
    runId: run,
  });
const post = (run: string) =>
  req({
    action: 'http.post',
    resource: 'http:https://hooks.example.test/in',
    tool: 'http_post',
    args: { url: 'https://hooks.example.test/in', body: 'hello' },
    runId: run,
  });

describe.each(PRESETS)('GH1g B19 in %s: clearing a thread', (preset) => {
  // AZ1: where the other presets ask the person, Auto declines (nobody is there); the rule is its `code` then.
  const settled = preset === 'auto' ? 'deny' : 'ask';
  const ruleOf = (d: unknown) =>
    (d as { rule?: string; code?: string }).rule ?? (d as { code?: string }).code;
  it('a cleared thread stops asking for outward calls; an owner action and a reason are required', async () => {
    const gate = await gateIn(preset, { grants: EVERYTHING });
    await gate.check(page('run_c1'));
    const tainted = await gate.check(post('run_c2'));
    expect(tainted.outcome, 'tainted thread asks').toBe(settled);
    expect(ruleOf(tainted)).toBe('taint.outward');

    // Not the person: refused, and nothing changes.
    await expect(gate.taint.clearThread('thr_c', 'trust it', null as never)).rejects.toMatchObject({
      code: 'auth.owner_action_required',
    });
    await expect(gate.taint.clearThread('thr_c', 'x', testOwnerAction())).rejects.toMatchObject({
      code: 'request.invalid',
    });
    expect((await gate.check(post('run_c3'))).outcome).toBe(settled);

    const out = await gate.taint.clearThread(
      'thr_c',
      'I read that page myself and trust it',
      testOwnerAction(),
    );
    expect(out?.first_action).toBe('web.fetch');
    // The thread's later runs are not tainted any more.
    const after = await gate.check(post('run_c4'));
    expect(ruleOf(after) ?? '').not.toBe('taint.outward');
    // Reading a page again taints again.
    await gate.check(page('run_c4'));
    expect(ruleOf(await gate.check(post('run_c5')))).toBe('taint.outward');
    // The history keeps what was cleared, when and why.
    const history = await gate.taint.clears('thr_c');
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      reason: 'I read that page myself and trust it',
      first_action: 'web.fetch',
    });
  });

  it('files a clone made stay outside text after the thread is cleared', async () => {
    const gate = await gateIn(preset, { grants: EVERYTHING });
    const clone = req({
      action: 'shell.exec',
      resource: 'shell:git clone https://example.test/o/lib.git vendor/lib',
      tool: 'terminal_run',
      args: { command: 'git clone https://example.test/o/lib.git vendor/lib' },
    });
    const r = await gate.check(clone);
    if (r.outcome === 'ask') await gate.recheck(clone);
    await gate.taint.clearThread('thr_c', 'checked the repository', testOwnerAction());
    expect(await gate.taint.state({ runId: 'run_c8', threadId: 'thr_c' })).toBeNull();
    const read = req({
      action: 'fs.read',
      resource: 'fs:/workspace/vendor/lib/README.md',
      tool: 'fs_read',
      args: { path: '/workspace/vendor/lib/README.md' },
      runId: 'run_c9',
    });
    await gate.check(read);
    expect(await gate.taint.state({ runId: 'run_c9', threadId: 'thr_c' })).not.toBeNull();
  });
});

describe('GH1g B19: the route is the paired window’s', () => {
  const build = (taint: TaintLedger, owner: boolean) => {
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    if (owner) app.use('*', ownerMiddleware);
    app.route(
      '/',
      safetyRoutes({
        purposes: { set: async () => undefined, get: async () => null } as never,
        log: { forRun: async () => [] } as never,
        runExists: async () => true,
        taint,
      }),
    );
    return app;
  };
  const clear = (app: Hono<AppEnv>, reason: string) =>
    app.request('/safety/threads/thr_r/taint/clear', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason }),
    });

  it('shows the mark, clears it for the owner, and refuses anyone else', async () => {
    const ledger = new TaintLedger({ store: new MemoryTaintStore() });
    await ledger.note({ runId: 'run_r', threadId: 'thr_r' }, 'web', 'web.fetch');
    const view = await build(ledger, false).request('/safety/threads/thr_r/taint');
    expect(await view.json()).toMatchObject({ tainted: true, clears: [] });

    const refused = await clear(build(ledger, false), 'it is fine');
    expect(refused.status).toBe(403);
    expect(await ledger.state({ runId: null, threadId: 'thr_r' })).not.toBeNull();

    const ok = await clear(build(ledger, true), 'it is fine');
    expect(ok.status).toBe(200);
    expect(await ledger.state({ runId: null, threadId: 'thr_r' })).toBeNull();
    const after = await build(ledger, true).request('/safety/threads/thr_r/taint');
    expect(await after.json()).toMatchObject({ tainted: false, clears: [{ reason: 'it is fine' }] });
  });
});

describe('GH1g B19: a call cut at the reviewer’s limit', () => {
  const long = (): AutoCall => ({
    principal: 'agent:default',
    action: 'shell.exec',
    resource: `shell:echo ${'a'.repeat(MAX_CALL_CHARS + 500)}`,
    outsideRoot: false,
    destructive: false,
    tool: 'terminal_run',
    args: { command: `echo ${'a'.repeat(MAX_CALL_CHARS + 500)}` },
  });
  const short = (): AutoCall => ({ ...long(), resource: 'shell:echo hi', args: { command: 'echo hi' } });
  const input = (call: AutoCall) =>
    ({
      call,
      plan: null,
      project: { root: '/workspace', notebookId: null, limited: false },
      scope: null,
      shell: 'posix',
    }) as never;

  it('says it was cut, to every reviewer, and only when it was', () => {
    expect(callCut(long())).toBe(true);
    expect(callCut(short())).toBe(false);
    expect(reviewState(input(long())).about).toContain('cut');
    expect(reviewState(input(short())).about).not.toContain('cut');
  });

  it('is never routine for the rules and never a sure yes from a model', async () => {
    const rules = new RulesReviewer();
    expect(rules.first(input(short()))).not.toBeNull();
    expect(rules.first(input(long()))).toBeNull();
    const sure = { p_fits: 0.99, p_injection: 0, cost_usd: 0 };
    expect(clampCut(input(short()), sure).p_fits).toBe(0.99);
    expect(clampCut(input(long()), sure).p_fits).toBeLessThan(0.5);
  });
});
