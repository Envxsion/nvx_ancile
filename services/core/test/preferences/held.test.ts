/**
 * ------------------------------------------------------------------
 *  Title    |  Held settings: recording and Undo
 *  Ref      |  ST1 §5.2, §8, §12 (ST1b) (spec ST1)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Every held row has an adapter and a route that is
 *           |  watched. A change to one is recorded once, with who
 *           |  made it and from where, and only when it took effect.
 *           |  Undo puts the old value back through the module's own
 *           |  method, honours who may change the row, and refuses
 *           |  rather than skip a check the module makes.
 *  How      |  The real request guard, recorder and settings routes
 *           |  over stand-ins for the modules (support/held.ts), with
 *           |  the real privacy policy, model defaults, update channel
 *           |  and permission-preset routes mounted.
 * ------------------------------------------------------------------
 */
import { AncileError, type ChangeAuthor, entryById, REGISTRY } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../../src/app';
import { HELD_ROUTES, HeldSettings, heldAdapters } from '../../src/preferences/held';
import { SettingsService } from '../../src/preferences/service';
import { MemorySettings } from '../../src/settings';
import { MemoryStateStore } from '../../src/state/routes';
import { heldApp, inertHeldDeps } from '../support/held';
import { BROWSER, SCRIPT } from '../support/local';

const HELD = REGISTRY.filter((e) => e.held);
const YOU: ChangeAuthor = { kind: 'you' };

const policy = (...caps: string[]) => ({
  policy: Object.fromEntries(caps.map((c) => [c, { allowed_in_private: true }])),
});
const errorOf = (body: unknown) => (body as { error: { code: string } }).error.code;

describe('every held row', () => {
  it('has an adapter, and a route that is watched', () => {
    const held = new HeldSettings(heldAdapters(inertHeldDeps()));
    expect(HELD.length).toBeGreaterThanOrEqual(21);
    for (const e of HELD) {
      expect(held.has(e.id), `${e.id} has an adapter`).toBe(true);
      expect(
        HELD_ROUTES.some((r) => r.rows.includes(e.id)),
        `${e.id} is written by a watched route`,
      ).toBe(true);
    }
    // Nothing is watched that the registry does not hold.
    for (const r of HELD_ROUTES) for (const id of r.rows) expect(entryById(id)?.held, id).toBe(true);
    for (const id of held.ids()) expect(entryById(id)?.held, id).toBe(true);
  });

  it('reads the registry default before anything has been set', async () => {
    const held = new HeldSettings(heldAdapters(inertHeldDeps()));
    for (const e of HELD) expect(await held.read(e.id), e.id).toEqual(e.default);
  });

  it('takes each value its control offers and no other, and reads it back', async () => {
    const held = new HeldSettings(heldAdapters(inertHeldDeps()));
    for (const e of HELD) {
      const offered =
        e.control.kind === 'toggle'
          ? [true, false]
          : e.control.kind === 'choice'
            ? e.control.options.map((o) => o.value)
            : // SK1: a job's model is one choice string the job takes (a tier or model, or a route).
              e.id === 'models.job.triage' || e.id === 'models.job.web'
              ? ['auto', 'route:google']
              : e.control.kind === 'custom' && e.control.id === 'jobModel'
                ? ['auto', 'tier:fast', 'model:box/haiku']
                : [];
      expect(offered.length, e.id).toBeGreaterThan(0);
      for (const v of offered) {
        expect(held.accepts(e.id, v), `${e.id} accepts ${String(v)}`).toBe(true);
        await held.write(e.id, v, YOU);
        expect(await held.read(e.id), `${e.id} reads back ${String(v)}`).toEqual(v);
      }
      expect(held.accepts(e.id, 'sideways'), `${e.id} refuses a stray word`).toBe(false);
      expect(held.accepts(e.id, undefined), e.id).toBe(false);
    }
  });

  it('keeps what a row does not own: the credit days and the saved OCR language stay', async () => {
    const fakes = inertHeldDeps();
    const held = new HeldSettings(heldAdapters(fakes));
    fakes.state.credit = { spend_credit_first: false, last_days: 12 };
    await held.write('models.creditFirst', true, YOU);
    expect(fakes.state.credit).toEqual({ spend_credit_first: true, last_days: 12 });
    await held.write('knowledge.ocr', true, YOU);
    expect(fakes.state.ocr).toEqual({ enabled: true, language: 'deu' });
  });
});

