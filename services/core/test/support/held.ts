/**
 * ------------------------------------------------------------------
 *  Title    |  Held settings in a test Core
 *  Ref      |  ST1 §5.2 (spec ST1)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A small Core with the real request guard, the real
 *           |  recorder and the real settings routes, over stand-ins
 *           |  for the modules that keep held values. Real routes are
 *           |  mounted where they are light (the privacy policy, the
 *           |  model defaults, the update channel, the permission
 *           |  preset), so a test reads as a story from the request to
 *           |  the changes list to Undo.
 *  How      |  inertHeldDeps() is a complete HeldDeps whose modules
 *           |  keep their state in plain objects and note each call in
 *           |  `log`; pass `over` to put a real module or a failing one
 *           |  in. heldApp() builds the app and returns call(), the
 *           |  service, the events and the fakes.
 * ------------------------------------------------------------------
 */
import { ClaudeCodeSettings } from '@nvx/contracts';
import type { Hono } from 'hono';
import { type AppEnv, createApp } from '../../src/app';
import { MemoryEventBus } from '../../src/events/bus';
import { JobModels } from '../../src/jobs/store';
import { readLabFormat, writeLabFormat } from '../../src/lab/format-setting';
import { FREE } from '../../src/license/verify';
import { ModelDefaultsStore, modelDefaultsRoutes } from '../../src/models/defaults';
import { permissionRoutes } from '../../src/permissions/routes';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { type HeldDeps, HeldSettings, heldAdapters } from '../../src/preferences/held';
import { recordHeldChanges } from '../../src/preferences/heldRoutes';
import { MemorySettingsHistory } from '../../src/preferences/history';
import { settingsRoutes } from '../../src/preferences/routes';
import { SettingsService } from '../../src/preferences/service';
import { PrivacyPolicies } from '../../src/privacy/policy';
import { privacyRoutes } from '../../src/privacy/routes';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemorySettings } from '../../src/settings';
import { MemoryStateStore } from '../../src/state/routes';
import { readUpdateChannel, setUpdateChannel, UpdateOfferBox, updateRoutes } from '../../src/system/updates';
import { BROWSER, type Credentials, headersFor, SCRIPT, testHosts, testLocalAuth } from './local';
import { testOwnerAction } from './ownerAction';

export const T0 = Date.parse('2026-10-27T10:00:00.000Z');

/** A complete HeldDeps over stand-ins. `state` is what the modules hold; `log` is every write they were asked. */
export function inertHeldDeps(over: Partial<HeldDeps> = {}) {
  const settings = new MemorySettings();
  const log: string[] = [];
  const state = {
    capture: 'auto_confident' as 'auto_confident' | 'propose_all' | 'off',
    passive: true,
    batch: true,
    claude: ClaudeCodeSettings.parse({}) as ClaudeCodeSettings,
    kicks: 0,
    prices: true,
    credit: { spend_credit_first: false, last_days: 5 },
    freeFirst: true,
    ocr: { enabled: false, language: 'deu' },
    preset: 'balanced' as 'careful' | 'balanced' | 'hands_off' | 'auto',
    consent: 'unset' as 'unset' | 'granted' | 'declined',
    close: 'ask' as 'ask' | 'tray' | 'quit',
    canBeta: true,
  };
  const policies = new PrivacyPolicies({ settings });
  const defaults = new ModelDefaultsStore(settings);
  const jobsStore = new JobModels(settings);
  const note = (s: string) => log.push(s);
  const deps: HeldDeps = {
    memory: {
      captureMode: async () => state.capture,
      setCaptureMode: async (m) => {
        note(`capture:${m}`);
        state.capture = m;
      },
      batchEnabled: async () => state.batch,
      setBatch: async (on) => {
        state.batch = on;
      },
      passiveEnabled: async () => state.passive,
      setPassive: async (on) => {
        note(`passive:${on}`);
        state.passive = on;
      },
    },
    claude: () => ({
      settings: async () => state.claude,
      // As the real service does: parse the merge, and start a sync when auto-import is turned on.
      patchSettings: async (patch) => {
        note(`claude:${JSON.stringify(patch)}`);
        state.claude = ClaudeCodeSettings.parse({ ...state.claude, ...patch });
        if (patch.auto_import === true) state.kicks++;
        return state.claude;
      },
    }),
    watch: {
      openrouterPrices: async () => state.prices,
      setOpenrouterPrices: async (on) => {
        note(`prices:${on}`);
        state.prices = on;
      },
    },
    credit: {
      routingGoal: () => state.credit,
      setRouting: async (next) => {
        note(`credit:${JSON.stringify(next)}`);
        state.credit = next;
      },
    },
    decisions: {
      settings: async () => ({ free_first: state.freeFirst }),
      update: async (p) => {
        note(`free_first:${p.free_first}`);
        state.freeFirst = p.free_first;
      },
    },
    ocr: {
      get: async () => state.ocr,
      put: async (s) => {
        note(`ocr:${JSON.stringify(s)}`);
        state.ocr = { enabled: s.enabled, language: s.language };
      },
    },
    preset: {
      get: async () => state.preset,
      set: async (p) => {
        note(`preset:${p}`);
        state.preset = p;
      },
    },
    privacy: {
      policy: () => policies.policy(),
      update: (patch) => {
        note(`policy:${JSON.stringify(patch)}`);
        return policies.update(patch, testOwnerAction());
      },
    },
    telemetry: {
      status: async () => ({ consent: state.consent }),
      setConsent: async (share) => {
        note(`consent:${share}`);
        state.consent = share ? 'granted' : 'declined';
      },
    },
    labFormat: {
      get: () => readLabFormat(settings),
      set: (on) => writeLabFormat(settings, on),
    },
    desktop: {
      close: async () => state.close,
      setClose: async (c) => {
        note(`close:${c}`);
        state.close = c;
      },
    },
    updates: {
      get: () => readUpdateChannel(settings, () => state.canBeta),
      set: (channel) => setUpdateChannel(settings, channel, { canBeta: () => state.canBeta }),
    },
    defaults,
    jobs: {
      value: (id) => jobsStore.value(id),
      set: (id, value) => {
        note(`job:${id}=${value}`);
        return jobsStore.set(id, value);
      },
    },
  };
  return { ...deps, ...over, state, log, settings, policies, defaultsStore: defaults, jobsStore };
}

