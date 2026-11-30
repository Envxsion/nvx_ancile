/**
 * Grants, approvals and decisions (DESIGN.md §5): the same rules from the
 * in-memory store and the Postgres one.
 */
import { beforeEach, expect, it } from 'vitest';
import { hashArgs } from '../../src/permissions/argsHash';
import { APPROVAL_USE_MS } from '../../src/permissions/notes';
import {
  keepResult,
  MemoryPermissionStore,
  type NewApproval,
  type PermissionStore,
  PgPermissionStore,
  RESULT_KEEP_CHARS,
  savedResult,
} from '../../src/permissions/store';
import type { RunStore } from '../../src/runs/engine';
import { MemoryRunStore, PgRunStore } from '../../src/runs/store';
import { testOwnerAction } from '../support/ownerAction';
import { eachBackend, uid } from '../support/stores';

eachBackend('permission store', (backend) => {
  let perms: PermissionStore;
  let runs: RunStore;
  let user: string;
  /** Moves the store's clock (an answer's age); null: the real one. */
  let moved: number | null;

  beforeEach(() => {
    const b = backend();
    user = b.owner.userId;
    moved = null;
    const now = () => moved ?? Date.now();
    perms = b.sql ? new PgPermissionStore(b.sql, now) : Object.assign(new MemoryPermissionStore(), { now });
    runs = b.sql ? new PgRunStore(b.sql) : new MemoryRunStore();
  });

  const run = async () =>
    (
      await runs.create({
        id: uid('run'),
        kind: 'chat_turn',
        traceId: '3'.repeat(32),
        threadId: null,
        messageId: null,
        checkpoint: {},
      })
    ).id;

  const approval = (runId: string, callId = uid('call')): NewApproval => ({
    runId,
    stepSeq: 1,
    threadId: null,
    callId,
    principal: 'agent:chat',
    tool: 'fs_write',
    action: 'fs.write',
    resource: 'file:/workspace/notes.md',
    args: { path: 'notes.md', content: 'hi' },
    argsPreview: { path: 'notes.md' },
    tier: 'gated',
    suggestions: ['this file', 'this folder'],
  });

  it('keeps grants: create, find by principal, extend, use and revoke', async () => {
    const principal = uid('agent');
    const g = await perms.createGrant(
      {
        userId: user,
        principal,
        actionPattern: 'fs.write',
        resourcePattern: 'file:/workspace/**',
        effect: 'allow',
        scope: 'always',
        scopeRef: null,
        expiresAt: null,
        fromApprovalId: null,
      },
      testOwnerAction(),
    );
    expect(g).toMatchObject({ principal, action_pattern: 'fs.write', effect: 'allow' });
    expect((await perms.forPrincipal(principal)).map((x) => x.id)).toEqual([g.id]);
    expect((await perms.listGrants()).some((x) => x.id === g.id)).toBe(true);

    const until = new Date(Date.now() + 3_600_000).toISOString();
    expect((await perms.extendGrant(g.id, until, testOwnerAction()))?.expires_at).toBeTruthy();
    await perms.recordGrantUse(g.id);
    expect(await perms.revokeGrant(g.id)).toBe(true);
    expect(await perms.forPrincipal(principal)).toEqual([]);
    expect(await perms.revokeGrant(g.id)).toBe(false);
  });

  it('edits a grant in place and takes a revocation back only within the window', async () => {
    const g = await perms.createGrant(
      {
        userId: user,
        principal: uid('agent'),
        actionPattern: 'fs.write',
        resourcePattern: 'file:/workspace/**',
        effect: 'allow',
        scope: 'always',
        scopeRef: null,
        expiresAt: null,
        fromApprovalId: null,
      },
      testOwnerAction(),
    );
    const edited = await perms.updateGrant(
      g.id,
      {
        resourcePattern: 'file:/workspace/notes/**',
        scope: 'thread',
        scopeRef: 'thr_x',
      },
      testOwnerAction(),
    );
    expect(edited).toMatchObject({
      resource_pattern: 'file:/workspace/notes/**',
      scope: 'thread',
      scope_ref: 'thr_x',
      expires_at: null,
    });
    const until = new Date(Date.now() + 60_000).toISOString();
    expect((await perms.updateGrant(g.id, { expiresAt: until }, testOwnerAction()))?.scope_ref).toBe('thr_x');
    expect((await perms.updateGrant(g.id, { expiresAt: null }, testOwnerAction()))?.expires_at).toBeNull();

    expect(await perms.revokeGrant(g.id)).toBe(true);
    expect(await perms.updateGrant(g.id, { scope: 'always' }, testOwnerAction())).toBeUndefined();
    expect((await perms.restoreGrant(g.id, 60_000))?.revoked_at).toBeNull();
    expect(await perms.restoreGrant(g.id, 60_000)).toBeUndefined(); // not revoked any more
    expect(await perms.revokeGrant(g.id)).toBe(true);
    expect(await perms.restoreGrant(g.id, -1_000)).toBeUndefined(); // the window has passed
  });

  it('asks once per call, resolves once, and lists what is pending', async () => {
    const runId = await run();
    const first = await perms.createApproval(approval(runId, 'call_same'));
    const again = await perms.createApproval(approval(runId, 'call_same'));
    expect(again.id).toBe(first.id);
    expect(first).toMatchObject({ status: 'pending', tool: 'fs_write', tier: 'gated' });
    expect((await perms.pendingApprovals()).map((a) => a.id)).toContain(first.id);
    expect((await perms.approvalsForRun(runId)).map((a) => a.id)).toEqual([first.id]);

    expect(
      await perms.resolveApproval(first.id, {
        status: 'approved',
        decidedBy: user,
        scope: 'this file',
        reason: 'fine',
      }),
    ).toBe(true);
    expect(await perms.resolveApproval(first.id, { status: 'denied' })).toBe(false);
    const decided = await perms.getApproval(first.id);
    expect(decided).toMatchObject({ status: 'approved', decision_scope: 'this file', reason: 'fine' });
    expect((await perms.pendingApprovals()).map((a) => a.id)).not.toContain(first.id);
  });

  it('binds an approval to its arguments: the same call with other arguments is a new question', async () => {
    const runId = await run();
    const first = await perms.createApproval(approval(runId, 'call_bound'));
    expect(first.args_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(first.approved_args_hash).toBeNull();
    // Key order is not a different set of arguments.
    const reordered = await perms.createApproval({
      ...approval(runId, 'call_bound'),
      args: { content: 'hi', path: 'notes.md' },
    });
    expect(reordered.id).toBe(first.id);
    // Other arguments: the pending question is withdrawn and a new one is made.
    const other = await perms.createApproval({
      ...approval(runId, 'call_bound'),
      args: { path: 'notes.md', content: 'something else' },
    });
    expect(other.id).not.toBe(first.id);
    expect(other.status).toBe('pending');
    expect((await perms.getApproval(first.id))?.status).toBe('cancelled');
    expect((await perms.pendingApprovals()).map((a) => a.id)).toEqual([other.id]);

    // An answer is stored with the arguments it approved, and only an approval has one.
    expect(
      await perms.resolveApproval(other.id, { status: 'approved', approvedArgsHash: other.args_hash ?? '' }),
    ).toBe(true);
    expect((await perms.getApproval(other.id))?.approved_args_hash).toBe(other.args_hash);
    const denied = await perms.createApproval(approval(runId, 'call_denied'));
    await perms.resolveApproval(denied.id, { status: 'denied', approvedArgsHash: 'ignored' });
    expect((await perms.getApproval(denied.id))?.approved_args_hash).toBeNull();
    // Asked again with the same arguments, an answer that was for the same arguments is the answer.
    const again = await perms.createApproval({
      ...approval(runId, 'call_bound'),
      args: { path: 'notes.md', content: 'something else' },
    });
    expect(again.id).toBe(other.id);
    // An approval that was for other arguments (edited ones) is not an answer to the original call.
    const edited = await perms.createApproval(approval(runId, 'call_edited'));
    await perms.resolveApproval(edited.id, { status: 'approved', approvedArgsHash: 'f'.repeat(64) });
    const reasked = await perms.createApproval(approval(runId, 'call_edited'));
    expect(reasked.id).not.toBe(edited.id);
    expect(reasked.status).toBe('pending');
  });

  it('expires approvals that ran out of time, and cancels a run’s pending ones', async () => {
    const runId = await run();
    const old = await perms.createApproval({
      ...approval(runId),
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const live = await perms.createApproval(approval(runId));
    expect((await perms.expireDue(new Date())).map((a) => a.id)).toContain(old.id);
    expect((await perms.getApproval(old.id))?.status).toBe('expired');
    expect(await perms.cancelApprovalsForRun(runId)).toEqual([live.id]);
    expect((await perms.getApproval(live.id))?.status).toBe('cancelled');
  });

  /** Ask, then answer yes for the arguments asked about (a once-approval, as the route makes it). */
  const approved = async (a: NewApproval) => {
    const asked = await perms.createApproval(a);
    expect(
      await perms.resolveApproval(asked.id, { status: 'approved', approvedArgsHash: asked.args_hash ?? '' }),
    ).toBe(true);
    return (await perms.getApproval(asked.id)) as NonNullable<
      Awaited<ReturnType<PermissionStore['getApproval']>>
    >;
  };

  it('binds an approval to its tool and action: a call with no arguments cannot ride another tool’s yes', async () => {
    const runId = await run();
    const bare = { ...approval(runId, 'call_bare'), args: {}, argsPreview: {} };
    const yes = await approved(bare);
    // The same call id, the same (empty) arguments, another tool: a new question, with a reason.
    const other = await perms.createApproval({ ...bare, tool: 'fs_wipe', action: 'fs.wipe' });
    expect(other.id).not.toBe(yes.id);
    expect(other.status).toBe('pending');
    expect(other.note_kind).toBe('changed');
    // Only the action differs: the same.
    const action = await approved({ ...bare, callId: 'call_bare_b' });
    const otherAction = await perms.createApproval({ ...bare, callId: 'call_bare_b', action: 'fs.delete' });
    expect(otherAction.id).not.toBe(action.id);
    expect(otherAction.note_kind).toBe('changed');
  });

  it('says why a question is not the plain first one, and says nothing when it is', async () => {
    const runId = await run();
    const first = await perms.createApproval(approval(runId, 'call_why'));
    expect(first.note_kind).toBeNull();
    // Content changed while it was waiting.
    const changed = await perms.createApproval({
      ...approval(runId, 'call_why'),
      args: { path: 'notes.md', content: 'changed' },
    });
    expect(changed.note_kind).toBe('changed');
    // A note the caller gives (an earlier try ran) is kept, with the try it follows.
    const noted = await perms.createApproval({
      ...approval(runId, 'call_noted'),
      note: 'partial',
      retryOf: 'apr_EARLIER',
    });
    expect(noted).toMatchObject({ note_kind: 'partial', retry_of: 'apr_EARLIER' });
    // An answer given without any hash vouches for nothing and is replaced without a word.
    const bare = await perms.createApproval(approval(runId, 'call_bare_answer'));
    await perms.resolveApproval(bare.id, { status: 'approved' });
    const again = await perms.createApproval(approval(runId, 'call_bare_answer'));
    expect(again.id).not.toBe(bare.id);
    expect(again.note_kind).toBeNull();
  });

  it('lets a yes that was never used run out after an hour, and asks again saying so', async () => {
    const runId = await run();
    const yes = await approved(approval(runId, 'call_late'));
    expect(yes.decided_at).toBeTruthy();
    // Just inside the hour: still the answer.
    moved = Date.now() + APPROVAL_USE_MS - 120_000;
    expect((await perms.createApproval(approval(runId, 'call_late'))).id).toBe(yes.id);
    // Past it: a new question that says why, and the old yes is out of the way.
    moved = Date.now() + APPROVAL_USE_MS + 120_000;
    const again = await perms.createApproval(approval(runId, 'call_late'));
    expect(again.id).not.toBe(yes.id);
    expect(again).toMatchObject({ status: 'pending', note_kind: 'lapsed' });
    expect((await perms.getApproval(yes.id))?.status).toBe('approved');
    expect((await perms.pendingApprovals()).map((a) => a.id)).toContain(again.id);
  });

  it('does not let a yes that has been used run out: it is the record of what ran', async () => {
    const runId = await run();
    const yes = await approved(approval(runId, 'call_used'));
    await perms.markRan(yes.id, 'started');
    moved = Date.now() + 5 * APPROVAL_USE_MS;
    expect((await perms.createApproval(approval(runId, 'call_used'))).id).toBe(yes.id);
  });

  it('keeps what became of the call: started, then done with its result, or failed with the error', async () => {
    const runId = await run();
    const yes = await approved(approval(runId, 'call_ran'));
    expect(yes).toMatchObject({ ran_status: null, ran_at: null, result: null });
    await perms.markRan(yes.id, 'started');
    const began = await perms.getApproval(yes.id);
    expect(began).toMatchObject({ ran_status: 'started', result: null });
    expect(began?.ran_at).toBeTruthy();
    await perms.markRan(yes.id, 'done', { saved: true, n: 1 });
    const done = await perms.getApproval(yes.id);
    expect(done?.ran_status).toBe('done');
    expect(done?.ran_at).toBe(began?.ran_at);
    expect(savedResult(done as never)).toEqual({ value: { saved: true, n: 1 } });

    const other = await approved(approval(runId, 'call_ran_b'));
    await perms.markRan(other.id, 'started');
    await perms.markRan(other.id, 'failed', { error: 'boom' });
    expect(savedResult((await perms.getApproval(other.id)) as never)).toEqual({ value: { error: 'boom' } });
    // A question that was never answered yes is not a call that ran.
    const pending = await perms.createApproval(approval(runId, 'call_ran_c'));
    await perms.markRan(pending.id, 'started');
    expect((await perms.getApproval(pending.id))?.ran_status).toBeNull();
  });

  it('keeps a result of null as a result, and no result that is too big', async () => {
    expect(keepResult(null)).toEqual({ v: null });
    expect(keepResult({ a: [1, 2] })).toEqual({ v: { a: [1, 2] } });
    expect(keepResult('x'.repeat(RESULT_KEEP_CHARS))).toBeUndefined();
    const runId = await run();
    const big = await approved(approval(runId, 'call_big'));
    await perms.markRan(big.id, 'done', 'x'.repeat(RESULT_KEEP_CHARS + 1));
    const kept = await perms.getApproval(big.id);
    expect(kept?.ran_status).toBe('done');
    expect(savedResult(kept as never)).toBeNull();
    const nothing = await approved(approval(runId, 'call_null'));
    await perms.markRan(nothing.id, 'done', null);
    expect(savedResult((await perms.getApproval(nothing.id)) as never)).toEqual({ value: null });
  });

  it('asks again for a call whose yes was used up by a try that failed', async () => {
    const runId = await run();
    const yes = await approved(approval(runId, 'call_fail'));
    await perms.markRan(yes.id, 'started');
    await perms.markRan(yes.id, 'failed', { error: 'boom' });
    const again = await perms.createApproval(approval(runId, 'call_fail'));
    expect(again.id).not.toBe(yes.id);
    expect(again).toMatchObject({ status: 'pending', note_kind: 'failed' });
  });

  it('is for one run of one call: the same call id at a later step is a new question', async () => {
    const runId = await run();
    const yes = await approved({ ...approval(runId, 'call_reused'), stepSeq: 3 });
    await perms.markRan(yes.id, 'started');
    await perms.markRan(yes.id, 'done', { ok: true });
    // The very step that ran asking again (a restart after the run) gets its own record back.
    expect((await perms.createApproval({ ...approval(runId, 'call_reused'), stepSeq: 3 })).id).toBe(yes.id);
    // A later step reusing the call id does not inherit the yes.
    const later = await perms.createApproval({ ...approval(runId, 'call_reused'), stepSeq: 9 });
    expect(later.id).not.toBe(yes.id);
    expect(later).toMatchObject({ status: 'pending', note_kind: 'repeat' });
    // Started and not finished reads as part run.
    const half = await approved({ ...approval(runId, 'call_reused_b'), stepSeq: 4 });
    await perms.markRan(half.id, 'started');
    expect((await perms.createApproval({ ...approval(runId, 'call_reused_b'), stepSeq: 8 })).note_kind).toBe(
      'partial',
    );
  });

  it('finds the approved calls with exactly this content that began lately, in the run or the thread', async () => {
    const thread = uid('thr');
    const a = await run();
    const b = await run();
    const query = (runId: string, over: Partial<Parameters<PermissionStore['ranBefore']>[0]> = {}) =>
      perms.ranBefore({
        runId,
        threadId: thread,
        principal: 'agent:chat',
        tool: 'fs_write',
        action: 'fs.write',
        resource: 'file:/workspace/notes.md',
        argsHash: hashArgs({ path: 'notes.md', content: 'hi' }),
        since: new Date(Date.now() - 3_600_000),
        ...over,
      });
    const first = await approved({ ...approval(a, 'call_found'), threadId: thread });
    expect(await query(b)).toEqual([]); // asked and approved, but never began
    await perms.markRan(first.id, 'started');
    await perms.markRan(first.id, 'done', { ok: true });
    // Another run in the same thread sees it; so does the run itself.
    expect((await query(b)).map((r) => r.id)).toEqual([first.id]);
    expect((await query(a)).map((r) => r.id)).toEqual([first.id]);
    // Another thread, and a run with no thread of its own, do not.
    expect(await query(b, { threadId: uid('thr') })).toEqual([]);
    expect(await query(b, { threadId: null })).toEqual([]);
    expect((await query(a, { threadId: null })).map((r) => r.id)).toEqual([first.id]);
    // Not another tool, action, resource or content.
    for (const over of [
      { tool: 'fs_delete' },
      { action: 'fs.delete' },
      { resource: 'file:/workspace/other.md' },
      { argsHash: hashArgs({ path: 'notes.md', content: 'ho' }) },
      { principal: 'agent:other' },
    ])
      expect(await query(b, over), JSON.stringify(over)).toEqual([]);
    // Not one that began before the window, and newest first.
    expect(await query(b, { since: new Date(Date.now() + 60_000) })).toEqual([]);
    const second = await approved({ ...approval(b, 'call_found_2'), threadId: thread });
    await new Promise((r) => setTimeout(r, 5));
    await perms.markRan(second.id, 'started');
    expect((await query(b)).map((r) => r.id)).toEqual([second.id, first.id]);
    // A denied question never ran.
    const denied = await perms.createApproval({ ...approval(b, 'call_found_3'), threadId: thread });
    await perms.resolveApproval(denied.id, { status: 'denied' });
    await perms.markRan(denied.id, 'started');
    expect((await query(b)).map((r) => r.id)).toEqual([second.id, first.id]);
  });

  it('records decisions, newest first overall and oldest first per run', async () => {
    const runId = await run();
    const base = {
      userId: user,
      principal: 'agent:chat',
      resource: 'file:/workspace/a.md',
      traceId: '4'.repeat(32),
      runId,
    };
    await perms.recordDecision({ ...base, action: 'fs.read', tier: 'auto', outcome: 'auto' });
    await perms.recordDecision({ ...base, action: 'fs.write', tier: 'gated', outcome: 'approved' });
    const forRun = await perms.decisionsForRun(runId);
    expect(forRun.map((d) => d.action)).toEqual(['fs.read', 'fs.write']);
    const recent = await perms.listDecisions(500);
    expect(recent.findIndex((d) => d.id === forRun[1]?.id)).toBeLessThan(
      recent.findIndex((d) => d.id === forRun[0]?.id),
    );
  });
});
