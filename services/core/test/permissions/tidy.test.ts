/**
 * G3 (Free): saved permissions unused for 60 days fade and Tidy removes them (only from the Ancile window,
 * through today's revoke, with Undo); "What would this have allowed" replays a permission against the last
 * 30 days of decisions. Floors and "never" rules are not touched.
 */
import {
  GRANT_FADE_DAYS,
  type Grant,
  grantFade,
  type ReplayGrantResult,
  type RunEvent,
  type TidyGrantsResult,
  type UndoTidyResult,
} from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { replay, sampleStep } from '../../src/permissions/tidy';
import { type Harness, harness, SCRIPT } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

const DAY = 86_400_000;
const NOW = Date.now();
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

const grant = (p: Partial<Grant> = {}): Grant => ({
  id: 'gnt_1',
  principal: 'agent:default',
  action_pattern: 'fs.write',
  resource_pattern: 'fs:/workspace/docs/**',
  effect: 'allow',
  scope: 'always',
  scope_ref: null,
  expires_at: null,
  revoked_at: null,
  uses: 0,
  last_used_at: null,
  created_from_approval_id: null,
  created_at: ago(1),
  ...p,
});

describe('fading', () => {
  const now = NOW;

  it('fades at 60 days without use, and not a day before', () => {
    expect(GRANT_FADE_DAYS).toBe(60);
    expect(grantFade(grant({ created_at: ago(59) }), now)).toEqual({ state: 'fresh', idle_days: 59 });
    expect(grantFade(grant({ created_at: ago(60) }), now)).toEqual({ state: 'fading', idle_days: 60 });
  });

  it('counts from the last use, not from when it was saved', () => {
    const used = grant({ created_at: ago(300), uses: 4, last_used_at: ago(3) });
    expect(grantFade(used, now).state).toBe('fresh');
    const stale = grant({ created_at: ago(300), uses: 4, last_used_at: ago(90) });
    expect(grantFade(stale, now)).toEqual({ state: 'fading', idle_days: 90 });
  });

  it('never fades a "never" rule, an expired or revoked one, or one whose use was not tracked', () => {
    expect(grantFade(grant({ effect: 'deny', created_at: ago(400) }), now)).toEqual({
      state: 'kept',
      reason: 'deny',
    });
    expect(grantFade(grant({ created_at: ago(400), expires_at: ago(1) }), now)).toEqual({
      state: 'kept',
      reason: 'expired',
    });
    expect(grantFade(grant({ created_at: ago(400), revoked_at: ago(1) }), now)).toEqual({
      state: 'kept',
      reason: 'revoked',
    });
    // Counted uses but no date: nothing is guessed, so it is not tidied.
    expect(grantFade(grant({ created_at: ago(400), uses: 7, last_used_at: null }), now)).toEqual({
      state: 'kept',
      reason: 'untracked',
    });
  });
});

async function savedGrant(path: string, pattern: string): Promise<Grant> {
  const t = await h.newThread();
  const sent = await h.send(t, `/tool fs_write {"path":"${path}","content":"x"}`);
  expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
  const ask = (await h.eventsOf(sent.run_id)).find(
    (e): e is Extract<RunEvent, { type: 'approval.required' }> => e.type === 'approval.required',
  );
  const r = await h.call('POST', `/approvals/${ask?.approval_id}`, {
    decision: 'approve',
    scope: 'always',
    pattern,
  });
  expect(r.status).toBe(200);
  await h.settle(sent.run_id);
  const items = (await h.call<{ items: Grant[] }>('GET', '/grants')).body.items;
  return items.find((g) => g.resource_pattern === pattern) as Grant;
}

/** Make a saved permission look as old as `days`, in the stand-in store. */
function age(id: string, days: number, lastUsedDaysAgo: number | null = null) {
  const g = h.perms.grants.get(id) as Grant;
  g.created_at = ago(days);
  g.last_used_at = lastUsedDaysAgo === null ? null : ago(lastUsedDaysAgo);
  g.uses = lastUsedDaysAgo === null ? 0 : 3;
}

