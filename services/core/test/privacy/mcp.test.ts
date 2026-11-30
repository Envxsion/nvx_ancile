/**
 * PF1: a private notebook sends nothing to a tool server away from this computer unless the person
 * allowed that server for that notebook. A server on this computer carries on. Only the paired
 * browser changes the list, and a thread that left a private notebook has none to allow.
 */
import type { EffectiveScope } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate, type GateRequest } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { type McpReach, PrivateMcp, runsElsewhere } from '../../src/privacy/mcp';
import { DEFAULT_SCOPE } from '../../src/scopes/resolve';
import { MemorySettings } from '../../src/settings';
import { type Harness, harness } from '../support/harness';
import { SCRIPT } from '../support/local';

const SPECS: Record<string, McpReach> = {
  files: { transport: 'stdio' },
  local: { transport: 'http', url: 'http://127.0.0.1:8123/mcp' },
  lan: { transport: 'http', url: 'http://192.168.1.20:8123/mcp' },
  linear: { transport: 'http', url: 'https://mcp.linear.app/mcp' },
  hooks: { transport: 'sse', url: 'https://tools.example.com/sse' },
};

const scopeOf = (priv: boolean, leaves = true): EffectiveScope => ({
  notebook_id: 'nbk_1',
  thread_id: null,
  private: priv,
  scope: { ...DEFAULT_SCOPE, data_leaves_machine: priv ? false : leaves },
  provenance: {} as never,
  clamped: [],
  tool_presets: [],
});

describe('which servers are away from this computer', () => {
  it('counts a command and a loopback address as here, and everything else, an unknown server included, as away', () => {
    expect(runsElsewhere(SPECS.files)).toBe(false);
    expect(runsElsewhere(SPECS.local)).toBe(false);
    expect(runsElsewhere({ transport: 'http', url: 'http://localhost:9/mcp' })).toBe(false);
    expect(runsElsewhere({ transport: 'http', url: 'http://[::1]:9/mcp' })).toBe(false);
    // Another computer on the same network is still not this computer.
    expect(runsElsewhere(SPECS.lan)).toBe(true);
    expect(runsElsewhere(SPECS.linear)).toBe(true);
    expect(runsElsewhere(SPECS.hooks)).toBe(true);
    expect(runsElsewhere({ transport: 'http', url: 'not a url' })).toBe(true);
    expect(runsElsewhere(undefined)).toBe(true);
  });
});

