/**
 * ------------------------------------------------------------------
 *  Title    |  Red team: code inside Core cannot change what only the
 *           |  person may change
 *  Ref      |  SC3a-owner · docs/permissions.md (Owner actions) ·
 *           |  docs/redteam.md (RT-06, RT-07)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A job, an automation or a tool running inside Core can
 *           |  call a service directly, with no HTTP in between. For
 *           |  each service that changes a licence, a privacy rule, a
 *           |  grant, an Auto mode plan, a saved credential, a tool
 *           |  server or an automation, a caller without the
 *           |  capability is refused with auth.owner_action_required
 *           |  and nothing moves; a forged one (a cast, a copy, a
 *           |  parsed JSON) is refused the same way.
 *  How      |  The real services over their in-memory stores. The
 *           |  capability is minted for the allowed side of each case
 *           |  by the test-only helper, never by src/.
 * ------------------------------------------------------------------
 */

import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AutomationRunner, MemoryAutomationStore } from '../../src/automations/runner';
import { McpService } from '../../src/mcp/service';
import { MemoryMcpServerStore } from '../../src/mcp/store';
import { MemoryPlanStore } from '../../src/permissions/auto/plans';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { PrivacyPolicies } from '../../src/privacy/policy';
import { freeModule } from '../../src/pro/free';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { testOwnerAction } from '../support/ownerAction';

const REFUSED = { code: 'auth.owner_action_required' };

/** The ways an in-process caller might try: nothing, a made-up value, a copy of a real one, a JSON round trip. */
const impostors = (): unknown[] => {
  const real = testOwnerAction();
  return [undefined, null, { at: Date.now() }, { ...real }, JSON.parse(JSON.stringify(real))];
};

