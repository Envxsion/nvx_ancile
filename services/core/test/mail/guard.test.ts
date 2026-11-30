/**
 * ------------------------------------------------------------------
 *  Title    |  Agent mail: the fixed check on a message to another thread
 *  Ref      |  AM1 · design note: agent mail rule 2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Inside one notebook a message goes in Balanced and Auto
 *           |  and asks in Manual; to another notebook it asks; into or
 *           |  out of a private notebook it asks, whatever the tier;
 *           |  where privacy cannot be told it asks. A thread that does
 *           |  not exist is the tool's to report, not an ask.
 *  How      |  The real MailGuard over the in-memory mailbox, with the
 *           |  autonomy tier chosen by each test.
 * ------------------------------------------------------------------
 */

import type { AutonomyTier } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { MAIL_RULES, MailGuard } from '../../src/mail/guard';
import type { FixedCall } from '../../src/permissions/fixed';
import { NOTEBOOKS, THREADS, world } from './support';

const call = (
  w: ReturnType<typeof world>,
  from: string,
  to: string,
  tier: AutonomyTier,
): [MailGuard, FixedCall] => [
  new MailGuard({ mail: w.mail, autonomy: { for: () => ({ tier }) } }),
  {
    action: 'thread.message',
    resource: `thread:${to}`,
    tool: 'thread_message',
    args: { to, text: 'hello' },
    scope: {
      threadId: from,
      notebookId: w.threads.rows.get(from)?.notebook_id ?? null,
      workspaceId: 'wsp_1',
    },
    effective: null,
    runId: 'run_1',
    fresh: true,
  },
];

const verdict = async (w: ReturnType<typeof world>, from: string, to: string, tier: AutonomyTier) => {
  const [guard, c] = call(w, from, to, tier);
  return guard.evaluate(c);
};

describe('a message inside one notebook', () => {
  it('goes without asking in Balanced and in Auto', async () => {
    const w = world();
    expect(await verdict(w, THREADS.drift, THREADS.writing, 'balanced')).toBeNull();
    expect(await verdict(w, THREADS.drift, 'Writing', 'auto')).toBeNull();
  });

  it('asks in Manual, every time', async () => {
    const w = world();
    expect(await verdict(w, THREADS.drift, THREADS.writing, 'manual')).toMatchObject({
      verdict: 'ask',
      rule: MAIL_RULES.manual,
    });
  });
});

describe('a message to another notebook', () => {
  it('asks in every tier, and names where it goes', async () => {
    const w = world();
    for (const tier of ['manual', 'balanced', 'auto'] as const) {
      const v = await verdict(w, THREADS.drift, THREADS.old, tier);
      expect(v).toMatchObject({ verdict: 'ask', rule: MAIL_RULES.other_notebook });
      expect(v?.reason).toContain('Old notes');
    }
  });

  it('asks for a thread that is in no notebook, from one that is in one', async () => {
    const w = world();
    expect(await verdict(w, THREADS.drift, THREADS.loose, 'auto')).toMatchObject({
      rule: MAIL_RULES.other_notebook,
    });
  });
});

describe('a message into or out of a private notebook', () => {
  it('asks in every tier, saying which way it crosses', async () => {
    const w = world();
    for (const tier of ['manual', 'balanced', 'auto'] as const) {
      const into = await verdict(w, THREADS.drift, THREADS.vault, tier);
      expect(into).toMatchObject({ verdict: 'ask', rule: MAIL_RULES.private });
      expect(into?.reason).toContain('into a private notebook');
      const out = await verdict(w, THREADS.vault, THREADS.drift, tier);
      expect(out).toMatchObject({ verdict: 'ask', rule: MAIL_RULES.private });
      expect(out?.reason).toContain('out of a private notebook');
    }
  });

  it('asks when one thread keeps its data here by its own scope, in the same notebook', async () => {
    const w = world();
    w.keeps.add(THREADS.writing);
    expect(await verdict(w, THREADS.drift, THREADS.writing, 'auto')).toMatchObject({
      rule: MAIL_RULES.private,
    });
  });

  it('does not ask again between two threads of the same private notebook: nothing crosses', async () => {
    const w = world();
    w.threads.rows.set(THREADS.twin, {
      id: THREADS.twin,
      title: 'Second vault thread',
      notebook_id: NOTEBOOKS.vault,
      workspace_id: 'wsp_1',
      settings: {},
    });
    w.keeps.add(THREADS.twin);
    expect(await verdict(w, THREADS.vault, THREADS.twin, 'balanced')).toBeNull();
    // Manual still asks, as it does everywhere.
    expect(await verdict(w, THREADS.vault, THREADS.twin, 'manual')).toMatchObject({
      rule: MAIL_RULES.manual,
    });
  });

  it('asks when privacy cannot be told, even inside one notebook: any doubt counts as private', async () => {
    const w = world();
    w.breakScopes();
    expect(await verdict(w, THREADS.drift, THREADS.writing, 'auto')).toMatchObject({
      verdict: 'ask',
      rule: MAIL_RULES.private,
    });
  });
});

describe("what is not the guard's to judge", () => {
  it('lets a call to a thread that does not exist through to the tool, which says so', async () => {
    const w = world();
    expect(await verdict(w, THREADS.drift, 'thr_NOSUCHTHREAD0000000000001', 'manual')).toBeNull();
    expect(await verdict(w, THREADS.drift, 'No such title', 'manual')).toBeNull();
  });

  it('ignores every other action', async () => {
    const w = world();
    const [guard, c] = call(w, THREADS.drift, THREADS.vault, 'manual');
    expect(await guard.evaluate({ ...c, action: 'fs.write' })).toBeNull();
  });
});
