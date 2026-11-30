/**
 * Settings documents: the same behaviour on the in-memory stores and on Postgres
 * (core.settings for the documents, core.ui_state for the older copy), including the
 * values JSON has to carry: null ("Until closed"), a list, a map and text.
 */
import { Preferences } from '@nvx/contracts';
import { beforeEach, expect, it } from 'vitest';
import { MemorySettingsHistory } from '../../src/preferences/history';
import { SettingsService } from '../../src/preferences/service';
import { MemorySettings, PgSettings, type SettingsStore } from '../../src/settings';
import { MemoryStateStore, PgStateStore, type StateStore } from '../../src/state/routes';
import { eachBackend } from '../support/stores';

eachBackend('settings documents', (backend) => {
  let settings: SettingsStore;
  let state: StateStore;
  let svc: SettingsService;
  let n = 0;

  beforeEach(async () => {
    const b = backend();
    if (b.sql) {
      await b.sql`delete from core.settings where key like 'prefs.doc.%'`;
      await b.sql`delete from core.ui_state where user_id = ${b.owner.userId} and key = 'prefs'`;
    }
    settings = b.sql ? new PgSettings(b.sql) : new MemorySettings();
    state = b.sql ? new PgStateStore(b.sql, b.owner.userId) : new MemoryStateStore();
    svc = new SettingsService({
      settings,
      state,
      history: new MemorySettingsHistory(),
      publish: () => undefined,
      newId: () => `chg_${Date.now().toString(36)}${++n}`,
    });
  });

  const you = { cookie: true };
  const change = (path: string, to: unknown) => ({
    client_id: `w${++n}`,
    path,
    to,
    author: { kind: 'you' as const },
    via: 'settings',
    undoes: null,
    temporary: false,
  });

  it('seeds from the older copy once, then keeps its own', async () => {
    await state.putUi('prefs', {
      prefs: Preferences.parse({ reading: { size: 17 }, notifications: { durationMs: null } }),
      changedAt: 1,
    });
    const doc = await svc.get('everywhere');
    expect(doc.values['reading.size']).toBe(17);
    expect(doc.values['notifications.durationMs']).toBeNull();
    expect((await svc.get('everywhere')).rev).toBe(0);
  });

  it('carries null, a list, a map and text through a write, an undo and a restore', async () => {
    const at0 = new Date(Date.now() - 1000).toISOString();
    await svc.get('everywhere');
    const writes: [string, unknown][] = [
      ['notifications.durationMs', null],
      ['composer.snippets', [{ trigger: ';sig', text: 'Best, Sam' }]],
      ['keyboard.overrides', { 'palette.open': 'mod+k' }],
      ['reading.size', 17],
    ];
    const ids: string[] = [];
    for (const [path, to] of writes) {
      const r = await svc.put('everywhere', { values: {}, changes: [change(path, to)] }, you);
      ids.push(r.changes[0]?.id as string);
    }
    const doc = await svc.get('everywhere');
    expect(doc.rev).toBe(4);
    expect(doc.values['notifications.durationMs']).toBeNull();
    expect(doc.values['composer.snippets']).toEqual([{ trigger: ';sig', text: 'Best, Sam' }]);
    expect(doc.values['keyboard.overrides']).toEqual({ 'palette.open': 'mod+k' });
    const undone = await svc.undo(ids[0] as string, you);
    expect(undone.doc?.values['notifications.durationMs']).toBe(5000);
    expect(await svc.get('device')).toMatchObject({ scope: 'device', rev: 0 });
    // The older copy follows, as the desktop shell reads it.
    const mirrored = (await state.getUi('prefs')) as { prefs: unknown };
    expect(Preferences.parse(mirrored.prefs).notifications.durationMs).toBe(5000);
    expect(Preferences.parse(mirrored.prefs).reading.size).toBe(17);
    // Nothing is older than the first write, so there is nothing to go back to.
    await expect(svc.restore(at0, you)).rejects.toMatchObject({ code: 'settings.nothing_that_old' });
  });

  it('keeps one device’s mirror apart from another’s', async () => {
    await svc.put('device', { values: {}, device: 'a', changes: [change('appearance.zoom', 1.25)] }, you);
    expect((await svc.get('device', { device: 'a' })).values['appearance.zoom']).toBe(1.25);
    expect((await svc.get('device', { device: 'b' })).values['appearance.zoom']).toBe(1);
  });
});
