/**
 * ------------------------------------------------------------------
 *  Title    |  Settings service tests
 *  Ref      |  ST1 §5.2, §8, §9, §11 (spec ST1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A change is recorded with its author and can be
 *           |  undone, from every surface, for every setting in the
 *           |  four groups ST1a builds. Privacy and safety rows are
 *           |  the paired browser's alone. Content never reaches a
 *           |  list, a response or an event.
 *  How      |  The service on in-memory stores, with a fake clock and
 *           |  ids, so each test reads as a story.
 * ------------------------------------------------------------------
 */
import {
  AncileError,
  type ChangeAuthor,
  type ChangeInput,
  DEFAULT_PREFERENCES,
  entryById,
  Preferences,
  REGISTRY,
  type SettingEntry,
} from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { MemorySettingsHistory } from '../../src/preferences/history';
import { type PrefsContext, SettingsService } from '../../src/preferences/service';
import { MemorySettings } from '../../src/settings';
import { MemoryStateStore } from '../../src/state/routes';

const T0 = Date.parse('2026-10-26T10:00:00.000Z');

function make(opts: { publishFails?: boolean; mirrorFails?: boolean } = {}) {
  const settings = new MemorySettings();
  const state = new MemoryStateStore();
  if (opts.mirrorFails)
    state.putUi = async () => {
      throw new Error('ui_state is down');
    };
  const history = new MemorySettingsHistory();
  const events: Record<string, unknown>[] = [];
  let t = T0;
  let n = 0;
  const svc = new SettingsService({
    settings,
    state,
    history,
    publish: async (e) => {
      if (opts.publishFails) throw new Error('the bus is down');
      events.push(e);
    },
    now: () => new Date(t).toISOString(),
    newId: () => `chg_${String(++n).padStart(4, '0')}`,
    clock: () => t,
  });
  return {
    svc,
    settings,
    state,
    history,
    events,
    tick: (ms = 60_000) => {
      t += ms;
    },
    at: () => new Date(t).toISOString(),
  };
}

const YOU: PrefsContext = { cookie: true };
const KEY_ONLY: PrefsContext = { cookie: false };

let clientCount = 0;
const change = (path: string, to: unknown, extra: Partial<ChangeInput> = {}): ChangeInput =>
  ({
    client_id: `c_${++clientCount}`,
    path,
    to,
    author: { kind: 'you' },
    via: 'settings',
    undoes: null,
    temporary: false,
    ...extra,
  }) as ChangeInput;

const put = (m: ReturnType<typeof make>, scope: string, changes: ChangeInput[], ctx: PrefsContext = YOU) =>
  m.svc.put(scope, { values: {}, changes }, ctx);

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AncileError) return e.code;
    throw e;
  }
  return 'no error';
}

