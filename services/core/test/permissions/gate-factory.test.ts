/**
 * ------------------------------------------------------------------
 *  Title    |  Every gate is built by the one factory
 *  Ref      |  permissions/factory.ts
 *           |  architecture review (six hand-copied gates)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Six gates were built by hand in main.ts, and two had
 *           |  lost checks the root gate has: the code editor's (no
 *           |  Auto mode, MCP guard or project reach) and Claude Code
 *           |  as a model's (also no scopes and no private-notebook
 *           |  rule). Holds the rule that came out of it: a profile
 *           |  names every check its gate leaves out, with a reason,
 *           |  and a gate has every other check the root has.
 *  How      |  Profiles are read for their omissions. A gate is built
 *           |  from a fully loaded root with a spy in place of the real
 *           |  constructor, and compared key by key. The checks that
 *           |  were missing are then run on real gates: the scope, the
 *           |  private-notebook rule, the MCP guard and a limited
 *           |  folder's reach. A file scan holds that nothing but the
 *           |  factory builds a gate.
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { EffectiveScope } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import {
  type CheckName,
  GATE,
  type GateProfile,
  type GateRoot,
  type GateSite,
  gateFor,
} from '../../src/permissions/factory';
import type { Gate, GateRequest } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { DEFAULT_SCOPE } from '../../src/scopes/resolve';

/** Every check a root gate holds that a profile may name (the policy and the store are always there). */
const CHECKS = [
  'autonomy',
  'userRules',
  'onDecided',
  'scopes',
  'auto',
  'mcpTools',
  'mcpPrivate',
  'self',
  'harm',
  'fixed',
  'outbound',
  'taint',
  'harmIntent',
  'needToKnow',
] as const satisfies readonly Exclude<keyof GateRoot, 'policy' | 'store'>[];

const ALL: readonly CheckName[] = [...CHECKS, 'projectFolder'];

/** A root with every check set to a marker, so a gate that drops one shows. */
const loaded = (): GateRoot =>
  Object.fromEntries([
    ['policy', new BuiltinPolicy()],
    ['store', new MemoryPermissionStore()],
    ...CHECKS.map((k) => [k, { marker: k }]),
  ]) as unknown as GateRoot;

const site: GateSite = {
  workspaceRoot: '/workspace',
  fs: {} as never,
  projectFolder: (async () => null) as never,
};

/** The keys a gate was built with, by the spy that stands in for createGate. */
const built = (profile: GateProfile): string[] => {
  let keys: string[] = [];
  gateFor(loaded(), profile, site, (deps) => {
    keys = Object.keys(deps);
    return {} as Gate;
  });
  return keys.sort();
};

describe('profiles say what their gate leaves out', () => {
  const profiles = Object.values(GATE) as GateProfile[];

  it('each omission is a check that exists, with a one-line reason someone can check', () => {
    for (const p of profiles)
      for (const [check, why] of Object.entries(p.omits)) {
        expect(ALL, `${p.name} omits ${check}`).toContain(check);
        expect(typeof why, `${p.name}.${check}`).toBe('string');
        expect(why.length, `${p.name}.${check} reason`).toBeGreaterThan(40);
        expect(why, `${p.name}.${check} reason`).not.toMatch(/\n/);
      }
  });

  it('the omissions are exactly these, so a new one is a decision made in this file too', () => {
    const omitted = Object.fromEntries(profiles.map((p) => [p.name, Object.keys(p.omits).sort()]));
    expect(omitted).toEqual({
      root: [],
      folder: [],
      editor: ['auto'],
      model: ['auto', 'projectFolder'],
    });
  });

  it('a gate built from a profile has every check the root has, apart from the ones it names', () => {
    const everything = Object.keys({ ...loaded(), ...site }).sort();
    for (const p of profiles) {
      const want = everything.filter((k) => !(k in p.omits));
      expect(built(p), p.name).toEqual(want);
    }
    // The checks that were once missing are back.
    expect(built(GATE.editor)).toEqual(expect.arrayContaining(['mcpTools', 'projectFolder', 'scopes']));
    expect(built(GATE.model)).toEqual(
      expect.arrayContaining(['scopes', 'mcpPrivate', 'mcpTools', 'harm', 'outbound', 'fixed', 'taint']),
    );
  });

  it('a check added to the root reaches every gate without anyone listing it', () => {
    const root = { ...loaded(), anyNewCheck: { marker: 'new' } } as unknown as GateRoot;
    for (const p of profiles) {
      let keys: string[] = [];
      gateFor(root, p, site, (deps) => {
        keys = Object.keys(deps);
        return {} as Gate;
      });
      expect(keys, p.name).toContain('anyNewCheck');
    }
  });
});