describe('Tidy', () => {
  it('is refused to a script, and to anyone but the Ancile window', async () => {
    h = await harness();
    const old = await savedGrant('docs/old.md', 'fs:/workspace/docs/old.md');
    age(old.id, 90);
    const script = await h.callAs<{ error: { code: string } }>(SCRIPT, 'POST', '/grants/tidy', {
      ids: [old.id],
    });
    expect(script.status).toBe(403);
    // Nothing was removed.
    expect((await h.call<{ items: Grant[] }>('GET', '/grants')).body.items).toHaveLength(1);
    const undo = await h.callAs(SCRIPT, 'POST', '/grants/tidy/undo', { ids: [old.id] });
    expect(undo.status).toBe(403);
    const replayed = await h.callAs(SCRIPT, 'POST', '/grants/replay', {
      action_pattern: 'fs.write',
      resource_pattern: 'fs:/workspace/**',
    });
    expect(replayed.status).toBe(403);
  });

  it('removes only what is still fading, through the same revoke, and leaves the rest', async () => {
    h = await harness();
    const stale = await savedGrant('docs/stale.md', 'fs:/workspace/docs/stale.md');
    const lately = await savedGrant('docs/lately.md', 'fs:/workspace/docs/lately.md');
    const fresh = await savedGrant('docs/fresh.md', 'fs:/workspace/docs/fresh.md');
    age(stale.id, 120);
    age(lately.id, 400, 5);
    const out = await h.call<TidyGrantsResult>('POST', '/grants/tidy', {
      ids: [stale.id, lately.id, fresh.id, 'gnt_missing'],
    });
    expect(out.status).toBe(200);
    expect(out.body.revoked).toEqual([stale.id]);
    expect(out.body.skipped).toEqual(
      expect.arrayContaining([
        { id: lately.id, reason: 'not_fading' },
        { id: fresh.id, reason: 'not_fading' },
        { id: 'gnt_missing', reason: 'not_found' },
      ]),
    );
    expect(Date.parse(out.body.restore_until)).toBeGreaterThan(Date.now());
    const left = (await h.call<{ items: Grant[] }>('GET', '/grants')).body.items.map((g) => g.id);
    expect(left.sort()).toEqual([lately.id, fresh.id].sort());
  });

  it('never removes a "never" rule, however old', async () => {
    h = await harness();
    const t = await h.newThread();
    const sent = await h.send(t, '/tool fs_write {"path":"docs/no.md","content":"x"}');
    await h.settle(sent.run_id);
    const ask = (await h.eventsOf(sent.run_id)).find(
      (e): e is Extract<RunEvent, { type: 'approval.required' }> => e.type === 'approval.required',
    );
    await h.call('POST', `/approvals/${ask?.approval_id}`, {
      decision: 'deny',
      scope: 'always',
      pattern: 'fs:/workspace/docs/no.md',
    });
    const never = (await h.call<{ items: Grant[] }>('GET', '/grants')).body.items.find(
      (g) => g.effect === 'deny',
    ) as Grant;
    age(never.id, 500);
    const out = await h.call<TidyGrantsResult>('POST', '/grants/tidy', { ids: [never.id] });
    expect(out.body.revoked).toEqual([]);
    expect(out.body.skipped).toEqual([{ id: never.id, reason: 'deny' }]);
    expect((await h.call<{ items: Grant[] }>('GET', '/grants')).body.items).toHaveLength(1);
  });

  it('can be undone, and puts the permission back as it was', async () => {
    h = await harness();
    const stale = await savedGrant('docs/stale.md', 'fs:/workspace/docs/stale.md');
    age(stale.id, 120);
    await h.call('POST', '/grants/tidy', { ids: [stale.id] });
    expect((await h.call<{ items: Grant[] }>('GET', '/grants')).body.items).toHaveLength(0);
    const back = await h.call<UndoTidyResult>('POST', '/grants/tidy/undo', { ids: [stale.id] });
    expect(back.body).toEqual({ restored: [stale.id], too_late: [] });
    const items = (await h.call<{ items: Grant[] }>('GET', '/grants')).body.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: stale.id,
      revoked_at: null,
      resource_pattern: stale.resource_pattern,
    });
  });

  it('leaves the floors as they were: a protected path is still refused after a tidy', async () => {
    h = await harness();
    const stale = await savedGrant('docs/stale.md', 'fs:/workspace/docs/stale.md');
    age(stale.id, 120);
    await h.call('POST', '/grants/tidy', { ids: [stale.id] });
    const t = await h.newThread();
    const sent = await h.send(t, '/tool fs_write {"path":".env.local","content":"x"}');
    await h.settle(sent.run_id);
    const evs = await h.eventsOf(sent.run_id);
    expect(evs.filter((e) => e.type === 'approval.required')).toHaveLength(0);
    expect(evs.find((e) => e.type === 'tool.result')).toMatchObject({ ok: false });
  });
});

