/**
 * ------------------------------------------------------------------
 *  Title    |  CC5 item 1: writing a handoff pack
 *  Ref      |  CC5 · services/core/src/handoff
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A pack is written on request from a thread's task
 *           |  state (or from a summary of the thread when the state is
 *           |  thin, or from the person's own words), carries the
 *           |  repository's commit and the sources it leans on, and
 *           |  has every secret masked before it is kept.
 *  How      |  The real routes and service over the in-memory Core's
 *           |  threads and task state; fakes only, no model.
 * ------------------------------------------------------------------
 */

import type { HandoffPackView } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RepoProbe } from '../../src/handoff/repo';
import { type Harness, harness } from '../support/harness';
import { packKit, turn, writeState } from './support';

vi.setConfig({ testTimeout: 15_000 });

let h: Harness;
afterEach(async () => h?.close());

const REPO: RepoProbe = {
  now: async () => ({
    root: '/work/app',
    head: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
    branch: 'main',
    dirty: true,
  }),
  between: async () => ({ commits: [], total: 0 }),
};

/** A thread with a state that says something: a goal, two decisions, a question, a to-do, the next step. */
async function workedThread(kit?: (h: Harness) => Partial<Parameters<typeof packKit>[1]>) {
  h = await harness({ taskState: {} });
  const t = await h.newThread();
  const a = await turn(h, t, 'Move the budget tracker to the new cookie name');
  await writeState(h, a.run_id, [
    {
      kind: 'goal.set',
      payload: { text: 'Rename the session cookie without logging anyone out', source: 'person' },
      trust: 'person',
    },
    {
      kind: 'decision.made',
      payload: { what: 'Keep both names for one release', why: 'Other apps still read the old one' },
    },
    {
      kind: 'decision.made',
      payload: { what: 'Write the new name first', why: 'Readers fall back to the old one' },
    },
    {
      kind: 'item.opened',
      payload: { item_id: 'q1', item_kind: 'question', text: 'Does the mobile app read the cookie?' },
    },
    { kind: 'item.opened', payload: { item_id: 't1', item_kind: 'todo', text: 'Update the e2e login test' } },
    { kind: 'next.set', payload: { text: 'Change the cookie writer in auth/session.ts' } },
    { kind: 'source.used', payload: { id: 'src_cookie_rfc', version: null } },
  ]);
  return { t, run: a.run_id, kit: packKit(h, kit?.(h)) };
}