describe('the gate, for a call to a tool server', () => {
  const make = (priv: boolean, leaves = true) => {
    const settings = new MemorySettings();
    const mcpPrivate = new PrivateMcp({ settings, specOf: (n) => SPECS[n] });
    const gate = createGate({
      policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('hands_off')),
      store: new MemoryPermissionStore(),
      workspaceRoot: '/workspace',
      scopes: { effective: async () => scopeOf(priv, leaves) },
      mcpPrivate,
    });
    const call = (server: string, notebookId: string | null = 'nbk_1') =>
      gate.check({
        userId: 'u',
        principal: 'agent:default',
        action: `mcp.${server}.search`,
        resource: `mcp:${server}/search`,
        toolTier: 'auto',
        destructive: false,
        scope: { notebookId, threadId: 'thr_1', workspaceId: 'wsp_1' },
        runId: null,
        traceId: 't',
      } satisfies GateRequest);
    return { call, mcpPrivate };
  };

  it('refuses a server away from this computer in a private notebook, and says why', async () => {
    const t = make(true);
    for (const s of ['linear', 'hooks', 'lan', 'unknown']) {
      const d = await t.call(s);
      expect(d, s).toMatchObject({ outcome: 'deny', code: 'privacy.mcp_remote' });
      expect(d.outcome === 'deny' ? d.reason : '').toMatch(/not on this computer/);
    }
  });

  it('lets a server on this computer through', async () => {
    const t = make(true);
    for (const s of ['files', 'local']) expect((await t.call(s)).outcome, s).not.toBe('deny');
  });

  it('lets exactly the allowed server through, for that notebook only', async () => {
    const t = make(true);
    await t.mcpPrivate.set('nbk_1', ['linear']);
    expect((await t.call('linear')).outcome).not.toBe('deny');
    expect(await t.call('hooks')).toMatchObject({ outcome: 'deny', code: 'privacy.mcp_remote' });
    // Another notebook has no such yes.
    expect(await t.call('linear', 'nbk_2')).toMatchObject({ outcome: 'deny', code: 'privacy.mcp_remote' });
    // A thread that left a private notebook has no notebook to allow it for.
    expect(await t.call('linear', null)).toMatchObject({ outcome: 'deny', code: 'privacy.mcp_remote' });
    await t.mcpPrivate.set('nbk_1', []);
    expect(await t.call('linear')).toMatchObject({ outcome: 'deny' });
  });

  it('changes nothing for a notebook that is not private', async () => {
    const t = make(false);
    for (const s of ['linear', 'hooks', 'files']) expect((await t.call(s)).outcome, s).not.toBe('deny');
  });

  it('holds a notebook that keeps its data here without being private, and a thread with its own limits', async () => {
    const t = make(false, false);
    expect(await t.call('linear')).toMatchObject({ outcome: 'deny', code: 'privacy.mcp_remote' });
    expect((await t.call('files')).outcome).not.toBe('deny');
  });

  it('refuses when the setting cannot be read', async () => {
    const broken = new PrivateMcp({
      settings: {
        get: async () => {
          throw new Error('down');
        },
        set: async () => undefined,
      },
      specOf: (n) => SPECS[n],
    });
    const gate = createGate({
      policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('hands_off')),
      store: new MemoryPermissionStore(),
      workspaceRoot: '/workspace',
      scopes: { effective: async () => scopeOf(true) },
      mcpPrivate: broken,
    });
    const d = await gate.check({
      userId: 'u',
      principal: 'agent:default',
      action: 'mcp.linear.search',
      resource: 'mcp:linear/search',
      toolTier: 'auto',
      destructive: false,
      scope: { notebookId: 'nbk_1', threadId: 'thr_1', workspaceId: 'wsp_1' },
      runId: null,
      traceId: 't',
    });
    expect(d).toMatchObject({ outcome: 'deny', code: 'privacy.mcp_remote' });
  });
});

describe('PUT /privacy/mcp/:notebookId', () => {
  let h: Harness;
  afterEach(async () => h?.close());

  it('is the paired browser’s alone: a script with the key may read and is turned away from changing', async () => {
    h = await harness({ privateMcp: { specs: SPECS, notebooks: ['nbk_1'] } });
    const read = await h.callAs<{ servers: { name: string; remote: boolean; allowed: boolean }[] }>(
      SCRIPT,
      'GET',
      '/privacy/mcp/nbk_1',
    );
    expect(read.status).toBe(200);
    expect(read.body.servers.find((s) => s.name === 'linear')).toEqual({
      name: 'linear',
      remote: true,
      allowed: false,
    });
    expect(read.body.servers.find((s) => s.name === 'files')?.remote).toBe(false);

    const refused = await h.callAs(SCRIPT, 'PUT', '/privacy/mcp/nbk_1', { allowed: ['linear'] });
    expect(refused.status).toBe(403);
    expect((refused.body as { error: { code: string } }).error.code).toBe('auth.browser_session_required');

    const ok = await h.call<{ servers: { name: string; allowed: boolean }[] }>('PUT', '/privacy/mcp/nbk_1', {
      // A server on this computer and one that does not exist need no yes and are not kept.
      allowed: ['linear', 'files', 'nonesuch'],
    });
    expect(ok.status).toBe(200);
    expect(ok.body.servers.filter((s) => s.allowed).map((s) => s.name)).toEqual(['linear']);
  });

  it('turns away a notebook that is not there', async () => {
    h = await harness({ privateMcp: { specs: SPECS, notebooks: ['nbk_1'] } });
    const res = await h.call('PUT', '/privacy/mcp/nbk_9', { allowed: [] });
    expect(res.status).toBe(404);
  });
});