describe('only the factory builds a gate', () => {
  // auto/evals.ts is the offline eval rig (in-memory stores, one Auto reviewer): it is not a gate Core runs.
  const EXEMPT = ['permissions/gate.ts', 'permissions/factory.ts', 'permissions/auto/evals.ts'];

  it('no source file but the gate, this factory and the offline eval rig calls createGate(', () => {
    const src = join(import.meta.dirname, '../../src');
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : [],
      );
    const hand = files(src)
      .map((f) => relative(src, f).split(sep).join('/'))
      .filter((f) => !EXEMPT.includes(f))
      .filter((f) => /\bcreateGate\(/.test(readFileSync(join(src, f), 'utf8')));
    expect(hand).toEqual([]);
  });
});

/* ---- the checks that were missing, on real gates ---- */

const person = (over: Partial<GateRequest>): GateRequest => ({
  userId: 'u',
  principal: 'agent:claude-code',
  action: 'fs.read',
  resource: 'fs:/workspace/a.md',
  toolTier: 'auto',
  destructive: false,
  scope: { threadId: 'thr_1', notebookId: 'nbk_1', workspaceId: 'wsp_1' },
  runId: null,
  traceId: 't',
  ...over,
});

const scopeWith = (
  over: Partial<EffectiveScope> & { network?: boolean; leaves?: boolean },
): EffectiveScope => ({
  notebook_id: 'nbk_1',
  thread_id: 'thr_1',
  private: false,
  scope: {
    ...DEFAULT_SCOPE,
    ...(over.network !== undefined && { network: over.network }),
    ...(over.leaves !== undefined && { data_leaves_machine: over.leaves }),
  },
  provenance: {} as never,
  clamped: [],
  tool_presets: [],
  ...(over.private !== undefined && { private: over.private }),
});

const root = (more: Partial<GateRoot> = {}): GateRoot => ({
  policy: new BuiltinPolicy(),
  store: new MemoryPermissionStore(),
  ...more,
});

describe('Claude Code as a model is held to the thread’s scope, as the root gate is', () => {
  const fetchCall = person({ action: 'web.fetch', resource: 'http:https://example.com' });

  it('a notebook with the network off refuses a fetch (it did not, with no scopes)', async () => {
    const scopes = { effective: async () => scopeWith({ network: false }) };
    const model = gateFor(root({ scopes }), GATE.model, { workspaceRoot: '/claude-model' });
    expect(await model.check(fetchCall)).toMatchObject({
      outcome: 'deny',
      via: 'scope',
      code: 'scope.network_off',
    });
    // The same call on a gate built the old way, with no scopes, is not refused by scope.
    const old = gateFor(root(), GATE.model, { workspaceRoot: '/claude-model' });
    expect(await old.check(fetchCall)).not.toMatchObject({ via: 'scope' });
  });

  it('a private notebook sends nothing to a tool server away from this computer', async () => {
    const scopes = { effective: async () => scopeWith({ private: true, leaves: false }) };
    const mcpPrivate = {
      check: async () => ({ ok: false as const, code: 'privacy.mcp_remote', reason: 'Not on this computer' }),
    };
    const model = gateFor(root({ scopes, mcpPrivate }), GATE.model, { workspaceRoot: '/claude-model' });
    expect(
      await model.check(person({ action: 'mcp.linear.search', resource: 'mcp:linear/search' })),
    ).toMatchObject({ outcome: 'deny', code: 'privacy.mcp_remote' });
  });
});

describe('the MCP guard holds on the editor’s gate and the model’s, not only the root’s', () => {
  const changed = {
    check: async () => ({
      ok: false as const,
      code: 'mcp.tools_changed' as const,
      reason: 'linear added a tool',
    }),
  };
  for (const profile of [GATE.editor, GATE.model]) {
    it(`${profile.name}: a tool changed since it was approved is refused`, async () => {
      const g = gateFor(root({ mcpTools: changed }), profile, { workspaceRoot: '/workspace' });
      expect(
        await g.check(
          person({ action: 'mcp.linear.search', resource: 'mcp:linear/search', toolTier: 'gated' }),
        ),
      ).toMatchObject({ outcome: 'deny', via: 'mcp_changed', code: 'mcp.tools_changed' });
    });
  }
});

describe('the editor’s gate reads a limited folder’s reach, as an engine’s gate does', () => {
  const DIR = '/home/me/proj';
  const limited = { dir: DIR, roots: [`${DIR}/src`] };
  const save = (path: string) =>
    person({
      principal: 'person:editor',
      action: 'fs.write',
      resource: `fs:${path}`,
      toolTier: 'gated',
    });

  it('a save in an excluded part asks, and one in an allowed part does not hit the floor', async () => {
    const g = gateFor(root(), GATE.editor, { workspaceRoot: DIR, projectFolder: async () => limited });
    expect(await g.check(save(`${DIR}/excluded/a.txt`))).toMatchObject({
      outcome: 'ask',
      rule: 'floor.limited_reach',
    });
    expect(await g.check(save(`${DIR}/src/a.ts`))).not.toMatchObject({ rule: 'floor.limited_reach' });
  });

  it('with no project folder given, the excluded part is not asked about by the floor', async () => {
    const g = gateFor(root(), GATE.editor, { workspaceRoot: DIR });
    expect(await g.check(save(`${DIR}/excluded/a.txt`))).not.toMatchObject({ rule: 'floor.limited_reach' });
  });
});
