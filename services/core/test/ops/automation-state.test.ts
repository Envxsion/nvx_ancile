/**
 * ------------------------------------------------------------------
 *  Title    |  What an automation remembers
 *  Ref      |  ROADMAP AU1 · services/core/src/automations/runner.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The thread an automation adds to, the run waiting for an
 *           |  approval and the last answer's fingerprint are kept apart
 *           |  from its settings, so editing the automation does not
 *           |  forget them. One suite, run on the in-memory store and on
 *           |  Postgres (with CORE_TEST_DATABASE_URL).
 * ------------------------------------------------------------------
 */
import { expect, it } from 'vitest';
import { type AutomationStore, MemoryAutomationStore, PgAutomationStore } from '../../src/automations/runner';
import { eachBackend, uid } from '../support/stores';

eachBackend('an automation remembers between runs', (backend) => {
  const make = (): AutomationStore => {
    const b = backend();
    return b.sql ? new PgAutomationStore(b.sql) : new MemoryAutomationStore();
  };

  it('starts empty, keeps what a run leaves, and is not cleared by an edit of the settings', async () => {
    const store = make();
    const id = uid('aut');
    await store.create({
      id,
      kind: 'ask_model',
      title: 'Morning brief',
      cron: '0 9 * * *',
      config: { prompt: 'What changed?' },
      enabled: true,
      next_run_at: null,
    });
    const row = async () => (await store.list()).find((r) => r.id === id);
    expect((await row())?.state).toEqual({});

    await store.patch(id, { state: { thread_id: 'thr_1', last_hash: 'abc', pending: null } });
    expect((await row())?.state).toEqual({ thread_id: 'thr_1', last_hash: 'abc', pending: null });

    // An edit to the settings, the name or the schedule leaves it alone.
    await store.patch(id, { config: { prompt: 'Anything new?' }, title: 'Brief', cron: '0 8 * * *' });
    expect((await row())?.state).toEqual({ thread_id: 'thr_1', last_hash: 'abc', pending: null });
    expect((await row())?.config).toEqual({ prompt: 'Anything new?' });

    await store.remove(id);
    expect(await row()).toBeUndefined();
  });
});