describe('documents', () => {
  it('seeds the everywhere document once from ui_state prefs, without a device value', async () => {
    const m = make();
    const prefs = Preferences.parse({
      reading: { size: 17 },
      appearance: { zoom: 1.3 },
      keyboard: { overrides: { 'palette.open': 'mod+k' } },
      layout: { status: { clock: true } },
    });
    await m.state.putUi('prefs', { prefs, changedAt: 5 });
    const doc = await m.svc.get('everywhere');
    expect(doc.rev).toBe(0);
    expect(doc.values['reading.size']).toBe(17);
    expect(doc.values['keyboard.overrides']).toEqual({ 'palette.open': 'mod+k' });
    expect(doc.values['layout.status.clock']).toBe(true);
    expect(doc.values).not.toHaveProperty('appearance.zoom');
    expect(doc.values).not.toHaveProperty('layout.railWidth');
    // ST1e: the one word became World; an older file with none is Day and night.
    expect(doc.values['appearance.world']).toBe('schedule');
    // Seeded once: the older copy changing afterwards is not read again.
    await m.state.putUi('prefs', { prefs: Preferences.parse({ reading: { size: 19 } }), changedAt: 6 });
    expect((await m.svc.get('everywhere')).values['reading.size']).toBe(17);
  });

  it('answers a narrower scope with an empty document, and refuses a scope that is not one', async () => {
    const m = make();
    expect(await m.svc.get('notebook:nbk_1')).toMatchObject({ scope: 'notebook:nbk_1', rev: 0, values: {} });
    expect(await code(m.svc.get('everywhere/../x'))).toBe('settings.bad_scope');
    expect(await code(m.svc.get('notebook'))).toBe('settings.bad_scope');
  });

  it('reads a setting added since the document was saved as its default', async () => {
    const m = make();
    await m.settings.set('prefs.doc.everywhere', { rev: 4, at: m.at(), values: { 'reading.size': 18 } });
    const doc = await m.svc.get('everywhere');
    expect(doc.rev).toBe(4);
    expect(doc.values['reading.size']).toBe(18);
    expect(doc.values['notifications.dnd']).toBe(false);
  });

  it('uses a copy, not an error, when a document is damaged, and says no copy existed when none did', async () => {
    const m = make();
    await m.settings.set('prefs.doc.everywhere', { rev: 1 });
    const doc = await m.svc.get('everywhere');
    expect(doc.recovered).toMatchObject({ copy_at: null });
    expect(doc.rev).toBe(2);
    for (const values of [{ 'appearance.theme': 'purple' }, { 'made.up': 1 }]) {
      await m.settings.set('prefs.doc.everywhere', { rev: 1, at: m.at(), values });
      expect((await m.svc.get('everywhere')).recovered).toBeDefined();
    }
  });
});