export type InertHeld = ReturnType<typeof inertHeldDeps>;

export interface HeldAppOptions {
  /** Real or failing modules in place of the stand-ins. */
  over?: Partial<HeldDeps>;
  /** Routes of the test's own, mounted beside the real ones. */
  routes?: (fakes: InertHeld) => Hono<AppEnv>[];
  /** Fixed ids and times, so each test reads as a story. */
  clock?: { now: number };
}

/** The real guard, recorder and settings routes over `inertHeldDeps`. */
export function heldApp(opts: HeldAppOptions = {}) {
  const fakes = inertHeldDeps(opts.over);
  const clock = opts.clock ?? { now: T0 };
  const held = new HeldSettings(heldAdapters(fakes));
  const events: Record<string, unknown>[] = [];
  const history = new MemorySettingsHistory();
  let n = 0;
  const service = new SettingsService({
    settings: new MemorySettings(),
    state: new MemoryStateStore(),
    history,
    publish: async (e) => {
      events.push(e);
    },
    held,
    now: () => new Date(clock.now).toISOString(),
    newId: () => `chg_${String(++n).padStart(4, '0')}`,
    clock: () => clock.now,
  });
  const auth = testLocalAuth();
  const store = new MemoryPermissionStore();
  const app = createApp({
    version: 'test',
    localAuth: auth,
    hosts: testHosts(),
    serviceToken: 'x'.repeat(32),
    events: new MemoryEventBus(),
    runEvents: new MemoryRunEventLog(),
    ready: async () => ({ ok: true, checks: {} }),
    health: () => [],
    license: () => FREE,
    heldSettings: recordHeldChanges({ held, settings: service }),
    routes: [
      modelDefaultsRoutes(fakes.defaultsStore),
      settingsRoutes(service),
      privacyRoutes(fakes.policies),
      updateRoutes({
        settings: fakes.settings,
        offer: new UpdateOfferBox(() => false),
        canBeta: () => fakes.state.canBeta,
      }),
      permissionRoutes({
        store,
        preset: fakes.preset,
        events: new MemoryRunEventLog(),
        worker: { resume: async () => undefined } as never,
        userId: 'usr_test',
        scopeRefs: async () => ({ threadId: null, notebookId: null, workspaceId: 'wsp_test' }),
      }),
      ...(opts.routes?.(fakes) ?? []),
    ],
  });

  /** A request as a paired browser (the default) or a script with the key. */
  const call = async <T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    who: Credentials = BROWSER,
    headers: Record<string, string> = {},
  ) => {
    const res = await app.request(`/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headersFor(auth, who), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };

  /** The changes list, newest first. */
  const changes = async (q = '') =>
    (await call<{ changes: ChangeRow[] }>('GET', `/settings/changes${q}`, undefined, SCRIPT)).body.changes;

  return { app, call, changes, service, held, events, history, fakes, clock, auth };
}

export interface ChangeRow {
  id: string;
  setting: string;
  path: string | null;
  scope: string;
  author: { kind: string; name?: string };
  via: string;
  from?: unknown;
  to?: unknown;
  undoes: string | null;
  undone_by: string | null;
  redacted: boolean;
}
