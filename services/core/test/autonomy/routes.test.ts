/**
 * ------------------------------------------------------------------
 *  Title    |  R1: the autonomy and Auto review routes
 *  Ref      |  spec R1 §5 · docs/api.md
 * ------------------------------------------------------------------
 *  Purpose  |  A thread's tier and why; setting and clearing a tier
 *           |  for every private notebook, a notebook and a thread;
 *           |  Auto review's chain, thresholds (stricter only) and cap;
 *           |  your rules (never allow, previewed, a broad one needs a
 *           |  yes); every change needs the person.
 * ------------------------------------------------------------------
 */

import { type AutonomySettings, DEFAULT_AUTO_REVIEW } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import { AutoReviewSettings, autonomyRoutes } from '../../src/permissions/autonomy-routes';
import { Autonomy, MemoryTierRows } from '../../src/permissions/tiers';
import { MemorySettings } from '../../src/settings';
import { ownerMiddleware } from '../support/ownerAction';

async function app(owner = true) {
  const autonomy = new Autonomy({ rows: new MemoryTierRows() });
  await autonomy.load('balanced');
  const review = new AutoReviewSettings(new MemorySettings());
  await review.load();
  const a = new Hono<AppEnv>();
  if (owner) a.use('*', ownerMiddleware);
  a.onError(errorHandler);
  a.route(
    '/',
    autonomyRoutes({
      autonomy,
      review,
      privateOf: async ({ notebookId }) => notebookId === 'nbk_private',
      notebookOf: async (t) => (t === 'thr_p' ? 'nbk_private' : 'nbk_1'),
      recentDecisions: async () =>
        Array.from({ length: 40 }, (_, i) => ({
          action: 'fs.write',
          resource: `fs:/workspace/a${i}.md`,
          outcome: 'auto',
        })),
    }),
  );
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await a.request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return {
      status: res.status,
      body: (await res.json()) as Record<string, unknown> & { error?: { code: string } },
    };
  };
  return { call, autonomy };
}

describe('the tier routes', () => {
  it('says which tier a thread runs under and why, and sets and clears each scope', async () => {
    const { call } = await app();
    expect((await call('GET', '/permissions/autonomy?thread_id=thr_1')).body).toMatchObject({
      tier: 'balanced',
      scope: 'global',
      private: false,
    });
    await call('PUT', '/permissions/autonomy/private', { tier: 'manual' });
    expect((await call('GET', '/permissions/autonomy?thread_id=thr_p')).body).toMatchObject({
      tier: 'manual',
      scope: 'private',
      private: true,
    });
    await call('PUT', '/permissions/autonomy/notebooks/nbk_1', { tier: 'auto' });
    const set = await call('PUT', '/permissions/autonomy/threads/thr_1', { tier: 'manual' });
    expect(set.body as AutonomySettings).toMatchObject({
      notebooks: { nbk_1: 'auto' },
      threads: { thr_1: 'manual' },
    });
    expect((await call('GET', '/permissions/autonomy?thread_id=thr_1')).body).toMatchObject({
      tier: 'manual',
      reason: 'Manual, set for this thread',
    });
    await call('PUT', '/permissions/autonomy/threads/thr_1', { tier: null });
    expect((await call('GET', '/permissions/autonomy?thread_id=thr_1')).body).toMatchObject({
      tier: 'auto',
      scope: 'notebook',
    });
    expect((await call('GET', '/permissions/autonomy/settings')).body).toMatchObject({ threads: {} });
  });

  it('refuses an unknown tier, and a change without the person', async () => {
    const { call } = await app();
    expect((await call('PUT', '/permissions/autonomy/threads/thr_1', { tier: 'yolo' })).status).toBe(400);
    const noOwner = await app(false);
    const r = await noOwner.call('PUT', '/permissions/autonomy/threads/thr_1', { tier: 'auto' });
    expect(r.status).toBe(403);
    expect(r.body.error?.code).toBe('auth.owner_action_required');
  });
});

describe('the Auto review routes', () => {
  it('reads the built-in configuration, saves a chain and a cap, refuses a looser threshold', async () => {
    const { call } = await app();
    expect((await call('GET', '/auto/review-config')).body).toEqual(DEFAULT_AUTO_REVIEW);
    const saved = await call('PUT', '/auto/review-config', {
      chain: [{ kind: 'model', model: 'or_haiku', enabled: true }],
      caps: { manual: 5, balanced: 10, auto: 20 },
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ chain: [{ kind: 'model', model: 'or_haiku' }], caps: { auto: 20 } });
    const looser = await call('PUT', '/auto/review-config', {
      thresholds: { auto: { min_fits: 0.5, max_injection: 0.1 } },
    });
    expect(looser.status).toBe(422);
    expect(looser.body.error?.code).toBe('auto.threshold_looser');
    const odd = await call('PUT', '/auto/review-config', {
      chain: [{ kind: 'model', model: null, enabled: true }],
    });
    expect(odd.status).toBe(400);
  });

  it('previews a rule, refuses one that allows, asks before one that stops everything, then toggles and removes', async () => {
    const { call } = await app();
    const preview = await call('POST', '/auto/rules/preview', {
      rule: { effect: 'ask', action: 'shell.exec', resource: 'shell:git push*' },
    });
    expect(preview.body).toMatchObject({ total: 40, matched: 0, changed: 0, blocks_everything: false });
    const allow = await call('POST', '/auto/rules', {
      rule: { effect: 'allow', action: 'shell.exec', resource: 'shell:*' },
    });
    expect(allow.status).toBe(422);
    expect(allow.body.error?.code).toBe('auto.rule_allows');
    const broad = await call('POST', '/auto/rules', {
      rule: { effect: 'block', action: 'fs.*', resource: 'fs:/workspace/**' },
    });
    expect(broad.status).toBe(422);
    expect(broad.body.error?.code).toBe('auto.rule_too_broad');
    const ok = await call('POST', '/auto/rules', {
      rule: { effect: 'block', action: 'fs.*', resource: 'fs:/workspace/**' },
      confirm_broad: true,
    });
    expect(ok.status).toBe(201);
    const id = (ok.body.rule as { id: string }).id;
    const off = await call('PATCH', `/auto/rules/${id}`, { enabled: false });
    expect((off.body.rules as { enabled: boolean }[])[0]?.enabled).toBe(false);
    expect(((await call('DELETE', `/auto/rules/${id}`)).body.rules as unknown[]).length).toBe(0);
    expect((await call('DELETE', `/auto/rules/${id}`)).status).toBe(404);
  });
});