describe('writing', () => {
  it('records a change with the old and the new value, publishes it without either, and mirrors the document', async () => {
    const m = make();
    const r = await put(m, 'everywhere', [change('reading.size', 17)]);
    expect(r.doc.rev).toBe(1);
    expect(r.doc.values['reading.size']).toBe(17);
    expect(r.changes).toHaveLength(1);
    expect(r.changes[0]).toMatchObject({
      setting: 'reading.textSize',
      path: 'reading.size',
      scope: 'everywhere',
      from: 15.5,
      to: 17,
      author: { kind: 'you' },
      via: 'settings',
      undone_by: null,
    });
    expect(m.events).toEqual([
      {
        type: 'setting.changed',
        setting: 'reading.textSize',
        scope: 'everywhere',
        change_id: 'chg_0001',
        author: 'you',
        what: 'changed',
      },
    ]);
    const mirrored = (await m.state.getUi('prefs')) as { prefs: Preferences; changedAt: number };
    expect(mirrored.prefs.reading.size).toBe(17);
    expect(mirrored.changedAt).toBe(T0);
  });

  it('keeps both when two devices changed different settings, and the later wins on the same one', async () => {
    const m = make();
    await m.svc.get('everywhere');
    // Both windows saw revision 0.
    await m.svc.put('everywhere', { values: {}, base_rev: 0, changes: [change('reading.size', 17)] }, YOU);
    m.tick();
    await m.svc.put(
      'everywhere',
      { values: {}, base_rev: 0, changes: [change('reading.codeSize', 15)] },
      YOU,
    );
    m.tick();
    const last = await m.svc.put(
      'everywhere',
      { values: {}, base_rev: 0, changes: [change('reading.size', 18)] },
      YOU,
    );
    expect(last.doc.values['reading.size']).toBe(18);
    expect(last.doc.values['reading.codeSize']).toBe(15);
    // The change that wins knows what it replaced, so Undo puts back the true previous value.
    expect(last.changes[0]).toMatchObject({ from: 17, to: 18 });
  });

  it('records a window’s change once, however many times it is sent', async () => {
    const m = make();
    const c = change('notifications.position', 'top-right');
    const first = await put(m, 'everywhere', [c]);
    const again = await put(m, 'everywhere', [c]);
    expect(again.doc.rev).toBe(first.doc.rev);
    expect(again.changes).toHaveLength(1);
    expect(again.changes[0]?.id).toBe(first.changes[0]?.id);
    expect(again.changes[0]?.client_id).toBe(c.client_id);
    expect(m.events).toHaveLength(1);
    expect((await m.svc.changes({})).changes).toHaveLength(1);
  });

  it('skips a change that leaves the value as it is', async () => {
    const m = make();
    const r = await put(m, 'everywhere', [change('reading.size', 15.5)]);
    expect(r.changes).toEqual([]);
    expect(r.doc.rev).toBe(0);
    expect(m.events).toEqual([]);
  });

  it('takes a whole document with no list of changes and records what differs as sync from you', async () => {
    const m = make();
    const r = await m.svc.put(
      'everywhere',
      { values: { 'reading.size': 16, 'reading.codeSize': 13 }, changes: [] },
      YOU,
    );
    expect(r.changes).toHaveLength(1);
    expect(r.changes[0]).toMatchObject({ path: 'reading.size', via: 'sync', author: { kind: 'you' } });
    const same = await m.svc.put('everywhere', { values: { 'reading.size': 16 }, changes: [] }, YOU);
    expect(same.changes).toEqual([]);
  });

  it('sets a thread’s own value and takes it away again with null, so the wider one applies (TX1b)', async () => {
    const m = make();
    const put = (scope: string, to: unknown) =>
      m.svc.put(
        scope,
        { set: { 'advanced.saver': to }, author: { kind: 'you' }, via: 'chip', temporary: false },
        YOU,
      );
    const set = await put('thread:thr_1', 'max');
    expect(set.doc.values['advanced.saver']).toBe('max');
    const cleared = await put('thread:thr_1', null);
    expect(Object.hasOwn(cleared.doc.values, 'advanced.saver')).toBe(false);
    expect(cleared.changes[0]).toMatchObject({ from: 'max', to: null, via: 'chip' });
    // Clearing what was never set changes nothing and records nothing.
    expect((await put('thread:thr_1', null)).changes).toEqual([]);
    // A null is no value for the wider scope, and a wrong value is still refused.
    await expect(put('everywhere', null)).rejects.toMatchObject({ code: 'settings.invalid_value' });
    await expect(put('thread:thr_1', 'huge')).rejects.toMatchObject({ code: 'settings.invalid_value' });
  });

  it('lets an agent or an extension set a normal row, and says who did', async () => {
    const m = make();
    const r = await m.svc.put(
      'everywhere',
      {
        set: { 'notifications.categories.runs': 'centre' },
        author: { kind: 'agent', name: 'Inbox tidy', run: '4f2c' },
        via: 'k3',
        temporary: false,
      },
      KEY_ONLY,
    );
    expect(r.doc.values['notifications.categories.runs']).toBe('centre');
    expect(r.changes[0]).toMatchObject({
      author: { kind: 'agent', name: 'Inbox tidy', run: '4f2c' },
      via: 'k3',
      client_id: null,
      from: 'desktop',
      to: 'centre',
    });
    const e = await m.svc.put(
      'everywhere',
      {
        set: { 'reading.size': 16 },
        author: { kind: 'extension', name: 'Notes helper' },
        via: 'xp0',
        temporary: false,
      },
      KEY_ONLY,
    );
    expect(e.changes[0]?.author).toEqual({ kind: 'extension', name: 'Notes helper' });
    expect(m.events.map((x) => x.author)).toEqual(['agent', 'extension']);
  });

  it('shows an agent’s change to a reader that predates the registry (ui_state prefs)', async () => {
    const m = make();
    await m.svc.put(
      'everywhere',
      {
        set: { 'notifications.categories.sources': 'desktop', 'notifications.dnd': true },
        author: { kind: 'agent', name: 'Inbox tidy' },
        via: 'api',
        temporary: false,
      },
      KEY_ONLY,
    );
    const seen = (await m.state.getUi('prefs')) as { prefs: unknown; changedAt: number };
    const parsed = Preferences.parse(seen.prefs);
    expect(parsed.notifications.categories.sources).toBe('desktop');
    expect(parsed.notifications.dnd).toBe(true);
    // What belongs to a device is not in it.
    expect(parsed.appearance.zoom).toBe(DEFAULT_PREFERENCES.appearance.zoom);
  });

  it('refuses a privacy or safety row to everything but you, from the paired browser, and writes nothing', async () => {
    const m = make();
    const css = 'a { color: red }';
    for (const author of [
      { kind: 'agent', name: 'x' },
      { kind: 'extension', name: 'x' },
      { kind: 'automatic', name: 'Battery saver' },
      { kind: 'device', name: 'Laptop A' },
    ] as ChangeAuthor[]) {
      expect(await code(put(m, 'device', [change('advanced.css', css, { author })], YOU)), author.kind).toBe(
        'settings.not_yours',
      );
    }
    expect(await code(put(m, 'device', [change('advanced.css', css)], KEY_ONLY))).toBe('settings.not_yours');
    expect(await code(m.svc.put('device', { values: {}, changes: [], device: 'd1' }, KEY_ONLY))).toBe(
      'no error',
    );
    expect(m.events).toEqual([]);
    expect((await m.svc.changes({})).changes).toEqual([]);
    expect((await m.svc.get('device')).values['advanced.css']).toBe('');
  });

  it('refuses the whole request when one change in it is not yours to make', async () => {
    const m = make();
    const author: ChangeAuthor = { kind: 'agent', name: 'x' };
    const code1 = await code(
      m.svc.put(
        'device',
        {
          values: {},
          changes: [change('appearance.zoom', 1.2, { author }), change('advanced.css', 'a{}', { author })],
        },
        YOU,
      ),
    );
    expect(code1).toBe('settings.not_yours');
    expect((await m.svc.get('device')).values['appearance.zoom']).toBe(1);
    expect(m.events).toEqual([]);
  });

  it('lets you change a safety row from the paired browser', async () => {
    const m = make();
    const r = await put(m, 'device', [change('advanced.css', 'a { color: red }')], YOU);
    expect(r.doc.values['advanced.css']).toBe('a { color: red }');
  });

  it('records a temporary change without replacing your own choice', async () => {
    const m = make();
    await put(m, 'device', [change('advanced.performance', 'beautiful')]);
    m.tick();
    const author: ChangeAuthor = { kind: 'automatic', name: 'Battery saver', until: 'until you plug in' };
    const r = await put(m, 'device', [
      change('advanced.performance', 'performance', { author, temporary: true, via: 'automatic' }),
    ]);
    expect(r.doc.values['advanced.performance']).toBe('beautiful');
    expect(r.doc.rev).toBe(1);
    expect(r.changes[0]).toMatchObject({ temporary: true, from: 'beautiful', to: 'performance', author });
    expect(m.events.at(-1)).toMatchObject({ author: 'automatic', what: 'changed' });
    expect((await m.svc.get('device')).values['advanced.performance']).toBe('beautiful');
    const [latest] = (await m.svc.changes({})).changes;
    expect(latest?.temporary).toBe(true);
  });

  it('refuses a name it does not know, a place a setting does not live, and a value it does not take', async () => {
    const m = make();
    expect(await code(put(m, 'everywhere', [change('made.up', 1)]))).toBe('settings.unknown_setting');
    expect(await code(put(m, 'everywhere', [change('appearance.zoom', 1.2)]))).toBe('settings.wrong_scope');
    expect(await code(put(m, 'device', [change('reading.size', 17)]))).toBe('settings.wrong_scope');
    expect(await code(put(m, 'notebook:nbk_1', [change('reading.size', 17)]))).toBe('settings.wrong_scope');
    expect(await code(put(m, 'everywhere', [change('reading.size', 99)]))).toBe('settings.invalid_value');
    expect(await code(put(m, 'everywhere', [change('appearance.world', 'purple')]))).toBe(
      'settings.invalid_value',
    );
    // A schema that would swap a bad value for its default has refused it.
    expect(await code(put(m, 'everywhere', [change('reading.streaming', 'sideways')]))).toBe(
      'settings.invalid_value',
    );
    expect(
      await code(
        m.svc.put(
          'device',
          {
            set: { 'appearance.zoom': 1.1 },
            author: { kind: 'agent', name: 'x' },
            via: 'api',
            temporary: false,
          },
          KEY_ONLY,
        ),
      ),
    ).toBe('settings.wrong_scope');
    expect(m.events).toEqual([]);
  });

  it('keeps the layout toggles a window holds itself in the device document, as booleans', async () => {
    const m = make();
    const r = await put(m, 'device', [change('ui.railOpen', false, { via: 'keys' })]);
    expect(r.doc.values['ui.railOpen']).toBe(false);
    expect(r.changes[0]).toMatchObject({
      setting: 'look.sidebarShown',
      path: 'ui.railOpen',
      from: true,
      to: false,
    });
    expect(await code(put(m, 'device', [change('ui.railOpen', 'no')]))).toBe('settings.invalid_value');
    expect(await code(put(m, 'everywhere', [change('ui.railOpen', true)]))).toBe('settings.wrong_scope');
  });

  it('never fails a write because the bus or ui_state is down', async () => {
    const m = make({ publishFails: true, mirrorFails: true });
    const r = await put(m, 'everywhere', [change('reading.size', 16)]);
    expect(r.doc.values['reading.size']).toBe(16);
    expect((await m.svc.get('everywhere')).values['reading.size']).toBe(16);
  });

  it('ignores an undo a window claims for its own change, and a time in the future', async () => {
    const m = make();
    const r = await put(m, 'everywhere', [
      change('reading.size', 16, { undoes: 'chg_9999', at: '2099-01-01T00:00:00.000Z' }),
    ]);
    expect(r.changes[0]?.undoes).toBeNull();
    expect(r.changes[0]?.at).toBe(new Date(T0).toISOString());
  });
});

