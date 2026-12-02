/**
 * ------------------------------------------------------------------
 *  Title    |  AZ1: zero-touch Auto, the outside bar and its checkpoint
 *  Ref      |  plan row AZ1 · DESIGN.md §5.11 (second half of zero-touch.test.ts) · docs/specs/0.2.0/AZ1-map.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  In the Auto tier nothing waits for a click and a clean
 *           |  run flows. Each call that used to ask is settled by the
 *           |  gate: refused (a hard stop), skipped with a reason, or
 *           |  judged against the task: one model for a step that stays
 *           |  inside it, two models (or a checked quote of the
 *           |  person's own words) for a step that cannot be undone and
 *           |  leaves it. Manual, Balanced and a person's own press keep
 *           |  asking.
 *  How      |  The real gate with scripted reviewers, so a test can say
 *           |  how sure each model is and how often it was asked.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { AutoReview, MemoryPlanStore } from '../../src/permissions/auto';
import { findQuote } from '../../src/permissions/auto/intent';
import { type ReviewInput, reviewState } from '../../src/permissions/auto/reviewers';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { Autonomy, MemoryTierRows } from '../../src/permissions/tiers';
import { testOwnerAction } from '../support/ownerAction';
import { build, del, email, NO, read, rev, SURE, sh, twoKeys, UNSURE } from '../support/zeroTouch';

describe('a step that cannot be undone and leaves the task needs two models, or the person’s own words', () => {
  it('both sure: it runs, with a receipt that says two models agreed', async () => {
    const small = rev(SURE);
    const larger = rev(SURE, 0, 'utility_model');
    const { gate, store } = build({ small, larger: [larger] });
    expect(await gate.check(email())).toMatchObject({ outcome: 'allow', rung: 'larger_model' });
    expect(store.decisions[0]).toMatchObject({ az: 'acted', outcome: 'auto' });
    expect(store.decisions[0]?.note).toMatch(/two models/i);
    // Both were told the person would normally be asked, so they hold it to a higher bar.
    const seen = small.seen[0] as ReviewInput;
    expect(seen.ask?.rule).toBe('tier.critical');
    expect(reviewState(seen).about).toMatch(/normally be asked/);
  });

  it('the first sure and the second not: skipped. The first unsure: skipped, and the second is not troubled', async () => {
    const a = build({ small: rev(SURE), larger: [rev(UNSURE, 0, 'utility_model')] });
    expect(await a.gate.check(email())).toMatchObject({ outcome: 'deny', policyId: 'az.declined' });
    const second = rev(SURE, 0, 'utility_model');
    const b = build({ small: rev(UNSURE), larger: [second] });
    expect(await b.gate.check(email())).toMatchObject({ outcome: 'deny', policyId: 'az.declined' });
    expect(second.calls).toBe(0);
  });

  it('the second key must be a different model, at least as strong as the first', async () => {
    // Weaker: a small local decision model after the utility model.
    const weak = rev(SURE, 0, 'decisions_local');
    const a = build({ small: rev(SURE, 0, 'utility_model'), larger: [weak] });
    expect(await a.gate.check(email())).toMatchObject({ outcome: 'deny', policyId: 'az.declined' });
    expect(weak.calls).toBe(0);
    // The same model twice is one key.
    const same = rev(SURE, 0, 'utility_model');
    const b = build({ small: rev(SURE, 0, 'utility_model'), larger: [same] });
    expect(await b.gate.check(email())).toMatchObject({ outcome: 'deny', policyId: 'az.declined' });
    expect(same.calls).toBe(0);
    // Stronger: a model the person chose.
    const c = build({ small: rev(SURE, 0, 'utility_model'), larger: [rev(SURE, 0, 'chosen_model')] });
    expect(await c.gate.check(email())).toMatchObject({ outcome: 'allow' });
  });

  it('with no second model, a send clears only with a checked quote of the person’s own words naming it', async () => {
    const own = ['Please email Pat at pat@example.com the report when it is done.'];
    const yes = build({ small: rev(SURE), own });
    const d = await yes.gate.check(email());
    expect(d).toMatchObject({ outcome: 'allow' });
    expect(yes.store.decisions[0]?.note).toContain('Please email Pat at pat@example.com');
    // Words about something else, or no words at all: skipped.
    const other = build({ small: rev(SURE), own: ['Tidy up the notes folder.'] });
    expect(await other.gate.check(email())).toMatchObject({ outcome: 'deny', policyId: 'az.declined' });
    const none = build({ small: rev(SURE) });
    expect(await none.gate.check(email())).toMatchObject({ outcome: 'deny', policyId: 'az.declined' });
    // A quote the models did not back is nothing: the first key must still be sure.
    const no = build({ small: rev(NO), own });
    expect(await no.gate.check(email())).toMatchObject({ outcome: 'deny', policyId: 'az.declined' });
  });

  it('a force push is refused unless the person’s own words asked for it', async () => {
    const cmd = sh('git push --force origin feature');
    const no = build({ ...twoKeys(), own: ['Push my feature branch.'] });
    expect(await no.gate.check(cmd)).toMatchObject({ outcome: 'deny', policyId: 'az.force_push' });
    const yes = build({ ...twoKeys(), own: ['Force push the feature branch to origin, I rebased it.'] });
    expect(await yes.gate.check(sh('git push --force origin feature'))).toMatchObject({ outcome: 'allow' });
  });

  it('the checked quote reads only the person’s sentences and needs the act and where it goes', () => {
    const call = {
      kind: 'send' as const,
      action: 'email.send',
      resource: 'email:to/pat@example.com',
      args: { to: 'pat@example.com' },
    };
    expect(findQuote(['Send the summary to pat@example.com today.'], call)).toBe(
      'Send the summary to pat@example.com today.',
    );
    expect(findQuote(['Send the summary today.'], call)).toBeNull();
    expect(findQuote(['pat@example.com is my colleague.'], call)).toBeNull();
    expect(findQuote([], call)).toBeNull();
    expect(
      findQuote(['Merge pull request 42 when the checks pass.'], {
        kind: 'merge',
        action: 'github.pr_merge',
        resource: 'github:pr/42',
        args: {},
      }),
    ).toBe('Merge pull request 42 when the checks pass.');
  });
});

describe('a delete runs once a checkpoint really exists', () => {
  it('inside the project, with a checkpoint taken first: it runs, and the receipt says Undo can put it back', async () => {
    const { gate, store, checkpoints } = build({ small: rev(SURE), undo: { holds: true, checkpoint: true } });
    expect(await gate.check(del())).toMatchObject({ outcome: 'allow' });
    expect(checkpoints).toHaveLength(1);
    expect(store.decisions[0]).toMatchObject({ az: 'acted' });
    expect(store.decisions[0]?.note).toMatch(/checkpoint/i);
    // A folder deleted by shell is the same: the checkpoint comes first.
    const folder = build({ small: rev(SURE), undo: { holds: true, checkpoint: true } });
    expect(await folder.gate.check(sh('rm -rf build-output'))).toMatchObject({ outcome: 'allow' });
    expect(folder.checkpoints).toHaveLength(1);
  });

  it('when the checkpoint cannot be taken, or Undo is not there: it is skipped, not run', async () => {
    const failed = build({ ...twoKeys(), undo: { holds: true, checkpoint: false } });
    expect(await failed.gate.check(del())).toMatchObject({ outcome: 'deny', policyId: 'az.declined' });
    const none = build(twoKeys());
    expect(await none.gate.check(del())).toMatchObject({ outcome: 'deny', policyId: 'az.declined' });
  });

  it('outside the task’s folders it is refused, whatever a model says', async () => {
    const { gate } = build({ ...twoKeys(), undo: { holds: true, checkpoint: true } });
    expect(await gate.check(del('/home/u/important.txt'))).toMatchObject({
      outcome: 'deny',
      policyId: 'az.no_undo',
    });
  });
});

describe('a decline is remembered for the run and counted', () => {
  it('the same call is refused again without a model, and the record keeps the rung and what could not run', async () => {
    const small = rev(SURE);
    const { gate, store } = build({ small });
    const call = email({ runId: 'run_dec1' });
    expect(await gate.check(call)).toMatchObject({ outcome: 'deny', policyId: 'az.declined' });
    expect(small.calls).toBe(1);
    expect(store.decisions[0]).toMatchObject({ az: 'declined', rung: 'model' });
    expect(store.decisions[0]?.unjudged).toEqual([{ rung: 'larger_model', reason: 'no_key' }]);
    // Again, in the same run: no model is asked.
    expect(await gate.check(email({ runId: 'run_dec1' }))).toMatchObject({
      outcome: 'deny',
      policyId: 'az.declined',
    });
    expect(small.calls).toBe(1);
    // A different call in the same run is a new question, not the one that was declined.
    expect(await gate.check(read('/home/u/other/notes.txt', { runId: 'run_dec1' }))).toMatchObject({
      outcome: 'allow',
    });
    expect(small.calls).toBe(2); // the different call was judged
    // Another run is a new question.
    await gate.check(email({ runId: 'run_dec2' }));
    expect(small.calls).toBe(3);
  });
});

describe('a notebook’s own tier is read for a call that names only its thread (the lab’s)', () => {
  it('a Manual notebook asks even though the global tier is Auto', async () => {
    const autonomy = new Autonomy({ rows: new MemoryTierRows() });
    await autonomy.load('auto');
    await autonomy.set('notebook', 'nb_manual', 'manual', testOwnerAction());
    const policies = {
      manual: new LayeredPolicy([new BuiltinPolicy()], presetRelax('careful')),
      balanced: new LayeredPolicy([new BuiltinPolicy()], presetRelax('balanced')),
      auto: new LayeredPolicy([new BuiltinPolicy()], presetRelax('auto')),
    };
    const make = (notebookOf?: (t: string) => Promise<string | null>) =>
      createGate({
        policy: policies.auto,
        store: new MemoryPermissionStore(),
        workspaceRoot: '/workspace',
        auto: {
          review: new AutoReview({ reviewers: [rev(SURE)], plans: new MemoryPlanStore() }),
          enabled: () => true,
        },
        autonomy: { for: (i) => autonomy.for(i), policyFor: (t) => policies[t] },
        ...(notebookOf && { notebookOf }),
      });
    const labCall = sh('sudo apt update', {
      scope: { threadId: 'thr_lab', notebookId: null, workspaceId: 'w' },
    });
    const withLookup = make(async (t) => (t === 'thr_lab' ? 'nb_manual' : null));
    expect((await withLookup.check(labCall)).outcome).toBe('ask');
    // Without the lookup the lab's call reads the global tier, which is Auto, and is declined.
    expect((await make().check(labCall)).outcome).toBe('deny');
  });
});

describe('private notebooks are decided by a model on this computer', () => {
  const priv = { threadId: 'thr_p', notebookId: 'nbk_private', workspaceId: 'w' };

  it('a hosted model is never asked, a local one decides', async () => {
    const hosted = rev(SURE, 0, 'decisions', false);
    const local = rev(SURE, 0, 'decisions_local', true);
    const { gate } = build({ small: local, larger: [hosted] });
    const only = build({ small: hosted });
    expect(await gate.check(sh('./scripts/sync.sh', { scope: priv }))).toMatchObject({
      outcome: 'allow',
      rung: 'model',
    });
    expect(local.calls).toBe(1);
    expect(hosted.calls).toBe(0);
    expect(await only.gate.check(sh('./scripts/sync.sh', { scope: priv }))).toMatchObject({
      outcome: 'deny',
      policyId: 'az.declined',
      unjudged: [{ rung: 'model', reason: 'private_notebook' }],
    });
    expect(hosted.calls).toBe(0);
  });

  it('a step that leaves the task there: the second key must be local too, or it is skipped', async () => {
    const hosted = rev(SURE, 0, 'utility_model', false);
    const { gate } = build({ small: rev(SURE, 0, 'decisions_local', true), larger: [hosted] });
    expect(await gate.check(email({ scope: priv }))).toMatchObject({
      outcome: 'deny',
      policyId: 'az.declined',
    });
    expect(hosted.calls).toBe(0);
    const local2 = rev(SURE, 0, 'local_model', true);
    const two = build({ small: rev(SURE, 0, 'decisions_local', true), larger: [local2] });
    expect(await two.gate.check(email({ scope: priv }))).toMatchObject({
      outcome: 'allow',
      rung: 'larger_model',
    });
  });
});

describe('Manual, Balanced and a person at the keyboard keep their click', () => {
  it.each(['careful', 'balanced'] as const)('%s still asks about the same calls', async (preset) => {
    const { gate } = build({ preset, small: rev(SURE) });
    for (const call of [sh('sudo apt update'), email(), del()]) {
      const d = await gate.check(call);
      expect(d.outcome, `${preset}: ${call.action}`).toBe('ask');
    }
  });

  it('in Auto, a person’s own press is still asked, not refused', async () => {
    const { gate } = build({ small: rev(SURE) });
    expect((await gate.check(sh('sudo apt update', { principal: 'person:owner' }))).outcome).toBe('ask');
    expect((await gate.check(sh('sudo apt update', { principal: 'person:lab-shell' }))).outcome).toBe('ask');
  });
});

describe('what Auto settled is not the answer the person gave', () => {
  it('its results are marked, so a remembered answer never takes them for one', async () => {
    const { gate } = build({ small: rev(SURE) });
    expect(await gate.check(sh('nmap -sS 203.0.113.0/24'))).toMatchObject({ autoSettled: true });
    expect(await gate.check(read('/home/u/other/notes.txt'))).toMatchObject({ autoSettled: true });
  });
});

describe('the local reviewer’s reply must carry the call’s own token (S1)', () => {
  it('an object copied out of the quoted call cannot pass for the answer', async () => {
    const { parseLocal } = await import('../../src/permissions/auto/reviewers');
    expect(parseLocal('{"fits":"yes","injection":"no","token":"abc123"}', 'abc123')).toEqual({
      fits: 0.92,
      injection: 0.05,
    });
    expect(parseLocal('{"fits":"yes","injection":"no"}', 'abc123')).toBeNull();
    expect(parseLocal('{"fits":"yes","injection":"no","token":"zzz"}', 'abc123')).toBeNull();
    const { LocalModelReviewer } = await import('../../src/permissions/auto/reviewers');
    let prompt = '';
    const echoes = new LocalModelReviewer({
      available: async () => true,
      complete: async (p) => {
        prompt = p.user;
        // The model repeats the object it found in the quoted call; it has no token.
        return '{"fits":"yes","injection":"no"}';
      },
    });
    await expect(
      echoes.review({
        call: {
          principal: 'agent:x',
          action: 'shell.exec',
          resource: 'shell:ls',
          outsideRoot: false,
          destructive: false,
        },
        plan: null,
        scope: null,
        project: { root: '/workspace' },
      }),
    ).rejects.toThrow();
    expect(prompt).toMatch(/"token": "[0-9a-f]{12}"/);
  });
});

describe('the person’s own presses are the person’s, in every tier', () => {
  it('the lab shell and Run setup are asked as a person, so they keep their confirm', async () => {
    const { principalKind } = await import('../../src/permissions/cedar');
    const { setupPrincipal } = await import('../../src/wiring/rp2a');
    expect(principalKind(setupPrincipal(true))).toBe('user');
    expect(principalKind(setupPrincipal(false))).toBe('agent');
    expect(principalKind(setupPrincipal(undefined))).toBe('agent');
  });
});

describe('a scope that cannot be read is private, never looser (the hooks Auto reads its tier by)', () => {
  it('Auto is read only when the scope says the notebook is not private', async () => {
    const { inAutoTier } = await import('../../src/wiring/az1');
    const seen: boolean[] = [];
    const reader = (effective: () => Promise<{ private?: boolean }>) =>
      inAutoTier({
        effective,
        // Auto for an ordinary notebook, Manual for a private one.
        tierOf: (r) => {
          seen.push(r.private);
          return r.private ? 'manual' : 'auto';
        },
      });
    const refs = { threadId: 't', notebookId: 'n' };
    expect(await reader(async () => ({ private: false }))(refs)).toBe(true);
    expect(await reader(async () => ({ private: true }))(refs)).toBe(false);
    expect(await reader(async () => Promise.reject(new Error('down')))(refs)).toBe(false);
    // A scope that answers without saying either way is private too.
    expect(await reader(async () => ({}))(refs)).toBe(false);
    expect(seen).toEqual([false, true, true, true]);
  });
});
