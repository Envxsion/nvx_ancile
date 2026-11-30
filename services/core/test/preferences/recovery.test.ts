/**
 * ------------------------------------------------------------------
 *  Title    |  Settings recovery tests
 *  Ref      |  ST1 §5.4, §5.8, §11 (spec ST1) · ST1c
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A corrupt settings document loads the last good copy
 *           |  and says so; the difference can be shown without a
 *           |  content value; a queued change meets a newer one as a
 *           |  conflict, and applies once.
 *  How      |  The service on in-memory stores with a fake clock.
 * ------------------------------------------------------------------
 */
import type { ChangeInput } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { MemorySettingsHistory } from '../../src/preferences/history';
import { SettingsService } from '../../src/preferences/service';
import { MemorySettings } from '../../src/settings';
import { MemoryStateStore } from '../../src/state/routes';

const T0 = Date.parse('2026-10-31T10:00:00.000Z');
const YOU = { cookie: true };

function make() {
  const settings = new MemorySettings();
  let t = T0;
  let n = 0;
  const svc = new SettingsService({
    settings,
    state: new MemoryStateStore(),
    history: new MemorySettingsHistory(),
    publish: async () => undefined,
    now: () => new Date(t).toISOString(),
    newId: () => `chg_${String(++n).padStart(4, '0')}`,
    clock: () => t,
  });
  return {
    svc,
    settings,
    tick: (ms = 60_000) => {
      t += ms;
    },
    at: (offset = 0) => new Date(t + offset).toISOString(),
  };
}

let k = 0;
const change = (path: string, to: unknown, extra: Partial<ChangeInput> = {}) =>
  ({
    client_id: `q_${++k}`,
    path,
    to,
    author: { kind: 'you' },
    via: 'settings',
    undoes: null,
    temporary: false,
    queued: false,
    ...extra,
  }) as ChangeInput;

describe('a document that fails to load', () => {
  it('loads the last good copy at once, says which, and keeps the damaged text for the difference', async () => {
    const m = make();
    await m.svc.put('everywhere', { values: {}, changes: [change('reading.size', 17)] }, YOU);
    m.tick();
    await m.svc.put('everywhere', { values: {}, changes: [change('reading.size', 18)] }, YOU);
    const good = await m.svc.get('everywhere');
    m.tick();
    // Hand-edited into something the setting does not accept.
    await m.settings.set('prefs.doc.everywhere', {
      rev: good.rev,
      at: good.at,
      values: { ...good.values, 'reading.size': 'huge' },
    });
    const doc = await m.svc.get('everywhere');
    expect(doc.values['reading.size']).toBe(18);
    expect(doc.rev).toBeGreaterThan(good.rev);
    expect(doc.recovered?.copy_at).toBe(good.at);
    expect(doc.recovered?.reason).toContain('reading.size');
    expect(doc.recovered?.reason).not.toContain('huge');

    const diff = await m.svc.recoveryDiff('everywhere');
    expect(diff.rows).toEqual([expect.objectContaining({ path: 'reading.size', damaged: 'huge', kept: 18 })]);
    // It loads cleanly afterwards, and the notice stays until it is dismissed.
    expect((await m.svc.recoveryStatus()).notices).toHaveLength(1);
    await m.svc.dismissRecovery('everywhere');
    expect((await m.svc.get('everywhere')).recovered).toBeUndefined();
  });

  it('copes with a file that is not a document at all, and with a wrong shape', async () => {
    const m = make();
    await m.svc.put('everywhere', { values: {}, changes: [change('reading.size', 16)] }, YOU);
    await m.settings.set('prefs.doc.everywhere', 'not json at all');
    const doc = await m.svc.get('everywhere');
    expect(doc.values['reading.size']).toBe(16);
    expect((await m.svc.recoveryDiff('everywhere')).rows[0]?.path).toBe('(the whole file)');
  });
});

describe('a change queued while Core was away', () => {
  it('applies once, in order, however many times it is sent', async () => {
    const m = make();
    const a = change('reading.size', 17, { queued: true, from: 15.5, at: m.at() });
    m.tick(1000);
    const b = change('reading.size', 18, { queued: true, from: 17, at: m.at() });
    const first = await m.svc.put('everywhere', { values: {}, changes: [a, b] }, YOU);
    expect(first.doc.values['reading.size']).toBe(18);
    const again = await m.svc.put('everywhere', { values: {}, changes: [a, b] }, YOU);
    expect(again.doc.rev).toBe(first.doc.rev);
    expect(again.changes).toHaveLength(2);
  });

  it('is not applied over a newer value set elsewhere: it comes back as a conflict with both values', async () => {
    const m = make();
    const mine = change('reading.size', 17, { queued: true, from: 15.5, at: m.at() });
    m.tick();
    await m.svc.put(
      'everywhere',
      {
        set: { 'reading.size': 19 },
        author: { kind: 'device', name: 'Laptop A' },
        via: 'sync',
        temporary: false,
      },
      YOU,
    );
    const r = await m.svc.put('everywhere', { values: {}, changes: [mine] }, YOU);
    expect(r.doc.values['reading.size']).toBe(19);
    expect(r.conflicts).toEqual([
      expect.objectContaining({ client_id: mine.client_id, mine: 17, theirs: 19, theirs_author: 'Laptop A' }),
    ]);
    // "Keep mine": sent again as an ordinary change from what is there now.
    const kept = await m.svc.put(
      'everywhere',
      { values: {}, changes: [{ ...mine, queued: false, from: 19 }] },
      YOU,
    );
    expect(kept.doc.values['reading.size']).toBe(17);
    expect(kept.conflicts).toBeUndefined();
  });

  it('is not a conflict when nothing else changed the setting since', async () => {
    const m = make();
    await m.svc.put('everywhere', { values: {}, changes: [change('reading.size', 16)] }, YOU);
    m.tick();
    const q = change('reading.size', 18, { queued: true, from: 16, at: m.at() });
    const r = await m.svc.put('everywhere', { values: {}, changes: [q] }, YOU);
    expect(r.conflicts).toBeUndefined();
    expect(r.doc.values['reading.size']).toBe(18);
  });
});