/* ---- undo, for every setting in the four groups ST1a builds, from every surface ---------------- */

const BUILT = ['look', 'reading', 'accessibility', 'notifications'];
const AUTHORS: ChangeAuthor[] = [
  { kind: 'you' },
  { kind: 'agent', name: 'Inbox tidy', run: '4f2c' },
  { kind: 'extension', name: 'Notes helper' },
  { kind: 'automatic', name: 'Battery saver', until: 'until you plug in' },
  { kind: 'device', name: 'Laptop A' },
];
const VIAS = ['settings', 'palette', 'titlebar', 'keys', 'tray', 'quick'];

/** A value other than the default that the row accepts. */
function otherValue(e: SettingEntry): unknown {
  const c = e.control;
  if (c.kind === 'choice')
    return c.options.find((o) => JSON.stringify(o.value) !== JSON.stringify(e.default))?.value;
  if (c.kind === 'toggle') return !e.default;
  if (c.kind === 'range') return e.default === c.max ? c.min : c.max;
  if (c.kind === 'custom' && c.id === 'snippets') return [{ trigger: ';sig', text: 'Best, Sam' }];
  if (c.kind === 'custom' && c.id === 'shortcuts') return { 'palette.open': 'mod+k' };
  if (c.kind === 'custom' && c.id === 'customCss') return 'a { color: red }';
  if (c.kind === 'custom' && c.id === 'schedule') return { by: 'times', from: 420, to: 1140 };
  if (c.kind === 'custom' && c.id === 'location') return { lat: -37.8, lon: 144.96, name: 'Melbourne' };
  // NT2: Do not disturb is a switch, or a timer and hours; a timer is another value.
  if (c.kind === 'custom' && c.id === 'dnd')
    return { on: false, until: '2030-01-01T00:00:00.000Z', schedule: null, skip: null };
  // K2a: a Keystone trigger word.
  if (c.kind === 'custom' && c.id === 'keystoneTriggers') return { tt: 'thread:thr_1' };
  // K4a: a command Keystone asks more of.
  if (c.kind === 'custom' && c.id === 'keystoneFriction') return { archive: 'hold' };
  throw new Error(`no value for ${e.id}`);
}

