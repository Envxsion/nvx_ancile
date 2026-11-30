/**
 * ------------------------------------------------------------------
 *  Title    |  Held settings through the real routes
 *  Ref      |  ST1 §5.2 and §12 (ST1b) (spec ST1)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A change made through the routes that exist today
 *           |  (PUT /memory/settings, PATCH /claude-code/settings,
 *           |  PUT /privacy/policy) shows in GET /settings/changes
 *           |  with its author, and POST .../undo puts it back,
 *           |  from the paired browser and from a script, under the
 *           |  rules each route already has.
 *  How      |  The memory routes on the in-memory Core harness, and
 *           |  the Claude Code routes over the real service and a
 *           |  fake bridge, both behind the real request guard.
 * ------------------------------------------------------------------
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../../src/app';
import { BridgeClient } from '../../src/claudecode/bridge';
import { ClaudeCli } from '../../src/claudecode/cli';
import { ClaudeInstaller } from '../../src/claudecode/install';
import { claudeCodeRoutes } from '../../src/claudecode/routes';
import { ClaudeCodeService } from '../../src/claudecode/service';
import { MemoryClaudeCodeStore } from '../../src/claudecode/store';
import { ClaudeVerifier } from '../../src/claudecode/verify';
import type { EventBus, GlobalEventInput } from '../../src/events/bus';
import { MemoryNotebookRepo } from '../../src/notebooks/repo';
import { MemorySettings } from '../../src/settings';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { fakeLauncher, world } from '../claudecode/fake-bridge';
import { type Harness, harness } from '../support/harness';
import { type ChangeRow, heldApp } from '../support/held';
import { SCRIPT } from '../support/local';

const errorOf = (body: unknown) => (body as { error: { code: string } }).error.code;

describe('PUT /memory/settings', () => {
  let h: Harness;
  afterEach(async () => h?.close());

  const list = async () =>
    (await h.callAs<{ changes: ChangeRow[] }>(SCRIPT, 'GET', '/settings/changes')).body.changes;

  it('is recorded, shown in the changes list, and put back by Undo', async () => {
    h = await harness({ memory: true, held: true });
    const put = await h.call('PUT', '/memory/settings', { capture: 'propose_all', passive: false });
    expect(put.status).toBe(200);

    const changes = await list();
    expect(changes.map((c) => [c.setting, c.from, c.to]).sort()).toEqual([
      ['knowledge.memoryLearns', 'auto_confident', 'propose_all'],
      ['knowledge.passive', true, false],
    ]);
    for (const c of changes) expect(c).toMatchObject({ author: { kind: 'you' }, via: 'settings' });

    const learns = changes.find((c) => c.setting === 'knowledge.memoryLearns');
    const undo = await h.call('POST', `/settings/changes/${learns?.id}/undo`);
    expect(undo.status).toBe(200);
    const now = await h.call<{ capture: string; passive: boolean; batch: boolean }>(
      'GET',
      '/memory/settings',
    );
    expect(now.body).toEqual({ capture: 'auto_confident', passive: false, batch: true });
    expect((await list())[0]).toMatchObject({ via: 'undo', undoes: learns?.id, to: 'auto_confident' });
  });

  it('is the browser’s: a script with the key is turned away and nothing is recorded; undo follows the same rule', async () => {
    h = await harness({ memory: true, held: true });
    const put = await h.callAs(SCRIPT, 'PUT', '/memory/settings', { capture: 'off' });
    expect(put.status).toBe(403);
    expect(errorOf(put.body)).toBe('auth.browser_session_required');
    expect(await list()).toEqual([]);
    // Reading stays open to the key.
    expect((await h.callAs(SCRIPT, 'GET', '/memory/settings')).status).toBe(200);

    expect((await h.call('PUT', '/memory/settings', { capture: 'off' })).status).toBe(200);
    const [c] = await list();
    expect(c).toMatchObject({ setting: 'knowledge.memoryLearns', author: { kind: 'you' }, to: 'off' });
    const scriptUndo = await h.callAs(SCRIPT, 'POST', `/settings/changes/${c?.id}/undo`);
    expect(scriptUndo.status).toBe(403);
    expect((await h.call('POST', `/settings/changes/${c?.id}/undo`)).status).toBe(200);
    expect((await h.call<{ capture: string }>('GET', '/memory/settings')).body.capture).toBe(
      'auto_confident',
    );
  });

  it('records nothing for a request the route refused', async () => {
    h = await harness({ memory: true, held: true });
    expect((await h.call('PUT', '/memory/settings', { capture: 'sometimes' })).status).toBe(400);
    expect(await list()).toEqual([]);
  });

  it('is recorded when setup finishes with a way for memory to learn', async () => {
    h = await harness({ memory: true, held: true });
    const done = await h.call('POST', '/setup/complete', {
      preset: 'balanced',
      memory_capture: 'propose_all',
    });
    expect(done.status).toBe(200);
    expect((await list()).map((c) => [c.setting, c.from, c.to])).toEqual([
      ['knowledge.memoryLearns', 'auto_confident', 'propose_all'],
    ]);
  });
});

describe('PUT /privacy/policy', () => {
  let h: Harness;
  afterEach(async () => h?.close());
  const policy = { policy: { factcheck_web: { allowed_in_private: true } } };
  const list = async () =>
    (await h.callAs<{ changes: ChangeRow[] }>(SCRIPT, 'GET', '/settings/changes')).body.changes;

  it('is the browser’s: a script is turned away and nothing is recorded; the browser’s change is, and only the browser undoes it', async () => {
    h = await harness({ held: true });
    const refused = await h.callAs(SCRIPT, 'PUT', '/privacy/policy', policy);
    expect(refused.status).toBe(403);
    expect(errorOf(refused.body)).toBe('auth.browser_session_required');
    expect(await list()).toEqual([]);

    expect((await h.call('PUT', '/privacy/policy', policy)).status).toBe(200);
    const [c] = await list();
    expect(c).toMatchObject({
      setting: 'privacy.privateWeb',
      author: { kind: 'you' },
      from: false,
      to: true,
    });

    const scriptUndo = await h.callAs(SCRIPT, 'POST', `/settings/changes/${c?.id}/undo`);
    expect(scriptUndo.status).toBe(403);
    expect(errorOf(scriptUndo.body)).toBe('settings.not_yours');
    expect((await list()).length).toBe(1);

    expect((await h.call('POST', `/settings/changes/${c?.id}/undo`)).status).toBe(200);
    const after = await h.call<{ policy: { factcheck_web: { allowed_in_private: boolean } } }>(
      'GET',
      '/privacy/policy',
    );
    expect(after.body.policy.factcheck_web.allowed_in_private).toBe(false);
  });

  it('a locked capability is still refused, and nothing is recorded', async () => {
    h = await harness({ held: true });
    const res = await h.call('PUT', '/privacy/policy', {
      policy: { cloud_models: { allowed_in_private: true } },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await list()).toEqual([]);
  });
});

describe('PATCH /claude-code/settings', () => {
  const dirs: string[] = [];
  const stops: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    for (const s of stops.splice(0)) await s();
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  });

  class Bus implements EventBus {
    events: GlobalEventInput[] = [];
    async publish(e: GlobalEventInput) {
      this.events.push(e);
    }
    subscribe() {
      return () => undefined;
    }
  }

  async function claudeApp() {
    const dir = await mkdtemp(join(tmpdir(), 'ancile-cc-held-'));
    dirs.push(dir);
    const w = world();
    const launcher = fakeLauncher(w);
    const bridge = new BridgeClient({ launch: launcher, idleMs: 60_000 });
    const threads = new MemoryThreadRepo();
    const svc = new ClaudeCodeService({
      workspaceId: 'wsp_01TESTWORKSPACE000000000000',
      settings: new MemorySettings(),
      bus: new Bus(),
      threads,
      notebooks: new MemoryNotebookRepo(),
      store: new MemoryClaudeCodeStore(threads, 'win32'),
      source: bridge,
      cli: new ClaudeCli({
        locate: () => ({ path: 'claude', cmd: 'claude', prefix: [] }),
        spawn: async (_c, args) =>
          args[0] === '--version'
            ? { code: 0, stdout: '2.1.286 (Claude Code)', stderr: '', timedOut: false }
            : {
                code: 0,
                stdout: JSON.stringify({ loggedIn: true, projectsDirectory: dir }),
                stderr: '',
                timedOut: false,
              },
      }),
      installer: new ClaudeInstaller({ found: () => true }),
      verifier: new ClaudeVerifier({ manifest: async () => ({}) }),
      platform: 'win32',
      pathExists: () => true,
      auto: { startDelayMs: 0, debounceMs: 50, pauseMs: 0 },
    });
    stops.push(
      () => svc.stop(),
      () => bridge.stop(),
      () => launcher.close(),
    );
    const kick = vi.spyOn(svc, 'kick').mockImplementation(() => undefined);
    const app = heldApp({
      over: { claude: () => svc },
      routes: () => [claudeCodeRoutes({ service: () => svc }) as Hono<AppEnv>],
    });
    return { ...app, svc, kick };
  }

  it('is the browser’s: a script is turned away and nothing is recorded', async () => {
    const { call, changes, svc } = await claudeApp();
    const res = await call('PATCH', '/claude-code/settings', { claude_telemetry: false }, SCRIPT);
    expect(res.status).toBe(403);
    expect((await svc.settings()).claude_telemetry).toBe(true);
    expect(await changes()).toEqual([]);
  });

  it('records each Claude Code row that moved, and Undo goes through patchSettings, so turning auto-import back on starts a sync', async () => {
    const { call, changes, svc, kick } = await claudeApp();
    const patch = await call('PATCH', '/claude-code/settings', {
      auto_import: false,
      claude_telemetry: false,
      factcheck_judges: 3,
      exclude_folders: ['~/.somewhere'],
    });
    expect(patch.status).toBe(200);
    const list = await changes();
    // The excluded folders are not a registry row, so they are not in the list; the four switches that are, are.
    expect(list.map((c) => [c.setting, c.from, c.to]).sort()).toEqual([
      ['models.claudeAutoImport', true, false],
      ['models.claudeJudges', 1, 3],
      ['privacy.claudeTelemetry', true, false],
    ]);
    for (const c of list) expect(c).toMatchObject({ author: { kind: 'you' }, via: 'settings' });
    expect(kick).not.toHaveBeenCalled();

    const autoImport = list.find((c) => c.setting === 'models.claudeAutoImport');
    expect((await call('POST', `/settings/changes/${autoImport?.id}/undo`)).status).toBe(200);
    expect((await svc.settings()).auto_import).toBe(true);
    expect(kick).toHaveBeenCalledTimes(1);

    // The other rows, and the folders that were never recorded, are left alone.
    const now = await svc.settings();
    expect(now).toMatchObject({
      claude_telemetry: false,
      factcheck_judges: 3,
      exclude_folders: ['~/.somewhere'],
    });

    // A script cannot undo a safety or privacy row, even with the key.
    const telemetry = list.find((c) => c.setting === 'privacy.claudeTelemetry');
    const refused = await call('POST', `/settings/changes/${telemetry?.id}/undo`, undefined, SCRIPT);
    expect(refused.status).toBe(403);
    expect((await svc.settings()).claude_telemetry).toBe(false);
  });

  it('refuses a number of judges outside 1 to 4 on Undo as the route does, and records nothing', async () => {
    const { call, changes, service } = await claudeApp();
    const [c] = await service.recordHeld([{ setting: 'models.claudeJudges', from: 9, to: 1 }], {
      author: { kind: 'you' },
      via: 'settings',
    });
    const res = await call('POST', `/settings/changes/${c?.id}/undo`);
    expect(res.status).toBe(400);
    expect(errorOf(res.body)).toBe('settings.invalid_value');
    expect(await changes()).toHaveLength(1);
  });
});
