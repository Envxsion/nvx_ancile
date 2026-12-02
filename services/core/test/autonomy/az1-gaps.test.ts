/**
 * ------------------------------------------------------------------
 *  Title    |  AZ1: gaps the security review found, one test each
 *  Ref      |  plan row AZ1 · AZ1-review findings 3, 11
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The small pieces under the zero-touch road that a test of
 *           |  the whole road would not catch on its own: how a Windows
 *           |  spelling folds to the file it names, which files grant
 *           |  permissions and which only steer, that Auto's own answer
 *           |  never settles an approval a person was waiting to give,
 *           |  and that the summary counts the whole log, not the page.
 *  How      |  Plain functions, the real store and the real approvals
 *           |  route. Each test fails when its piece is taken out.
 * ------------------------------------------------------------------
 */

import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import { MorningSummary } from '../../src/permissions/autoSummary';
import { foldWin, normalizeFsPath } from '../../src/permissions/normalize';
import { permissionRoutes } from '../../src/permissions/routes';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { agentFileClass, runsLater } from '../../src/permissions/supply';
import { MemoryRunEventLog } from '../../src/runs/events';
import { ownerMiddleware } from '../support/ownerAction';

describe('Windows spellings fold to the file they name', () => {
  it('drops a trailing dot or space, a stream suffix and a repeated slash, keeps the drive', () => {
    expect(foldWin('C:\\work\\.claude\\settings.json.')).toBe('C:/work/.claude/settings.json');
    expect(foldWin('/w/.claude/settings.json ')).toBe('/w/.claude/settings.json');
    expect(foldWin('/w/.claude/settings.json::$DATA')).toBe('/w/.claude/settings.json');
    expect(foldWin('/w/.claude./settings.json')).toBe('/w/.claude/settings.json');
    expect(foldWin('C:/a/b')).toBe('C:/a/b');
  });

  it('leaves dot segments and a name that is only dots alone', () => {
    expect(foldWin('/w/./a/../b')).toBe('/w/./a/../b');
    expect(foldWin('/w/...')).toBe('/w/...');
  });

  it('is what the path normaliser reads, so a decision is made on the real name', async () => {
    const opts = { workspaceRoot: '/w' };
    const real = await normalizeFsPath('/w/.claude/settings.json', opts);
    expect(real).toMatchObject({ ok: true, resource: 'fs:/w/.claude/settings.json' });
    expect(await normalizeFsPath('/w/.claude/settings.json.', opts)).toEqual(real);
    expect(await normalizeFsPath('/w/.claude/settings.json::$DATA', opts)).toEqual(real);
  });
});

describe('which files grant permissions and which only steer', () => {
  const permissions = [
    '.claude/settings.json',
    '/w/.claude/settings.local.json',
    '/w/.codex/config.toml',
    '/w/.cursor/mcp.json',
    '/w/.claude/hooks/pre-commit.sh',
    '/w/.mcp.json',
    '/w/opencode.json',
    '/w/opencode.jsonc',
    // The same files under the spellings Windows treats as one name.
    '/w/.claude/settings.json.',
    '/w/.claude/settings.json::$DATA',
    'C:\\w\\.CLAUDE\\Settings.JSON',
    '/w/.claude/SETTIN~1.JSO',
  ];
  const instructions = [
    '/w/CLAUDE.md',
    '/w/AGENTS.md',
    '/w/.cursorrules',
    '/w/.claude/commands/ship.md',
    '/w/.claude/agents/reviewer.md',
    '/w/.claude/skills/x/SKILL.md',
  ];
  const neither = ['/w/src/index.ts', '/w/README.md', '/w/notes/settings.json', '/w/claude/settings.json'];

  it.each(permissions)('%s grants permissions', (p) => expect(agentFileClass(p)).toBe('permissions'));
  it.each(instructions)('%s only steers', (p) => expect(agentFileClass(p)).toBe('instructions'));
  it.each(neither)('%s is neither', (p) => expect(agentFileClass(p)).toBeNull());

  it('everything that steers or grants is also a file that runs later', () => {
    for (const p of [...permissions, ...instructions]) expect(runsLater(p), p).toBe('agent');
  });
});