describe('undo', () => {
  // Look › Themes has one look per world so far, so no value differs from its default and there is nothing to undo.
  // TODO(phase-6): cover it when a second look ships.
  const rows = REGISTRY.filter((e) => e.pref && BUILT.includes(e.group) && e.id !== 'look.themes');

  it('covers every preference of the four built groups', () => {
    expect(rows.length).toBeGreaterThanOrEqual(45);
    for (const e of rows) expect(otherValue(e), e.id).not.toBeUndefined();
  });

  for (const [i, e] of rows.entries()) {
    const author = AUTHORS[i % AUTHORS.length] as ChangeAuthor;
    const via = VIAS[i % VIAS.length] as string;
    it(`puts ${e.id} back (by ${author.kind}, from ${via})`, async () => {
      const m = make();
      const scope = e.scope === 'device' ? 'device' : 'everywhere';
      // A safety row (custom CSS) is only ever changed by you.
      const who: ChangeAuthor = e.risk === 'normal' ? author : { kind: 'you' };
      const to = otherValue(e);
      const done = await put(m, scope, [change(e.pref as string, to, { author: who, via })]);
      expect(done.doc.values[e.pref as string]).toEqual(to);
      const id = done.changes[0]?.id as string;
      const undone = await m.svc.undo(id, YOU);
      expect(undone.change).toMatchObject({ undoes: id, via: 'undo', author: { kind: 'you' } });
      if (scope === 'device') {
        expect(undone.doc).toBeNull();
        expect(undone.apply).toEqual({ path: e.pref, value: e.default });
      } else {
        expect(undone.apply).toBeNull();
        expect(undone.doc?.values[e.pref as string]).toEqual(e.default);
      }
      expect((await m.svc.get(scope)).values[e.pref as string]).toEqual(e.default);
      expect(await code(m.svc.undo(id, YOU))).toBe('settings.already_undone');
      const listed = (await m.svc.changes({ setting: e.id })).changes;
      expect(listed.map((c) => c.undone_by)).toContain(undone.change.id);
    });
  }

  it('does it for every author from every surface on one setting', async () => {
    const m = make();
    for (const author of AUTHORS)
      for (const via of VIAS) {
        const before = (await m.svc.get('everywhere')).values['reading.size'];
        const r = await put(m, 'everywhere', [
          change('reading.size', before === 17 ? 18 : 17, { author, via }),
        ]);
        const u = await m.svc.undo(r.changes[0]?.id as string, KEY_ONLY);
        expect(u.doc?.values['reading.size'], `${author.kind} ${via}`).toBe(before);
      }
  });

  it('puts the true previous value back even when later changes moved it on', async () => {
    const m = make();
    const a = await put(m, 'everywhere', [change('reading.size', 14)]);
    await put(m, 'everywhere', [change('reading.size', 16)]);
    await put(m, 'everywhere', [change('reading.size', 18)]);
    const u = await m.svc.undo(a.changes[0]?.id as string, YOU);
    expect(u.doc?.values['reading.size']).toBe(15.5);
    expect(u.change).toMatchObject({ from: 18, to: 15.5 });
  });

  it('can undo an undo, and then the first change stands again', async () => {
    const m = make();
    const a = await put(m, 'everywhere', [change('reading.size', 17)]);
    const idA = a.changes[0]?.id as string;
    const u1 = await m.svc.undo(idA, YOU);
    expect((await m.svc.get('everywhere')).values['reading.size']).toBe(15.5);
    const u2 = await m.svc.undo(u1.change.id, YOU);
    expect(u2.doc?.values['reading.size']).toBe(17);
    const list = (await m.svc.changes({})).changes;
    expect(list.find((c) => c.id === idA)?.undone_by).toBeNull();
    expect(list.find((c) => c.id === u1.change.id)?.undone_by).toBe(u2.change.id);
    // The first change can be undone again.
    const u3 = await m.svc.undo(idA, YOU);
    expect(u3.doc?.values['reading.size']).toBe(15.5);
  });

  it('says a change that is not there is not there, and refuses a risky row without the browser', async () => {
    const m = make();
    expect(await code(m.svc.undo('chg_nope', YOU))).toBe('settings.change_not_found');
    const r = await put(m, 'device', [change('advanced.css', 'a{}')]);
    expect(await code(m.svc.undo(r.changes[0]?.id as string, KEY_ONLY))).toBe('settings.not_yours');
    expect((await m.svc.get('device')).values['advanced.css']).toBe('a{}');
  });

  it('reads an older window’s Effects words as the new ones (FG1)', async () => {
    const m = make();
    const r = await put(m, 'device', [change('advanced.performance', 'lite')]);
    expect(r.doc.values['advanced.performance']).toBe('performance');
    const full = await put(m, 'device', [change('advanced.performance', 'full')]);
    expect(full.doc.values['advanced.performance']).toBe('beautiful');
  });

  it('records the undo of a temporary change without touching your own value', async () => {
    const m = make();
    await put(m, 'device', [change('advanced.performance', 'beautiful')]);
    const t = await put(m, 'device', [
      change('advanced.performance', 'performance', {
        temporary: true,
        author: { kind: 'automatic', name: 'Battery saver' },
      }),
    ]);
    const u = await m.svc.undo(t.changes[0]?.id as string, YOU);
    expect(u.apply).toEqual({ path: 'advanced.performance', value: 'beautiful' });
    expect((await m.svc.get('device')).values['advanced.performance']).toBe('beautiful');
  });

  it('announces an undo on the bus without a value', async () => {
    const m = make();
    const r = await put(m, 'everywhere', [change('reading.size', 17)]);
    await m.svc.undo(r.changes[0]?.id as string, YOU);
    expect(m.events.at(-1)).toMatchObject({
      type: 'setting.changed',
      what: 'undone',
      setting: 'reading.textSize',
    });
    expect(JSON.stringify(m.events)).not.toContain('17');
  });

  it('keeps one device’s mirror apart from another’s', async () => {
    const m = make();
    await m.svc.put(
      'device',
      { values: {}, device: 'laptop', changes: [change('appearance.zoom', 1.2)] },
      YOU,
    );
    expect((await m.svc.get('device', { device: 'laptop' })).values['appearance.zoom']).toBe(1.2);
    expect((await m.svc.get('device', { device: 'desktop' })).values['appearance.zoom']).toBe(1);
  });
});

