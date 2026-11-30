/**
 * ------------------------------------------------------------------
 *  Title    |  Web search Off holds for a run recovered at boot
 *  Ref      |  NW1 · wiring/k4.ts webReady · search/web-mode.ts
 *           |  lateReader · 30 Nov architecture review
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  main.ts started the run worker before Keystone's
 *           |  routes bound the Web search rule, and until it was
 *           |  bound web_search was allowed on a thread whose Web
 *           |  search is Off. The rule and the model's own search are
 *           |  now bound before the worker starts, with a reader that
 *           |  waits for the settings service (built after the worker).
 *  How      |  The pieces are put together in main.ts's order: bind,
 *           |  start a run at once, build the service, bind it. A
 *           |  source check holds main.ts's order itself.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EffectiveScope } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { GATE, gateFor } from '../../src/permissions/factory';
import type { GateRequest } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { DEFAULT_SCOPE } from '../../src/scopes/resolve';
import { bindWebMode, lateReader, type PrefsReader } from '../../src/search/web-mode';
import { webReady } from '../../src/wiring/k4';

beforeEach(() => bindWebMode(null));
afterEach(() => bindWebMode(null));

const scope: EffectiveScope = {
  notebook_id: 'nbk_1',
  thread_id: 'thr_1',
  private: false,
  scope: { ...DEFAULT_SCOPE },
  provenance: {} as never,
  clamped: [],
  tool_presets: [],
};

const gate = () =>
  gateFor(
    {
      policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('balanced')),
      store: new MemoryPermissionStore(),
      scopes: { effective: async () => scope },
    },
    GATE.root,
    { workspaceRoot: '/workspace' },
  );

const webSearch = (threadId = 'thr_1'): GateRequest => ({
  userId: 'u',
  principal: 'agent:default',
  action: 'web.search',
  resource: 'web:search/everest',
  toolTier: 'gated',
  destructive: false,
  scope: { threadId, notebookId: 'nbk_1', workspaceId: 'wsp_1' },
  runId: 'run_recovered',
  traceId: 't',
  tool: 'web_search',
  args: { query: 'everest' },
});

/** The settings service, as the reader sees it: Web search Off for thr_off, native everywhere else. */
const service = (): PrefsReader => ({
  get: async (s) => ({
    values: s === 'thread:thr_off' ? { 'web.search': 'off' } : { 'web.search': 'native' },
  }),
});

/** What main.ts holds when it binds the rule, just before `await worker.start()`. */
const boot = () => {
  const gateway = { nativeWeb: null as unknown };
  const webPrefs = lateReader();
  webReady(
    {
      gateway: gateway as never,
      scopeStore: { getPatch: async () => ({ patch: {} }) as never },
      owner: { workspaceId: 'wsp_1', userId: 'u' },
      preferences: webPrefs.reader,
    },
    async () => false,
  );
  return { gateway, webPrefs };
};

describe('a run started straight after boot', () => {
  it('is refused web_search on an Off thread, though the settings service comes after the worker', async () => {
    const { webPrefs } = boot();
    // The worker starts and a recovered run asks for a search at once: the service does not exist yet.
    const early = gate().check(webSearch('thr_off'));
    // Then main.ts builds the settings service and hands it over.
    webPrefs.bind(service());
    expect(await early).toMatchObject({ outcome: 'deny', via: 'scope', code: 'scope.web_search_off' });
  });

  it('is not refused on a thread whose Web search is on, once the service is there', async () => {
    const { webPrefs } = boot();
    const early = gate().check(webSearch('thr_on'));
    webPrefs.bind(service());
    expect((await early).outcome).not.toBe('deny');
  });

  it('is refused for want of a reader, never allowed, if the service never comes', async () => {
    const webPrefs = lateReader(20);
    bindWebMode(webPrefs.reader);
    expect(await gate().check(webSearch('thr_off'))).toMatchObject({
      outcome: 'deny',
      code: 'scope.web_search_off',
    });
  });

  it('has the model’s own search planned before any run starts', () => {
    const { gateway } = boot();
    expect(gateway.nativeWeb).not.toBeNull();
  });
});

describe('main.ts keeps the order', () => {
  it('binds the Web search rule before it starts the run worker, and hands over the service after', () => {
    const main = readFileSync(join(import.meta.dirname, '../../src/main.ts'), 'utf8');
    const ready = main.indexOf('w22.webReady(');
    const start = main.indexOf('await worker.start()');
    const bound = main.indexOf('webPrefs.bind(preferences)');
    expect(ready, 'webReady is called').toBeGreaterThan(0);
    expect(ready, 'before the worker starts').toBeLessThan(start);
    expect(bound, 'the service is handed over').toBeGreaterThan(start);
    // Keystone's routes no longer bind it late, after the worker.
    expect(readFileSync(join(import.meta.dirname, '../../src/wiring/k4.ts'), 'utf8')).not.toMatch(
      /^\s+bindWebMode\(prefs\)/m,
    );
  });
});
