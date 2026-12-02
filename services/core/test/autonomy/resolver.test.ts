/**
 * ------------------------------------------------------------------
 *  Title    |  R1: the one resolver, and the gate reading it per call
 *  Ref      |  spec R1 (Tests: the resolver)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every scope combination resolves to the narrowest
 *           |  setting (stricter or looser than a wider one) and says
 *           |  which scope decided; private notebooks; the old presets
 *           |  map onto the tiers and a saved hands_off reads as
 *           |  Balanced (never Auto: Auto asks nobody). The gate runs each call under its own tier's
 *           |  policy and turns Auto mode on only for Auto calls.
 * ------------------------------------------------------------------
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type AutonomySettings,
  type AutonomyTier,
  DEFAULT_AUTONOMY,
  PRESET_OF_TIER,
  readPreset,
  resolveAutonomy,
  tierOfPreset,
} from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { AutoReview, MemoryPlanStore, type Reviewer } from '../../src/permissions/auto';
import { loadCedarEvaluator } from '../../src/permissions/cedar';
import type { PolicyEvaluator } from '../../src/permissions/decide';
import { createGate, type GateRequest } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { Autonomy, MemoryTierRows } from '../../src/permissions/tiers';
import { testOwnerAction } from '../support/ownerAction';

const TIERS: AutonomyTier[] = ['manual', 'balanced', 'auto'];

const settings = (over: Partial<AutonomySettings> = {}): AutonomySettings => ({
  ...structuredClone(DEFAULT_AUTONOMY),
  ...over,
});

describe('resolveAutonomy: the narrowest setting wins', () => {
  it('falls back to the setting for everywhere, and says so', () => {
    const r = resolveAutonomy(settings({ global: 'manual' }), { threadId: 't1', notebookId: 'n1' });
    expect(r).toEqual({
      tier: 'manual',
      scope: 'global',
      target_id: null,
      reason: 'Manual, the setting for everywhere',
    });
  });

  it('every combination of thread, notebook, private and global resolves to the narrowest that is set', () => {
    for (const g of TIERS)
      for (const p of [null, ...TIERS])
        for (const n of [null, ...TIERS])
          for (const t of [null, ...TIERS])
            for (const isPrivate of [false, true]) {
              const s = settings({
                global: g,
                private: p,
                notebooks: n ? { n1: n } : {},
                threads: t ? { t1: t } : {},
              });
              const r = resolveAutonomy(s, { threadId: 't1', notebookId: 'n1', private: isPrivate });
              const want = t
                ? { tier: t, scope: 'thread' }
                : n
                  ? { tier: n, scope: 'notebook' }
                  : isPrivate && p
                    ? { tier: p, scope: 'private' }
                    : { tier: g, scope: 'global' };
              expect(r).toMatchObject(want);
            }
  });

  it('a narrower scope wins whether it is stricter or looser than a wider one', () => {
    const stricter = settings({ global: 'auto', threads: { t1: 'manual' } });
    expect(resolveAutonomy(stricter, { threadId: 't1' })).toMatchObject({ tier: 'manual', scope: 'thread' });
    const looser = settings({ global: 'manual', notebooks: { n1: 'auto' } });
    expect(resolveAutonomy(looser, { notebookId: 'n1' })).toMatchObject({
      tier: 'auto',
      scope: 'notebook',
      reason: 'Auto, set for this notebook',
    });
  });

  it('every private notebook applies only to a private notebook with nothing narrower set', () => {
    const s = settings({ global: 'auto', private: 'manual', notebooks: { n2: 'balanced' } });
    expect(resolveAutonomy(s, { notebookId: 'n1', private: true })).toMatchObject({
      tier: 'manual',
      scope: 'private',
    });
    expect(resolveAutonomy(s, { notebookId: 'n1', private: false })).toMatchObject({
      tier: 'auto',
      scope: 'global',
    });
    expect(resolveAutonomy(s, { notebookId: 'n2', private: true })).toMatchObject({
      tier: 'balanced',
      scope: 'notebook',
    });
  });

  it('another thread or notebook does not leak its setting', () => {
    const s = settings({ global: 'balanced', threads: { t9: 'auto' }, notebooks: { n9: 'manual' } });
    expect(resolveAutonomy(s, { threadId: 't1', notebookId: 'n1' }).tier).toBe('balanced');
  });
});

describe('the old presets map onto the tiers', () => {
  it('careful is Manual, balanced Balanced, auto Auto; hands_off folds into Balanced', () => {
    expect(tierOfPreset('careful')).toBe('manual');
    expect(tierOfPreset('balanced')).toBe('balanced');
    expect(tierOfPreset('auto')).toBe('auto');
    // Folding it into Auto would hand an old setting a mode that never asks (AZ1); Balanced never widens what runs unasked.
    expect(tierOfPreset('hands_off')).toBe('balanced');
    expect(tierOfPreset(undefined)).toBe('balanced');
    expect(tierOfPreset('something-else')).toBe('balanced');
  });

  it('a saved hands_off still reads, as the Balanced preset; each tier runs its own preset', () => {
    expect(readPreset('hands_off')).toBe('balanced');
    expect(readPreset('careful')).toBe('careful');
    expect(PRESET_OF_TIER).toEqual({ manual: 'careful', balanced: 'balanced', auto: 'auto' });
  });
});

describe('Autonomy: the settings at rest', () => {
  it('sets and clears a tier, keeps the rows, and needs the person', async () => {
    const rows = new MemoryTierRows();
    const a = new Autonomy({ rows });
    await a.load('balanced');
    await a.set('thread', 'thr_1', 'auto', testOwnerAction());
    await a.set('notebook', 'nbk_1', 'manual', testOwnerAction());
    await a.set('private', null, 'manual', testOwnerAction());
    expect(a.for({ threadId: 'thr_1', notebookId: 'nbk_1' })).toMatchObject({
      tier: 'auto',
      scope: 'thread',
    });
    // Read back from the rows, as after a restart.
    const again = new Autonomy({ rows });
    await again.load('balanced');
    expect(again.settings()).toEqual({
      global: 'balanced',
      private: 'manual',
      notebooks: { nbk_1: 'manual' },
      threads: { thr_1: 'auto' },
    });
    await again.set('thread', 'thr_1', null, testOwnerAction());
    expect(again.for({ threadId: 'thr_1', notebookId: 'nbk_1' })).toMatchObject({
      tier: 'manual',
      scope: 'notebook',
    });
    await expect(again.set('thread', 'thr_2', 'auto', null)).rejects.toMatchObject({
      code: 'auth.owner_action_required',
    });
    await expect(again.set('thread', '../x', 'auto', testOwnerAction())).rejects.toMatchObject({
      code: 'autonomy.tier_invalid',
    });
  });

  it('the global tier follows the permission preset; a purge forgets a thread', async () => {
    const changes: unknown[] = [];
    const a = new Autonomy({ rows: new MemoryTierRows(), onChanged: (c) => changes.push(c) });
    await a.load('balanced');
    a.setGlobal('auto');
    expect(a.for({}).tier).toBe('auto');
    await a.set('thread', 'thr_1', 'manual', testOwnerAction());
    await a.forget('thread', 'thr_1');
    expect(a.for({ threadId: 'thr_1' }).tier).toBe('auto');
    expect(changes).toContainEqual({ scope: 'global', target_id: null, tier: 'auto' });
  });
});

/* ---- the gate reads each call's tier ---------------------------------------------- */