describe('Auto’s own answer is not the answer a person gave', () => {
  const WS = 'wsp_1';
  function harness(decideAgain: (a: { resource: string }) => unknown) {
    const store = new MemoryPermissionStore();
    const app = new Hono<AppEnv>();
    app.use('*', ownerMiddleware);
    app.onError(errorHandler);
    app.route(
      '/',
      permissionRoutes({
        store,
        events: new MemoryRunEventLog(),
        worker: { resume: async () => true },
        userId: 'u',
        disk: { platform: 'linux' },
        scopeRefs: async (a) => ({ threadId: a.thread_id, notebookId: 'nbk_1', workspaceId: WS }),
        decideAgain: (async (a: { resource: string }) => decideAgain(a)) as never,
      }),
    );
    let n = 0;
    const ask = (resource: string) => {
      n += 1;
      return store.createApproval({
        runId: 'run_1',
        stepSeq: n,
        threadId: 'thr_1',
        callId: `c${n}`,
        principal: 'agent:default',
        tool: 'fs_read',
        action: 'fs.read',
        resource,
        args: {},
        argsPreview: {},
        tier: 'gated',
        suggestions: ['fs:/workspace/a/**'],
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
    };
    const answer = (id: string) =>
      app.request(`/approvals/${id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision: 'deny', scope: 'thread', pattern: 'fs:/workspace/a/**' }),
      });
    return { store, ask, answer };
  }
  const deny = (extra: object) => ({
    outcome: 'deny',
    via: 'policy',
    tier: 'gated',
    resource: 'fs:/workspace/a/b.txt',
    reason: 'No.',
    ...extra,
  });

  it('a remembered deny settles the requests waiting on it, as the person answered', async () => {
    const { store, ask, answer } = harness(() => deny({}));
    const first = await ask('fs:/workspace/a/one.txt');
    const other = await ask('fs:/workspace/a/two.txt');
    expect((await answer(first.id)).status).toBe(200);
    expect((await store.getApproval(other.id))?.status).toBe('denied');
  });

  it('but a decision Auto settled on its own leaves the waiting request waiting', async () => {
    const { store, ask, answer } = harness(() => deny({ autoSettled: true, policyId: 'az.declined' }));
    const first = await ask('fs:/workspace/a/one.txt');
    const other = await ask('fs:/workspace/a/two.txt');
    expect((await answer(first.id)).status).toBe(200);
    expect((await store.getApproval(other.id))?.status).toBe('pending');
  });
});

describe('the summary counts the whole log, not the page it lists', () => {
  it('600 settled steps are counted as 600 while the list keeps the newest 500', async () => {
    const store = new MemoryPermissionStore();
    const t0 = new Date(2026, 11, 2, 12, 0, 0);
    store.now = () => t0.getTime();
    for (let i = 0; i < 600; i++)
      await store.recordDecision({
        userId: 'u',
        principal: 'agent:default',
        action: 'fs.read',
        resource: `fs:/workspace/f${i}.txt`,
        tier: 'gated',
        outcome: i % 3 === 0 ? 'policy_deny' : 'auto',
        traceId: 't',
        az: i % 3 === 0 ? 'declined' : 'acted',
        note: 'a reason',
      });
    const summary = new MorningSummary({
      store,
      settings: { get: async () => undefined, set: async () => undefined },
      notify: () => undefined,
      now: () => new Date(t0.getTime() + 60_000),
    });
    const view = await summary.view(new Date(t0.getTime() - 60_000), new Date(t0.getTime() + 60_000));
    expect(view.counts).toEqual({ acted: 400, declined: 200, refused: 0 });
    expect(view.items).toHaveLength(500);
  });
});
