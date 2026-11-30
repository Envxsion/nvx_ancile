/**
 * FR1: the free catalogue's daily check runs on the model watch's own scheduler: the first run after boot,
 * the hourly tick, and waking from sleep. Driven the way the watch is driven, with its fake clock and timers.
 */
import { describe, expect, it, vi } from 'vitest';
import { freeCatalogueJob } from '../../src/models/watch/catalogue';
import { ModelWatch } from '../../src/models/watch/service';
import { world } from '../models/watch/world';
import { freeWorld } from './world';

const HOUR = 3_600_000;

async function both() {
  const f = await freeWorld();
  const w = await world({ keys: [] });
  const watch = new ModelWatch({
    registry: w.registry,
    store: w.store,
    settings: w.settings,
    secrets: w.secrets,
    testCall: async () => ({ ok: true, detail: null }),
    now: f.clock.now,
    timers: w.timers,
    get: async () => {
      throw new Error('the watch has no provider to ask');
    },
    daily: freeCatalogueJob(f.catalogue),
  });
  return { f, w, watch };
}

describe('the daily check on the watch scheduler', () => {
  it('runs on the first tick after boot, once, and stores the offers', async () => {
    const { f, w, watch } = await both();
    watch.start();
    // The first run is a timer the watch sets for itself.
    expect(w.timers.timeouts.some((t) => t.ms === 60_000)).toBe(true);
    const first = w.timers.timeouts.find((t) => t.ms === 60_000);
    first?.fn();
    await watch.idle();
    await vi.waitFor(() => expect(f.calls).toHaveLength(2));
    expect(f.calls).toEqual(['https://openrouter.ai/api/v1/models', 'https://models.dev/api.json']);
    const report = await f.catalogue.report();
    expect(report.offers.length).toBeGreaterThan(10);
    expect(report.check.ok).toBe(true);
    watch.stop();
  });

  it('does not ask again within the day, and asks again after it', async () => {
    const { f, watch } = await both();
    await watch.tick();
    expect(f.calls).toHaveLength(2);
    f.clock.advance(HOUR);
    await watch.tick();
    f.clock.advance(10 * HOUR);
    await watch.tick();
    expect(f.calls).toHaveLength(2);
    f.clock.advance(14 * HOUR);
    await watch.tick();
    expect(f.calls).toHaveLength(4);
  });

  it('checks when the computer wakes after the day has passed', async () => {
    const { f, watch } = await both();
    await watch.tick();
    f.clock.advance(30 * HOUR);
    await watch.onWake();
    expect(f.calls).toHaveLength(4);
  });

  it('after a failure asks again in an hour, then two, then four', async () => {
    const { f, watch } = await both();
    f.answers.openrouterFails = 503;
    await watch.tick();
    const asked = () => f.calls.filter((u) => u.includes('openrouter')).length;
    expect(asked()).toBe(1);
    f.clock.advance(30 * 60_000);
    await watch.tick();
    expect(asked()).toBe(1);
    f.clock.advance(31 * 60_000);
    await watch.tick();
    expect(asked()).toBe(2);
    // The second failure waits two hours.
    f.clock.advance(HOUR + 60_000);
    await watch.tick();
    expect(asked()).toBe(2);
    f.clock.advance(HOUR);
    await watch.tick();
    expect(asked()).toBe(3);
    // And it recovers: a good answer puts it back on the daily rhythm.
    f.answers.openrouterFails = null;
    f.clock.advance(5 * HOUR);
    await watch.tick();
    expect(asked()).toBe(4);
    f.clock.advance(5 * HOUR);
    await watch.tick();
    expect(asked()).toBe(4);
  });

  it('sends nothing while the person has the check off', async () => {
    const { f, watch } = await both();
    await f.catalogue.setCheck(false);
    await watch.tick();
    f.clock.advance(48 * HOUR);
    await watch.tick();
    expect(f.calls).toEqual([]);
    await f.catalogue.setCheck(true);
    await watch.tick();
    expect(f.calls).toHaveLength(2);
  });

  it('stays silent in the test profile and in a live test run, whatever the setting says', async () => {
    const { f, watch } = await both();
    f.blocked = true;
    await watch.tick();
    f.clock.advance(48 * HOUR);
    await watch.tick();
    expect(f.calls).toEqual([]);
    const r = await f.call('GET', '/free/offers');
    expect(r.body.settings.check).toBe(false);
    const now = await f.call('POST', '/free/check', {});
    expect(now.status).toBe(409);
    expect(now.body.error.code).toBe('free.check_off');
    f.blocked = false;
    await watch.tick();
    expect(f.calls).toHaveLength(2);
  });

  it('never lets the free check stop the watch', async () => {
    const f = await freeWorld();
    const w = await world({ keys: [] });
    let ran = 0;
    const watch = new ModelWatch({
      registry: w.registry,
      store: w.store,
      settings: w.settings,
      secrets: w.secrets,
      testCall: async () => ({ ok: true, detail: null }),
      now: f.clock.now,
      timers: w.timers,
      get: async () => {
        throw new Error('no');
      },
      daily: {
        run: async () => {
          ran++;
          throw new Error('the catalogue broke');
        },
      },
    });
    await watch.tick();
    await watch.tick();
    expect(ran).toBe(2);
  });
});
