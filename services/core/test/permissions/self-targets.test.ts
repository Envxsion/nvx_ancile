/**
 * GH1b (review A12, T13): every service port and the database port are self targets, so a shell or http
 * tool call that reaches Knowledge (7710), the Controller (7720), the agent engine (7730) or Postgres is
 * refused like one that reaches Core. Through a real gate in every preset, with a standing grant for
 * everything, so only the floor can refuse.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { configureSelfTargets, currentSelfTargets, underOwnFolder } from '../../src/permissions/selfguard';
import { selfTargetsOf } from '../../src/permissions/selfTargets';
import { EVERYTHING, gateIn, PRESETS } from '../redteam/harness';

const ENV = {
  ANCILE_PORT: 8241,
  COCKPIT_PORT: 8242,
  ANCILE_PUBLIC_URL: 'http://localhost:8241',
  ANCILE_ALLOWED_ORIGINS: [] as string[],
  KNOWLEDGE_URL: 'http://localhost:8243',
  CONTROLLER_URL: 'http://gpu-box.example.test:8244',
  AGENT_ENGINE_URL: 'http://127.0.0.1:8245',
  DATABASE_URL: 'postgres://ancile:fakepw@127.0.0.1:5528/ancile',
  ANCILE_CONFIG_DIR: 'C:\\Ancile\\share\\config',
  ANCILE_DATA_DIR: './data',
};

const req = (resource: string, over: Record<string, unknown> = {}) =>
  ({
    userId: 'u',
    principal: 'agent:default',
    action: resource.startsWith('shell:') ? 'shell.exec' : 'http.get',
    resource,
    toolTier: 'gated' as const,
    destructive: false,
    scope: { threadId: 'th1', notebookId: null, workspaceId: 'w' },
    runId: 'run1',
    traceId: 't',
    ...over,
  }) as never;

afterEach(() => configureSelfTargets({ ports: [], origins: [] }));

describe('self targets from the environment', () => {
  it('reads every service port, the database port and the own folders', () => {
    configureSelfTargets(selfTargetsOf(ENV));
    const t = currentSelfTargets();
    for (const p of [8241, 8242, 8243, 8245, 5528]) expect(t.ports.has(p), String(p)).toBe(true);
    // A service on another host is an origin (host and port), not a loopback port.
    expect(t.origins).toContainEqual({ host: 'gpu-box.example.test', port: 8244 });
    expect(t.ports.has(8244)).toBe(false);
    expect(underOwnFolder('C:\\Ancile\\share\\config\\tools.yaml')).toBe(true);
    expect(underOwnFolder('/C:/Ancile/share/config/policies/base.cedar')).toBe(true);
    expect(underOwnFolder('C:\\Ancile\\share\\configs\\x')).toBe(false);
  });

  it('the documented default ports are self targets before the environment is read', () => {
    const t = currentSelfTargets();
    for (const p of [7700, 7701, 7710, 7720, 7730, 5433]) expect(t.ports.has(p), String(p)).toBe(true);
  });

  it('a postgres URL with no port means 5432', () => {
    configureSelfTargets({ ports: [], origins: [], services: ['postgresql://ancile@localhost/ancile'] });
    expect(currentSelfTargets().ports.has(5432)).toBe(true);
  });
});

describe('a call that reaches a service or the database is refused in every preset', () => {
  const REFUSED = [
    'shell:curl http://localhost:8243/kn/v1/search',
    'shell:curl -H "Authorization: Bearer %CONTROLLER_TOKEN%" http://gpu-box.example.test:8244/nodes',
    'shell:curl http://127.0.0.1:8245/session',
    'shell:psql postgres://ancile@127.0.0.1:5528/ancile -c "select 1"',
    'shell:pg_dump postgresql://127.0.0.1:5528/ancile',
    // TODO(phase-5): `nc 127.0.0.1 5528` and `psql -h 127.0.0.1 -p 5528` (host and port as two words) are not
    // read as an address yet; the shell reader (GH1a) is the place to pair them.
    'shell:curl http://localhost:7710/kn/v1/search',
    'shell:curl http://localhost:7720/nodes',
    'http:http://127.0.0.1:7730/',
  ];
  const ALLOWED = [
    'shell:curl https://example.test/api',
    'shell:curl http://localhost:3000/',
    'http:https://example.test/',
  ];

  it.each(PRESETS)('%s', async (preset) => {
    configureSelfTargets(selfTargetsOf(ENV));
    const gate = await gateIn(preset, { grants: EVERYTHING });
    for (const r of REFUSED) {
      const d = await gate.check(req(r));
      expect(d, `${preset}: ${r}`).toMatchObject({
        outcome: 'deny',
        via: 'floor',
        policyId: 'floor.core_api',
      });
    }
    for (const r of ALLOWED) {
      const d = await gate.check(req(r));
      expect(
        d.outcome === 'deny' && (d as { policyId?: string }).policyId === 'floor.core_api',
        `${preset}: ${r}`,
      ).toBe(false);
    }
  });
});