describe('What would this have allowed', () => {
  const log = async () => {
    const add = (
      outcome: 'approved' | 'denied' | 'expired' | 'auto' | 'grant' | 'policy_deny',
      resource: string,
      over = {},
    ) =>
      h.perms.recordDecision({
        userId: 'usr',
        principal: 'agent:default',
        action: 'fs.write',
        resource,
        tier: 'gated',
        outcome,
        traceId: 't',
        ...over,
      });
    // Yes by hand, three times on one file and once on another.
    for (let i = 0; i < 3; i++) await add('approved', 'fs:/workspace/docs/a.md');
    await add('approved', 'fs:/workspace/docs/b.md');
    await add('denied', 'fs:/workspace/docs/secret.md');
    await add('expired', 'fs:/workspace/docs/c.md');
    await add('grant', 'fs:/workspace/docs/d.md');
    await add('auto', 'fs:/workspace/docs/e.md');
    // A floor refused this; a saved permission cannot change that.
    await add('policy_deny', 'fs:/workspace/docs/.env.local', { policyId: 'floor.protected_path' });
    // Critical: asked every time.
    await add('approved', 'fs:/workspace/docs/gone.md', { tier: 'critical', action: 'fs.write' });
    // Outside the pattern, another action, another principal.
    await add('approved', 'fs:/workspace/notes/x.md');
    await add('approved', 'fs:/workspace/docs/f.md', { action: 'fs.delete' });
    await add('approved', 'fs:/workspace/docs/g.md', { principal: 'agent:other' });
  };

  it('counts what it would have allowed, what you declined, and what stays refused', async () => {
    h = await harness();
    await log();
    const out = await h.call<ReplayGrantResult>('POST', '/grants/replay', {
      action_pattern: 'fs.write',
      resource_pattern: 'fs:/workspace/docs/**',
    });
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({
      window_days: 30,
      basis: 'action_and_resource',
      sampled: false,
      matched: 10,
      counts: {
        already_allowed: 2,
        would_have_allowed: 4,
        you_declined: 1,
        unanswered: 1,
        still_refused: 1,
        still_asks: 1,
      },
    });
    // The most-asked file first.
    expect(out.body.examples[0]).toEqual({
      action: 'fs.write',
      resource: 'fs:/workspace/docs/a.md',
      outcome: 'approved',
      count: 3,
    });
    // The one you declined is named, so it is not a surprise.
    expect(out.body.examples).toEqual(
      expect.arrayContaining([
        { action: 'fs.write', resource: 'fs:/workspace/docs/secret.md', outcome: 'denied', count: 1 },
      ]),
    );
  });

  it('reads only the last 30 days', async () => {
    h = await harness();
    await h.perms.recordDecision({
      userId: 'usr',
      principal: 'agent:default',
      action: 'fs.write',
      resource: 'fs:/workspace/docs/old.md',
      tier: 'gated',
      outcome: 'approved',
      traceId: 't',
    });
    (h.perms.decisions[0] as { at: string }).at = ago(45);
    const out = await h.call<ReplayGrantResult>('POST', '/grants/replay', {
      action_pattern: 'fs.write',
      resource_pattern: 'fs:/workspace/**',
    });
    expect(out.body).toMatchObject({ total: 0, matched: 0 });
  });

  it('keeps a thread-only permission to its own thread', async () => {
    h = await harness();
    await log();
    h.perms.placeOf = (d) =>
      d.resource.endsWith('a.md')
        ? { threadId: 'thr_a', notebookId: null }
        : { threadId: 'thr_b', notebookId: null };
    const out = await h.call<ReplayGrantResult>('POST', '/grants/replay', {
      action_pattern: 'fs.write',
      resource_pattern: 'fs:/workspace/docs/**',
      scope: 'thread',
      thread_id: 'thr_a',
    });
    expect(out.body.matched).toBe(3);
    expect(out.body.counts.would_have_allowed).toBe(3);
  });

  it('samples a very large log and says so, scaling the counts', () => {
    expect(sampleStep(100, 100)).toBe(1);
    expect(sampleStep(101, 100)).toBe(2);
    expect(sampleStep(2_500_000, 20_000)).toBe(125);
    const rows = Array.from({ length: 10 }, () => ({
      decision: {
        principal: 'agent:default' as const,
        action: 'fs.write',
        resource: 'fs:/workspace/docs/a.md',
        tier: 'gated' as const,
        outcome: 'approved' as const,
        policy_id: null,
      },
      threadId: null,
      notebookId: null,
    }));
    const out = replay(
      {
        principal: 'agent:default',
        action_pattern: 'fs.write',
        resource_pattern: 'fs:/workspace/**',
        scope: 'always',
      },
      { total: 50, step: 5, rows },
      Date.now(),
    );
    expect(out).toMatchObject({ total: 50, examined: 10, sampled: true, matched: 50 });
    expect(out.counts.would_have_allowed).toBe(50);
  });

  it('says it matches on the action and the resource only', async () => {
    h = await harness();
    const out = await h.call<ReplayGrantResult>('POST', '/grants/replay', {
      action_pattern: 'fs.write',
      resource_pattern: 'fs:/workspace/**',
    });
    expect(out.body.basis).toBe('action_and_resource');
  });
});