describe('the recorder', () => {
  it('records one change per row that changed, with who, where and both values', async () => {
    const { call, changes, events } = heldApp();
    const put = await call('PUT', '/privacy/policy', policy('decisions_off_machine', 'passive_memory'));
    expect(put.status).toBe(200);
    const list = await changes();
    expect(list).toHaveLength(2);
    expect(list.map((c) => c.setting).sort()).toEqual(['privacy.privateHelper', 'privacy.privatePassive']);
    for (const c of list)
      expect(c).toMatchObject({
        path: null,
        scope: 'everywhere',
        author: { kind: 'you' },
        via: 'settings',
        from: false,
        to: true,
        redacted: false,
        undoes: null,
        undone_by: null,
      });
    // The bus hears of each, and is told no value.
    expect(events).toHaveLength(2);
    for (const e of events) {
      expect(Object.keys(e).sort()).toEqual(['author', 'change_id', 'scope', 'setting', 'type', 'what']);
      expect(e).toMatchObject({
        type: 'setting.changed',
        scope: 'everywhere',
        author: 'you',
        what: 'changed',
      });
    }
  });

  it('records nothing for a row the request left as it was, and nothing for a row it did not name', async () => {
    const { call, changes } = heldApp();
    await call('PUT', '/privacy/policy', policy('factcheck_web'));
    expect(await changes()).toHaveLength(1);
    // The same again changes nothing.
    await call('PUT', '/privacy/policy', policy('factcheck_web'));
    expect(await changes()).toHaveLength(1);
    // Another row of the same route is untouched, so it has no change of its own.
    expect((await changes()).map((c) => c.setting)).toEqual(['privacy.privateWeb']);
    // Saying the old value for a row that has it is not a change either.
    await call('PUT', '/privacy/policy', { policy: { passive_memory: { allowed_in_private: false } } });
    expect(await changes()).toHaveLength(1);
  });

  it('records nothing when the answer is a refusal or an error', async () => {
    const { call, changes, fakes } = heldApp({
      routes: (f) => [
        new Hono<AppEnv>().put('/lab/settings', async (c) => {
          // A handler that moved the value and then failed: the change did not stand, so none is recorded.
          await f.labFormat.set(true);
          return c.json({ error: 'boom' }, 500);
        }),
      ],
    });
    // 400: a body the route cannot read.
    expect((await call('PUT', '/models/defaults', { effort: 'maximum' })).status).toBe(400);
    // 402: the Beta channel is Pro's.
    fakes.state.canBeta = false;
    const beta = await call('PUT', '/system/updates', { channel: 'beta' });
    expect(beta.status).toBe(402);
    // 500.
    expect((await call('PUT', '/lab/settings', {})).status).toBe(500);
    expect(await changes()).toEqual([]);
  });

  it('names the author by the cookie: you from the paired browser, an agent called "a script" otherwise', async () => {
    const { call, changes } = heldApp();
    await call('PUT', '/system/updates', { channel: 'beta' }, SCRIPT);
    await call('PUT', '/system/updates', { channel: 'stable' }, BROWSER);
    const [browser, script] = await changes();
    expect(script).toMatchObject({
      setting: 'computer.updateChannel',
      author: { kind: 'agent', name: 'a script' },
      via: 'api',
      from: 'stable',
      to: 'beta',
    });
    expect(browser).toMatchObject({
      setting: 'computer.updateChannel',
      author: { kind: 'you' },
      via: 'settings',
      from: 'beta',
      to: 'stable',
    });
  });

  it('takes the surface from x-ancile-via when it is short and plain, and ignores anything else', async () => {
    const { call, changes } = heldApp();
    const via = (v: string) => ({ 'x-ancile-via': v });
    await call('PUT', '/system/updates', { channel: 'beta' }, BROWSER, via('command palette'));
    await call('PUT', '/system/updates', { channel: 'stable' }, BROWSER, via('x'.repeat(61)));
    await call('PUT', '/system/updates', { channel: 'beta' }, SCRIPT, via('<script>alert(1)</script>'));
    await call('PUT', '/system/updates', { channel: 'stable' }, SCRIPT, via('keystone'));
    await call('PUT', '/system/updates', { channel: 'beta' }, BROWSER, via('   '));
    expect((await changes()).map((c) => c.via)).toEqual([
      'settings',
      'keystone',
      'api',
      'settings',
      'command palette',
    ]);
  });

  it('never fails the request when it cannot record or cannot read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const a = heldApp();
    vi.spyOn(a.service, 'recordHeld').mockRejectedValue(new Error('the history is full'));
    const put = await a.call('PUT', '/models/defaults', { effort: 'low' });
    expect(put.status).toBe(200);
    expect((await a.fakes.defaultsStore.get()).effort).toBe('low');
    expect(await a.changes()).toEqual([]);

    // A module that cannot be read before the request: the route still does its work.
    let broken = false;
    const b = heldApp({
      over: {
        updates: {
          get: async () => {
            if (broken) throw new Error('the settings store is down');
            return 'stable';
          },
          set: async () => undefined,
        },
      },
    });
    broken = true;
    const res = await b.call('PUT', '/models/defaults', { thinking: true });
    expect(res.status).toBe(200);
    // The row that could be read was still recorded.
    expect((await b.changes()).map((c) => c.setting)).toEqual(['models.thinkingDefault']);
    warn.mockRestore();
  });

  it('records no move whose value is the same, nor a row that is not held', async () => {
    const { service, changes } = heldApp();
    const who = { author: YOU, via: 'settings' };
    expect(await service.recordHeld([{ setting: 'privacy.privateWeb', from: true, to: true }], who)).toEqual(
      [],
    );
    expect(await service.recordHeld([{ setting: 'effort', from: null, to: null }], who)).toEqual([]);
    // A preference row lives in a document and is recorded by the document's own write.
    expect(await service.recordHeld([{ setting: 'look.world', from: 'light', to: 'dark' }], who)).toEqual([]);
    expect(await changes()).toEqual([]);
  });

  it('lists a change with no path, and filters by row', async () => {
    const { call, changes } = heldApp();
    await call('PUT', '/models/defaults', { effort: 'high', thinking: true });
    await call('PUT', '/system/updates', { channel: 'beta' });
    expect(await changes()).toHaveLength(3);
    const one = await changes('?setting=models.thinkingDefault');
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ path: null, scope: 'everywhere', from: false, to: true });
    expect(await changes('?author=agent')).toHaveLength(0);
  });
});