const DIR = join(__dirname, '../../../../config/policies');
async function tierPolicies(): Promise<Map<AutonomyTier, PolicyEvaluator>> {
  const files: Record<string, string> = {};
  for (const f of await readdir(DIR))
    if (f.endsWith('.cedar')) files[f] = await readFile(join(DIR, f), 'utf8');
  const out = new Map<AutonomyTier, PolicyEvaluator>();
  for (const t of TIERS) out.set(t, await loadCedarEvaluator({ files, preset: PRESET_OF_TIER[t] }));
  return out;
}

const yes: Reviewer & { calls: number } = {
  id: 'fake',
  local: true,
  calls: 0,
  async available() {
    return true;
  },
  async review() {
    this.calls++;
    return { p_fits: 0.99, p_injection: 0, cost_usd: 0 };
  },
};

const shell = (threadId: string, command = './scripts/build.sh'): GateRequest => ({
  userId: 'u',
  principal: 'agent:default',
  action: 'shell.exec',
  resource: `shell:${command}`,
  tool: 'Bash',
  args: { command },
  toolTier: 'gated',
  destructive: false,
  scope: { threadId, notebookId: null, workspaceId: 'w' },
  runId: `run_${threadId}`,
  traceId: 't',
});

describe('the gate runs each call under its own tier', async () => {
  const policies = await tierPolicies();
  const autonomy = new Autonomy({ rows: new MemoryTierRows() });
  await autonomy.load('balanced');
  await autonomy.set('thread', 'thr_manual', 'manual', testOwnerAction());
  await autonomy.set('thread', 'thr_auto', 'auto', testOwnerAction());
  const review = new AutoReview({ reviewers: [yes], plans: new MemoryPlanStore() });
  const gate = createGate({
    policy: policies.get('balanced') as PolicyEvaluator,
    store: new MemoryPermissionStore(),
    workspaceRoot: '/workspace',
    // The global switch says off: only the call's tier may turn the reviewer on.
    auto: { review, enabled: () => false },
    autonomy: {
      for: (i) => autonomy.for(i),
      policyFor: (t) => policies.get(t) as PolicyEvaluator,
    },
  });

  it('Manual runs the careful policy: a shell command is critical and asks', async () => {
    expect(await gate.check(shell('thr_manual'))).toMatchObject({ outcome: 'ask', tier: 'critical' });
  });

  it('Balanced asks once per pattern, and no reviewer is asked', async () => {
    const before = yes.calls;
    expect(await gate.check(shell('thr_other'))).toMatchObject({ outcome: 'ask', tier: 'gated' });
    expect(yes.calls).toBe(before);
  });

  it('Auto lets the reviewer settle the same call, in its thread only', async () => {
    expect(await gate.check(shell('thr_auto'))).toMatchObject({ outcome: 'allow', rung: 'model' });
    expect(yes.calls).toBeGreaterThan(0);
  });

  it('a block floor still refuses in every tier, Auto included', async () => {
    for (const t of ['thr_manual', 'thr_other', 'thr_auto'])
      expect(await gate.check(shell(t, 'mkfs.ext4 /dev/sda1'))).toMatchObject({ outcome: 'deny' });
  });
});