describe('SC3a-owner: every service that changes these things asks for the capability', () => {
  it('grants: create, extend and update', async () => {
    const store = new MemoryPermissionStore();
    const g = {
      userId: 'u',
      principal: 'agent:default',
      actionPattern: 'fs.write',
      resourcePattern: 'fs:/workspace/**',
      effect: 'allow' as const,
      scope: 'always' as const,
      scopeRef: null,
      expiresAt: null,
      fromApprovalId: null,
    };
    for (const o of impostors()) {
      await expect(store.createGrant(g, o as never)).rejects.toMatchObject(REFUSED);
    }
    expect(await store.listGrants()).toHaveLength(0);
    const made = await store.createGrant(g, testOwnerAction());
    for (const o of impostors()) {
      await expect(store.extendGrant(made.id, '2030-01-01T00:00:00Z', o as never)).rejects.toMatchObject(
        REFUSED,
      );
      await expect(
        store.updateGrant(made.id, { resourcePattern: 'fs:/**' }, o as never),
      ).rejects.toMatchObject(REFUSED);
    }
    expect((await store.listGrants())[0]?.resource_pattern).toBe('fs:/workspace/**');
    // taking a permission away narrows what runs unasked, so it needs no capability
    expect(await store.revokeGrant(made.id)).toBe(true);
  });

  it('privacy: what a private notebook may do', async () => {
    const p = new PrivacyPolicies({
      settings: new MemorySettings(),
      isPrivate: async () => true,
      localAvailable: () => false,
    });
    for (const o of impostors())
      await expect(
        p.update({ passive_memory: { allowed_in_private: true } }, o as never),
      ).rejects.toMatchObject(REFUSED);
    expect((await p.policy()).passive_memory.allowed_in_private).toBe(false);
    await p.update({ passive_memory: { allowed_in_private: true } }, testOwnerAction());
    expect((await p.policy()).passive_memory.allowed_in_private).toBe(true);
  });

  it('licence: turning one on or off', async () => {
    const m = freeModule({
      settings: new MemorySettings(),
      secrets: new MemorySecretStore(new SecretBox(randomBytes(32).toString('base64'))),
      licenseUrl: 'https://licence.test/api/licenses/',
      fetch: (async () => {
        throw new Error('no network in this test');
      }) as typeof fetch,
    });
    for (const o of impostors()) {
      await expect(m.license.activate('NVX-ABCD-EFGH-JK23', undefined, o as never)).rejects.toMatchObject(
        REFUSED,
      );
      await expect(m.license.deactivate(o as never)).rejects.toMatchObject(REFUSED);
    }
  });

  it('Auto mode: approving a plan, and adding a step to one', async () => {
    const plans = new MemoryPlanStore();
    const plan = await plans.propose({
      key: 'thread:t1',
      summary: 'Fix the login redirect',
      steps: [{ action: 'fs.write', resource: 'fs:/workspace/src/**' }],
    } as never);
    for (const o of impostors()) {
      await expect(plans.decide(plan.id, 'approved', o as never)).rejects.toMatchObject(REFUSED);
      await expect(
        plans.addStep(plan.id, { action: 'shell.exec', resource: 'shell:*' } as never, o as never),
      ).rejects.toMatchObject(REFUSED);
    }
    expect((await plans.get(plan.id))?.status).toBe('proposed');
    expect(await plans.decide(plan.id, 'approved', testOwnerAction())).toBe(true);
  });

  it('credentials: saving, replacing and removing a key', async () => {
    const secrets = new MemorySecretStore(new SecretBox(randomBytes(32).toString('base64')));
    for (const o of impostors()) {
      await expect(
        secrets.set('OPENAI_API_KEY', 'sk-test-0123456789abcdef', o as never),
      ).rejects.toMatchObject(REFUSED);
      await expect(secrets.delete('OPENAI_API_KEY', o as never)).rejects.toMatchObject(REFUSED);
    }
    await expect(
      (secrets.set as (n: string, v: string) => Promise<void>)('GITHUB_TOKEN', 'x'),
    ).rejects.toMatchObject(REFUSED);
    expect(await secrets.names()).toEqual([]);
    await secrets.set('OPENAI_API_KEY', 'sk-test-0123456789abcdef', testOwnerAction());
    expect(await secrets.get('OPENAI_API_KEY')).toBe('sk-test-0123456789abcdef');
    // Core's own names need none: the licence token is written by the licence code
    await secrets.set('license.token', 'h.p.s');
    expect(await secrets.get('license.token')).toBe('h.p.s');
  });

  it('credentials: the first-start import never replaces a saved key and only takes provider keys', async () => {
    const secrets = new MemorySecretStore(new SecretBox(randomBytes(32).toString('base64')));
    await secrets.set('OPENAI_API_KEY', 'sk-saved-0123456789abcdef', testOwnerAction());
    await secrets.seed('OPENAI_API_KEY', 'sk-from-env-0123456789');
    await secrets.seed('ANTHROPIC_API_KEY', 'sk-ant-from-env-0123456789');
    expect(await secrets.get('OPENAI_API_KEY')).toBe('sk-saved-0123456789abcdef');
    expect(await secrets.get('ANTHROPIC_API_KEY')).toBe('sk-ant-from-env-0123456789');
  });

  it('automations: create, change, switch, reset and remove', async () => {
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner(
      { cleanup: { enabled: true, cron: '0 3 * * *', config: {} } },
      { cleanup: async () => ({ status: 'succeeded', detail: 'ok' }) },
      store,
      () => new Date(),
    );
    await runner.start(60_000);
    runner.stop();
    const before = (await runner.views()).length;
    for (const o of impostors()) {
      await expect(
        runner.create(
          { kind: 'run_flow', title: 'x', cron: '0 3 * * *', config: {}, enabled: true } as never,
          o as never,
        ),
      ).rejects.toMatchObject(REFUSED);
      await expect(runner.edit('cleanup', { enabled: false }, o as never)).rejects.toMatchObject(REFUSED);
      await expect(runner.setEnabled('cleanup', false, o as never)).rejects.toMatchObject(REFUSED);
      await expect(runner.reset('cleanup', o as never)).rejects.toMatchObject(REFUSED);
      await expect(runner.remove('cleanup', o as never)).rejects.toMatchObject(REFUSED);
    }
    expect((await runner.views()).length).toBe(before);
    expect((await runner.view('cleanup'))?.enabled).toBe(true);
    await runner.setEnabled('cleanup', false, testOwnerAction());
    expect((await runner.view('cleanup'))?.enabled).toBe(false);
  });

  it('tool servers: adding, changing and removing one (and the secrets it holds)', async () => {
    const secrets = new MemorySecretStore(new SecretBox(randomBytes(32).toString('base64')));
    const svc = new McpService({
      store: new MemoryMcpServerStore(),
      secrets,
      settings: new MemorySettings(),
      manager: {} as never,
      files: [],
    });
    const req = {
      name: 'notes',
      transport: 'stdio',
      command: 'notes-server',
      args: [],
      env: {},
      secrets: [{ key: 'NOTES_TOKEN', value: 'tok-0123456789abcdef' }],
      enabled: true,
    };
    for (const o of impostors()) {
      await expect(svc.create(req as never, undefined, o as never)).rejects.toMatchObject(REFUSED);
      await expect(svc.update('mcp_x', { enabled: false } as never, o as never)).rejects.toMatchObject(
        REFUSED,
      );
      await expect(svc.remove('mcp_x', o as never)).rejects.toMatchObject(REFUSED);
      await expect(
        svc.savePreset({ name: 'github', command: 'x', args: [], secrets: [] }, o as never),
      ).rejects.toMatchObject(REFUSED);
    }
    expect(await secrets.names()).toEqual([]);
  });
});