/* ---- content never leaves ------------------------------------------------------------------------ */

describe('content', () => {
  const css = 'body { background: hotpink }';
  const snippets = [{ trigger: ';addr', text: '1 Example Street, Pune' }];

  it('stays out of every list, response and event, and stays in the history for the undo', async () => {
    const m = make();
    const r1 = await put(m, 'device', [change('advanced.css', css)]);
    const r2 = await put(m, 'everywhere', [change('composer.snippets', snippets)]);
    const u = await m.svc.undo(r2.changes[0]?.id as string, YOU);
    const listed = await m.svc.changes({});
    const everything = JSON.stringify([r1.changes, r2.changes, u.change, listed, m.events]);
    expect(everything).not.toContain('hotpink');
    expect(everything).not.toContain('Example Street');
    expect(r1.changes[0]).toMatchObject({ redacted: true });
    expect(r1.changes[0]).not.toHaveProperty('from');
    expect(r1.changes[0]).not.toHaveProperty('to');
    for (const c of listed.changes) expect(c.redacted).toBe(true);
    // The history keeps the raw values, so Undo can put the old text back.
    expect(await m.history.get(r1.changes[0]?.id as string)).toMatchObject({ to: css, from: '' });
    const undoCss = await m.svc.undo(r1.changes[0]?.id as string, YOU);
    expect(undoCss.apply).toEqual({ path: 'advanced.css', value: '' });
    expect(entryById('look.customCss')?.content).toBe(true);
  });
});

