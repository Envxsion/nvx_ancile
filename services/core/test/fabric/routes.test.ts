/**
 * PS1: /fabric reads every source and saves your order and limits; a bad order is refused in words.
 */
import { FabricSnapshot } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { fabricRoutes } from '../../src/fabric/routes';
import { errorHandler } from '../../src/obs/errors';
import { claudeOrder, world } from './world';

async function app() {
  const w = await world();
  const a = new Hono<AppEnv>();
  a.onError(errorHandler);
  a.route('/', fabricRoutes({ fabric: w.fabric }));
  return { a, ...w };
}

const put = (a: Hono<AppEnv>, family: string, body: unknown) =>
  a.request(`/fabric/orders/${family}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('/fabric', () => {
  it('reads the fabric in the shape the contract says', async () => {
    const { a } = await app();
    const res = await a.request('/fabric');
    expect(res.status).toBe(200);
    const snap = FabricSnapshot.parse(await res.json());
    expect(snap.sources.length).toBeGreaterThan(3);
    expect(snap.health.lines.map((l) => l.kind)).toEqual(
      expect.arrayContaining(['plans', 'credits', 'local', 'nodes']),
    );
  });

  it('saves an order with limits, and the next pick follows it', async () => {
    const { a, registry } = await app();
    const { family: _f, ...body } = claudeOrder({
      limits: { 'claude.plan': { kind: 'percent', window: 'week', percent: 80 } },
    });
    // With the included credit set up, the Anthropic key pays from it: there is no separate key source.
    body.entries = [body.entries[1], body.entries[0], body.entries[3]] as typeof body.entries;
    const res = await put(a, 'anthropic', body);
    expect(res.status).toBe(200);
    const snap = FabricSnapshot.parse(await res.json());
    expect(snap.orders.find((o) => o.family === 'anthropic')).toMatchObject({
      saved: true,
      entries: [{ source: 'claude.credit' }, { source: 'claude.plan' }, { source: 'openrouter' }],
    });
    expect(registry.sourceOf(registry.chain('chat.default')[0]?.id ?? '')).toBe('claude.credit');
    // Cleared, the suggested order is back and routing is as before.
    await a.request('/fabric/orders/anthropic', { method: 'DELETE' });
    expect(registry.chain('chat.default')[0]?.id).toBe('claude-code/sonnet');
  });

  it('refuses an order that names a source twice, none on, or one that does not exist', async () => {
    const { a } = await app();
    const twice = await put(a, 'anthropic', {
      entries: [
        { source: 'claude.plan', limit: { kind: 'none' }, on: true },
        { source: 'claude.plan', limit: { kind: 'none' }, on: true },
      ],
      when_all_out: 'ask',
    });
    expect(twice.status).toBe(422);
    expect(((await twice.json()) as { error: { code: string } }).error.code).toBe('fabric.order_invalid');
    const ghost = await put(a, 'anthropic', {
      entries: [{ source: 'key.nobody', limit: { kind: 'none' }, on: true }],
      when_all_out: 'ask',
    });
    expect(((await ghost.json()) as { error: { code: string } }).error.code).toBe('fabric.unknown_source');
    const badLimit = await put(a, 'anthropic', {
      entries: [
        { source: 'claude.plan', limit: { kind: 'percent', window: 'week', percent: 140 }, on: true },
      ],
      when_all_out: 'ask',
    });
    expect(badLimit.status).toBe(400);
    expect((await put(a, 'Bad Family', { entries: [], when_all_out: 'ask' })).status).toBe(422);
  });
});