describe('Undo of a held change', () => {
  it('puts the old value back through the module, records the undo and tells the bus', async () => {
    const { call, changes, events, fakes } = heldApp();
    await call('PUT', '/models/defaults', { effort: 'high' });
    const [original] = await changes();
    const undone = await call<{ change: { id: string; undoes: string }; doc: unknown; apply: unknown }>(
      'POST',
      `/settings/changes/${original?.id}/undo`,
    );
    expect(undone.status).toBe(200);
    expect(undone.body.doc).toBeNull();
    expect(undone.body.apply).toBeNull();
    expect((await fakes.defaultsStore.get()).effort).toBeNull();

    const [undo, was] = await changes();
    expect(undo).toMatchObject({
      setting: 'models.effortDefault',
      path: null,
      author: { kind: 'you' },
      via: 'undo',
      from: 'high',
      to: null,
      undoes: original?.id,
    });
    expect(was?.undone_by).toBe(undo?.id);
    expect(events.at(-1)).toMatchObject({ type: 'setting.changed', what: 'undone', change_id: undo?.id });
  });

  it('can be undone in turn, and the original stands again', async () => {
    const { call, changes, fakes } = heldApp();
    await call('PUT', '/models/defaults', { thinking: true });
    const [original] = await changes();
    await call('POST', `/settings/changes/${original?.id}/undo`);
    expect((await fakes.defaultsStore.get()).thinking).toBe(false);
    const [undo] = await changes();
    const again = await call('POST', `/settings/changes/${undo?.id}/undo`);
    expect(again.status).toBe(200);
    expect((await fakes.defaultsStore.get()).thinking).toBe(true);
    const list = await changes();
    expect(list[0]).toMatchObject({ undoes: undo?.id, from: false, to: true });
    // The undo was undone, so the first change is in force again.
    expect(list.find((c) => c.id === original?.id)?.undone_by).toBeNull();
  });

  it('says so when a change was already undone, or is not in the history', async () => {
    const { call, changes } = heldApp();
    await call('PUT', '/models/defaults', { thinking: true });
    const [original] = await changes();
    expect((await call('POST', `/settings/changes/${original?.id}/undo`)).status).toBe(200);
    const twice = await call('POST', `/settings/changes/${original?.id}/undo`);
    expect(twice.status).toBe(409);
    expect(errorOf(twice.body)).toBe('settings.already_undone');
    const gone = await call('POST', '/settings/changes/chg_nope/undo');
    expect(gone.status).toBe(404);
    expect(errorOf(gone.body)).toBe('settings.change_not_found');
  });

  it('runs the module’s own method, so its side effects run again (turning auto-import on starts a sync)', async () => {
    const { service, fakes } = heldApp();
    const kicks = () => fakes.state.kicks;
    // Auto-import was turned off by someone; the change is recorded.
    fakes.state.claude = { ...fakes.state.claude, auto_import: false };
    const [c] = await service.recordHeld([{ setting: 'models.claudeAutoImport', from: true, to: false }], {
      author: YOU,
      via: 'settings',
    });
    expect(kicks()).toBe(0);
    await service.undo(c?.id as string, { cookie: true });
    expect(fakes.state.claude.auto_import).toBe(true);
    expect(fakes.log).toContain('claude:{"auto_import":true}');
    expect(kicks()).toBe(1);
  });

  it('records the undo when the value is already as it was, without writing', async () => {
    const { service, fakes, changes } = heldApp();
    const [c] = await service.recordHeld([{ setting: 'privacy.privateWeb', from: false, to: true }], {
      author: YOU,
      via: 'settings',
    });
    // Somebody already put it back: the policy still says off.
    const out = await service.undo(c?.id as string, { cookie: true });
    expect(fakes.log.filter((l) => l.startsWith('policy:'))).toEqual([]);
    expect(out.change).toMatchObject({ undoes: c?.id, from: false, to: false, via: 'undo' });
    expect((await changes())[0]?.id).toBe(out.change.id);
  });

  describe('who may do it', () => {
    it('a privacy row can only be undone from the paired browser', async () => {
      const { call, changes, fakes } = heldApp();
      await call('PUT', '/privacy/policy', policy('decisions_off_machine'));
      const [original] = await changes();
      const refused = await call('POST', `/settings/changes/${original?.id}/undo`, undefined, SCRIPT);
      expect(refused.status).toBe(403);
      expect(errorOf(refused.body)).toBe('settings.not_yours');
      expect((await fakes.policies.policy()).decisions_off_machine.allowed_in_private).toBe(true);
      expect(await changes()).toHaveLength(1);
      expect((await call('POST', `/settings/changes/${original?.id}/undo`)).status).toBe(200);
      expect((await fakes.policies.policy()).decisions_off_machine.allowed_in_private).toBe(false);
    });

    it('an agent’s change to a safety row can be undone by you and by nobody else', async () => {
      const { call, service, fakes } = heldApp();
      fakes.state.preset = 'hands_off';
      const [c] = await service.recordHeld(
        [{ setting: 'privacy.preset', from: 'balanced', to: 'hands_off' }],
        {
          author: { kind: 'agent', name: 'Inbox tidy' },
          via: 'api',
        },
      );
      const refused = await call('POST', `/settings/changes/${c?.id}/undo`, undefined, SCRIPT);
      expect(refused.status).toBe(403);
      expect(fakes.state.preset).toBe('hands_off');
      expect((await call('POST', `/settings/changes/${c?.id}/undo`)).status).toBe(200);
      expect(fakes.state.preset).toBe('balanced');
      expect(fakes.log).toContain('preset:balanced');
    });

    it('a row of normal risk whose every route is the browser’s is undone from the browser only', async () => {
      const { call, changes, fakes } = heldApp();
      await call('PUT', '/models/defaults', { effort: 'medium' });
      const [original] = await changes();
      expect(entryById('models.effortDefault')?.risk).toBe('normal');
      const refused = await call('POST', `/settings/changes/${original?.id}/undo`, undefined, SCRIPT);
      expect(refused.status).toBe(403);
      expect(errorOf(refused.body)).toBe('auth.browser_session_required');
      expect((await fakes.defaultsStore.get()).effort).toBe('medium');
      expect((await call('POST', `/settings/changes/${original?.id}/undo`)).status).toBe(200);
    });

    it('a row of normal risk that a script may change is undone by the same script', async () => {
      const { call, changes } = heldApp();
      await call('PUT', '/system/updates', { channel: 'beta' }, SCRIPT);
      const [original] = await changes();
      expect((await call('POST', `/settings/changes/${original?.id}/undo`, undefined, SCRIPT)).status).toBe(
        200,
      );
    });
  });

  describe('keeps every check the module makes', () => {
    it('puts the Beta channel back only while Pro allows it, and records nothing when it does not', async () => {
      const { call, changes, fakes } = heldApp();
      await call('PUT', '/system/updates', { channel: 'beta' });
      await call('PUT', '/system/updates', { channel: 'stable' });
      const [toStable] = await changes();
      // Pro lapsed in between.
      fakes.state.canBeta = false;
      const refused = await call('POST', `/settings/changes/${toStable?.id}/undo`);
      expect(refused.status).toBe(402);
      expect(errorOf(refused.body)).toBe('pro.feature_required');
      expect(await fakes.updates.get()).toBe('stable');
      expect(await changes()).toHaveLength(2);
      // Back in Pro: the same undo works.
      fakes.state.canBeta = true;
      expect((await call('POST', `/settings/changes/${toStable?.id}/undo`)).status).toBe(200);
      expect(await fakes.updates.get()).toBe('beta');
    });

    it('shows the module’s own refusal for the permission preset and records nothing', async () => {
      const refusal = new AncileError({
        code: 'permission.preset_refused',
        title: 'That preset cannot be set now',
        hint: 'Try again.',
        status: 409,
        errorClass: 'permanent',
      });
      let refuse = false;
      const state = { now: 'balanced' as const };
      const { call, service, changes } = heldApp({
        over: {
          preset: {
            get: async () => (refuse ? 'auto' : state.now),
            set: async () => {
              if (refuse) throw refusal;
            },
          },
        },
      });
      const [c] = await service.recordHeld([{ setting: 'privacy.preset', from: 'balanced', to: 'auto' }], {
        author: YOU,
        via: 'settings',
      });
      refuse = true;
      const res = await call('POST', `/settings/changes/${c?.id}/undo`);
      expect(res.status).toBe(409);
      expect(errorOf(res.body)).toBe('permission.preset_refused');
      expect(await changes()).toHaveLength(1);
    });

    it('turns a module failure into a plain error and records nothing', async () => {
      const warn = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      let down = false;
      const { call, service, changes } = heldApp({
        over: {
          memory: {
            captureMode: async () => 'propose_all',
            setCaptureMode: async () => {
              if (down) throw new Error('the settings store is down');
            },
            passiveEnabled: async () => true,
            setPassive: async () => undefined,
            batchEnabled: async () => true,
            setBatch: async () => undefined,
          },
        },
      });
      const [c] = await service.recordHeld(
        [{ setting: 'knowledge.memoryLearns', from: 'auto_confident', to: 'propose_all' }],
        {
          author: YOU,
          via: 'settings',
        },
      );
      down = true;
      const res = await call('POST', `/settings/changes/${c?.id}/undo`);
      expect(res.status).toBe(502);
      expect(errorOf(res.body)).toBe('settings.held_failed');
      expect(await changes()).toHaveLength(1);
      warn.mockRestore();
    });

    it('refuses a value the row’s control does not offer, and writes nothing', async () => {
      const { call, service, fakes, changes } = heldApp();
      const [c] = await service.recordHeld(
        [{ setting: 'computer.closeAction', from: 'sideways', to: 'tray' }],
        {
          author: YOU,
          via: 'settings',
        },
      );
      const res = await call('POST', `/settings/changes/${c?.id}/undo`);
      expect(res.status).toBe(400);
      expect(errorOf(res.body)).toBe('settings.invalid_value');
      expect(fakes.log.filter((l) => l.startsWith('close:'))).toEqual([]);
      expect(await changes()).toHaveLength(1);
    });
  });

  it('cannot undo a change whose value is withheld, or a row nothing can write', async () => {
    const { call, history } = heldApp();
    await history.append('everywhere', null, [
      {
        id: 'chg_withheld',
        at: new Date().toISOString(),
        setting: 'models.effortDefault',
        path: null,
        scope: 'everywhere',
        author: YOU,
        via: 'settings',
        redacted: true,
        undoes: null,
        undone_by: null,
        temporary: false,
        client_id: null,
      },
    ]);
    const withheld = await call('POST', '/settings/changes/chg_withheld/undo');
    expect(withheld.status).toBe(409);
    expect(errorOf(withheld.body)).toBe('settings.value_withheld');

    // A Core with no held adapters has nothing to put the value back with.
    const bare = new SettingsService({
      settings: new MemorySettings(),
      state: new MemoryStateStore(),
      history,
      publish: async () => undefined,
    });
    await expect(bare.undo('chg_withheld', { cookie: true })).rejects.toMatchObject({
      code: 'settings.held_unavailable',
    });
  });
});

describe('the default model is a device value of any id up to 200 characters', () => {
  const put = (call: ReturnType<typeof heldApp>['call'], to: unknown) =>
    call('PUT', '/settings/device?device=win', {
      values: {},
      changes: [{ client_id: `c_${Math.random()}`, path: 'ui.defaultModel', to }],
    });

  it('accepts an id, an empty string (chosen for you) and 200 characters', async () => {
    const { call } = heldApp();
    for (const to of ['anthropic/claude-sonnet-5-5', '', 'm'.repeat(200)])
      expect((await put(call, to)).status, String(to).slice(0, 12)).toBe(200);
    const doc = await call<{ values: Record<string, unknown> }>('GET', '/settings/device?device=win');
    expect(doc.body.values['ui.defaultModel']).toBe('m'.repeat(200));
  });

  it('refuses 201 characters and anything that is not text', async () => {
    const { call } = heldApp();
    for (const to of ['m'.repeat(201), 7, null, true, ['x']]) {
      const r = await put(call, to);
      expect(r.status, JSON.stringify(to)?.slice(0, 12)).toBe(400);
      expect(errorOf(r.body)).toBe('settings.invalid_value');
    }
  });
});