/* ---- listing ----------------------------------------------------------------------------------- */

describe('the list of changes', () => {
  async function seeded() {
    const m = make();
    for (const [i, size] of [16, 17, 18, 19, 20].entries()) {
      m.tick(1000);
      await put(m, 'everywhere', [
        change(i % 2 ? 'reading.codeSize' : 'reading.size', i % 2 ? 14 + i : size, {
          author: i === 2 ? { kind: 'agent', name: 'Inbox tidy' } : { kind: 'you' },
        }),
      ]);
    }
    return m;
  }

  it('lists newest first and pages with the id of the last one', async () => {
    const m = await seeded();
    const p1 = await m.svc.changes({ limit: 2 });
    expect(p1.changes.map((c) => c.id)).toEqual(['chg_0005', 'chg_0004']);
    expect(p1.next).toBe('chg_0004');
    const p2 = await m.svc.changes({ limit: 2, before: p1.next as string });
    expect(p2.changes.map((c) => c.id)).toEqual(['chg_0003', 'chg_0002']);
    const p3 = await m.svc.changes({ limit: 2, before: p2.next as string });
    expect(p3.changes.map((c) => c.id)).toEqual(['chg_0001']);
    expect(p3.next).toBeNull();
    expect((await m.svc.changes({ before: 'chg_unknown' })).changes).toEqual([]);
  });

  it('filters by author and by setting, and keeps the limit sensible', async () => {
    const m = await seeded();
    expect((await m.svc.changes({ author: 'agent' })).changes.map((c) => c.id)).toEqual(['chg_0003']);
    expect((await m.svc.changes({ setting: 'reading.codeSize' })).changes).toHaveLength(2);
    expect((await m.svc.changes({ limit: 0 })).changes).toHaveLength(5);
    expect((await m.svc.changes({ limit: 100000 })).changes).toHaveLength(5);
  });
});