describe('writing a pack', () => {
  it('reads the goal, decisions, open questions, next step and sources from the task state', async () => {
    const { t, kit } = await workedThread((hh) => ({
      repo: REPO,
      titles: async (kind, id) => (kind === 'source' && id === 'src_cookie_rfc' ? 'RFC 6265' : null),
      thread: async (id) => {
        const th = await hh.repo.getThread(id);
        return th ? { id: th.id, notebook_id: 'nbk_1', title: th.title } : null;
      },
    }));
    const res = await kit.call<HandoffPackView>('POST', `/threads/${t}/handoff-packs`, {});
    expect(res.status).toBe(201);
    const p = res.body.pack;
    expect(p.id).toMatch(/^hop_/);
    expect(p.thread_id).toBe(t);
    expect(p.notebook_id).toBe('nbk_1');
    expect(p.trigger).toBe('person');
    expect(p.written_by).toBe('state');
    expect(p.built_from).toBe('task_state');
    expect(p.body.goal).toBe('Rename the session cookie without logging anyone out');
    expect(p.body.decisions.map((d) => d.what)).toEqual([
      'Keep both names for one release',
      'Write the new name first',
    ]);
    expect(p.body.decisions[0]?.why).toBe('Other apps still read the old one');
    expect(p.body.open_questions).toEqual(['Does the mobile app read the cookie?']);
    expect(p.body.left_to_do).toEqual(['Update the e2e login test']);
    expect(p.body.next_step).toBe('Change the cookie writer in auth/session.ts');
    expect(p.body.sources).toEqual([{ kind: 'source', id: 'src_cookie_rfc', title: 'RFC 6265' }]);
    // The repository's commit when it was written, and whether the folder had changes.
    expect(p.repo).toEqual({ head: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', branch: 'main', dirty: true });
    // Dated.
    expect(p.written_at).toBe('2026-11-22T03:10:00.000Z');
    // No model was involved.
    expect(p.model_id).toBeNull();
  });

  it('keeps it, lists it newest first, and reads it back by id', async () => {
    const { t, kit } = await workedThread();
    const first = await kit.call<HandoffPackView>('POST', `/threads/${t}/handoff-packs`, {});
    kit.clock.at = new Date('2026-11-22T04:00:00.000Z');
    const second = await kit.call<HandoffPackView>('POST', `/threads/${t}/handoff-packs`, {});
    const list = await kit.call<{ packs: HandoffPackView[] }>('GET', `/threads/${t}/handoff-packs`);
    expect(list.body.packs.map((x) => x.pack.id)).toEqual([second.body.pack.id, first.body.pack.id]);
    const one = await kit.call<HandoffPackView>('GET', `/handoff-packs/${first.body.pack.id}`);
    expect(one.status).toBe(200);
    expect(one.body.pack.body.goal).toBe(first.body.pack.body.goal);
    const gone = await kit.call('DELETE', `/handoff-packs/${first.body.pack.id}`);
    expect(gone.status).toBe(204);
    expect((await kit.call('GET', `/handoff-packs/${first.body.pack.id}`)).status).toBe(404);
  });

  it("puts the person's own words first and says so", async () => {
    const { t, kit } = await workedThread();
    const res = await kit.call<HandoffPackView>('POST', `/threads/${t}/handoff-packs`, {
      fields: { goal: 'Ship the cookie rename on Tuesday', next_step: 'Ask Priya about the mobile app' },
    });
    const p = res.body.pack;
    expect(p.body.goal).toBe('Ship the cookie rename on Tuesday');
    expect(p.body.next_step).toBe('Ask Priya about the mobile app');
    // What they did not give still comes from the task state.
    expect(p.body.decisions).toHaveLength(2);
    expect(p.written_by).toBe('person');
  });

  it('with how=person reads nothing from the thread', async () => {
    const { t, kit } = await workedThread();
    const res = await kit.call<HandoffPackView>('POST', `/threads/${t}/handoff-packs`, {
      how: 'person',
      fields: { goal: 'Only what I say', open_questions: ['Who owns this?'] },
    });
    expect(res.status).toBe(201);
    expect(res.body.pack.built_from).toBe('person');
    expect(res.body.pack.body.decisions).toEqual([]);
    expect(res.body.pack.body.next_step).toBe('');
    expect(res.body.pack.body.open_questions).toEqual(['Who owns this?']);
    // With no words at all it has nothing to say.
    const empty = await kit.call<{ error: { code: string; context?: Record<string, unknown> } }>(
      'POST',
      `/threads/${t}/handoff-packs`,
      { how: 'person' },
    );
    expect(empty.status).toBe(409);
    expect(empty.body.error.code).toBe('handoff.nothing_to_write');
  });

  it('masks a secret before the pack is kept, and says how many fields it changed', async () => {
    const { t, run, kit } = await workedThread();
    const token = `ghp_${'a1B2c3D4e5F6g7H8i9J0'.repeat(2)}`;
    await writeState(h, run, [
      {
        kind: 'decision.made',
        payload: { what: `Deploy with the token ${token}`, why: 'It was in the thread' },
      },
    ]);
    const res = await kit.call<HandoffPackView>('POST', `/threads/${t}/handoff-packs`, {
      fields: { next_step: `Use password: Tr0ub4dor&3xx for the staging login` },
    });
    expect(res.status).toBe(201);
    const wire = JSON.stringify(res.body);
    expect(wire).not.toContain(token);
    expect(wire).not.toContain('Tr0ub4dor&3xx');
    expect(res.body.pack.redacted).toBeGreaterThanOrEqual(2);
    // What was kept is the masked text, not the original.
    const kept = JSON.stringify(await kit.store.get(res.body.pack.id));
    expect(kept).not.toContain(token);
    expect(kept).not.toContain('Tr0ub4dor&3xx');
  });

  it('from a thread whose task state is thin, writes from a summary of the thread and says so', async () => {
    h = await harness({ taskState: {} });
    const t = await h.newThread();
    let parent: string | null = null;
    for (let i = 1; i <= 3; i++)
      parent = (await turn(h, t, `Question ${i} about the budget tracker`, parent)).assistant_message_id;
    const kit = packKit(h);
    const res = await kit.call<HandoffPackView>('POST', `/threads/${t}/handoff-packs`, {});
    expect(res.status).toBe(201);
    expect(res.body.pack.built_from).toBe('summary');
    expect(res.body.pack.body.recap).toMatch(/Question 1 about the budget tracker/);
    expect(res.body.pack.written_by).toBe('state');
  });

  it('asks the cheapest model for the lists when the state is thin, and a private thread only a model here', async () => {
    h = await harness({ taskState: {} });
    const t = await h.newThread();
    await turn(h, t, 'Plan the migration of the invoices table');
    const asked: { localOnly: boolean; summary: string }[] = [];
    const kit = packKit(h, {
      keepsLocal: async () => true,
      draft: async (i) => {
        asked.push({ localOnly: i.localOnly, summary: i.summary });
        return {
          model_id: 'ollama/small',
          fields: {
            goal: 'Migrate the invoices table',
            decisions: [{ what: 'Use a shadow table', why: 'No downtime' }],
            open_questions: ['Who runs the backfill?'],
            next_step: 'Write the shadow table migration',
          },
        };
      },
    });
    const res = await kit.call<HandoffPackView>('POST', `/threads/${t}/handoff-packs`, {});
    expect(asked).toHaveLength(1);
    expect(asked[0]?.localOnly).toBe(true);
    expect(res.body.pack.written_by).toBe('model');
    expect(res.body.pack.model_id).toBe('ollama/small');
    expect(res.body.pack.private).toBe(true);
    expect(res.body.pack.body.decisions[0]?.what).toBe('Use a shadow table');
  });

  it('keeps the pack from a model that is not there: the summary stands in, nothing fails', async () => {
    h = await harness({ taskState: {} });
    const t = await h.newThread();
    await turn(h, t, 'Plan the migration of the invoices table');
    const kit = packKit(h, { draft: async () => null });
    const res = await kit.call<HandoffPackView>('POST', `/threads/${t}/handoff-packs`, {});
    expect(res.status).toBe(201);
    expect(res.body.pack.written_by).toBe('state');
    expect(res.body.pack.built_from).toBe('summary');
  });

  it('has nothing to write for a thread with no answer yet', async () => {
    h = await harness({ taskState: {} });
    const t = await h.newThread();
    const kit = packKit(h);
    const res = await kit.call<{ error: { code: string; context?: Record<string, unknown> } }>(
      'POST',
      `/threads/${t}/handoff-packs`,
      {},
    );
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('handoff.nothing_to_write');
  });

  it('is not found for a thread that is not there', async () => {
    h = await harness({ taskState: {} });
    const kit = packKit(h);
    expect((await kit.call('POST', '/threads/thr_nope/handoff-packs', {})).status).toBe(404);
    expect((await kit.call('GET', '/threads/thr_nope/handoff-packs')).status).toBe(404);
  });

  it('marks a pack whose lines came from outside text, so it is loaded as data', async () => {
    const { t, run, kit } = await workedThread();
    await writeState(h, run, [
      { kind: 'decision.made', payload: { what: 'Trust the vendor page', why: 'It said so' }, trust: 'web' },
    ]);
    const res = await kit.call<HandoffPackView>('POST', `/threads/${t}/handoff-packs`, {});
    expect(res.body.pack.outside_text).toBe(true);
  });
});