/* ---- go back to how it was ----------------------------------------------------------------------- */

describe('restore', () => {
  it('brings the document back to how it was at a time, as changes you can undo', async () => {
    const m = make();
    await put(m, 'everywhere', [change('reading.size', 16)]);
    m.tick();
    const t1 = m.at();
    m.tick();
    await put(m, 'everywhere', [change('reading.size', 18), change('reading.codeSize', 15)]);
    m.tick();
    const r = await m.svc.restore(t1, YOU);
    expect(r.doc.values['reading.size']).toBe(16);
    expect(r.doc.values['reading.codeSize']).toBe(13);
    expect(r.changes.map((c) => c.path).sort()).toEqual(['reading.codeSize', 'reading.size']);
    for (const c of r.changes) expect(c).toMatchObject({ via: 'restore', author: { kind: 'you' } });
    expect(m.events.at(-1)).toMatchObject({ what: 'restored' });
    const u = await m.svc.undo(r.changes.find((c) => c.path === 'reading.size')?.id as string, YOU);
    expect(u.doc?.values['reading.size']).toBe(18);
    expect((await m.state.getUi('prefs')) as { prefs: Preferences }).toMatchObject({
      prefs: { reading: { size: 18, codeSize: 13 } },
    });
  });

  it('records that custom CSS changed without ever holding the CSS, and says it cannot undo it', async () => {
    const m = make();
    // The window sends no value for a device content row: custom CSS never goes to Core.
    const sent = change('advanced.css', undefined, { via: 'settings' });
    const r = await put(m, 'device', [sent]);
    expect(r.changes).toHaveLength(1);
    expect(r.changes[0]).toMatchObject({ setting: 'look.customCss', redacted: true, scope: 'device' });
    expect(JSON.stringify([r, m.events, await m.history.list({ limit: 10 })])).not.toContain('color');
    expect(r.doc.values['advanced.css']).toBe('');
    // A value that is not withheld is still checked: custom CSS must be text.
    expect(await code(put(m, 'device', [change('advanced.css', 42)]))).toBe('settings.invalid_value');
    // Core has nothing to put back, so the browser that made the change undoes it.
    expect(await code(m.svc.undo(r.changes[0]?.id as string, YOU))).toBe('settings.value_withheld');
  });

  it('says there is nothing that old, does nothing when nothing differs, and refuses a bad time', async () => {
    const m = make();
    const early = m.at();
    m.tick();
    await put(m, 'everywhere', [change('reading.size', 16)]);
    expect(await code(m.svc.restore(early, YOU))).toBe('settings.nothing_that_old');
    m.tick();
    const same = await m.svc.restore(m.at(), YOU);
    expect(same.changes).toEqual([]);
    expect(await code(m.svc.restore('yesterday-ish', YOU))).toBe('settings.invalid_value');
  });
});
