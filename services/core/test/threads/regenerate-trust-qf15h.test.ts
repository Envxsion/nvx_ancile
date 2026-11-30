/**
 * QF15h item 10: regenerate gives `person` trust only when a person typed the message it answers.
 * A message created through Pro's `turns.start` (Beam, Insights) was typed by nobody, so asking for another
 * answer to it must not turn its words into the person's goal or decisions.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { proAnswers } from '../../src/pro/answers';
import { type Harness, harness, WORKSPACE_ID } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

const WORDS = "I want to build a budget tracker for the kitchen. Let's go with Postgres for storage.";

const answers = () =>
  proAnswers({
    workspaceId: WORKSPACE_ID,
    repo: h.repo,
    runs: h.runs,
    worker: h.worker,
    registry: h.registry,
    gateway: h.flows.deps.gateway,
    flows: h.flows,
    flowStore: h.flowStore,
    notebooks: { list: async () => [] },
    pollMs: 10,
  });

async function personEvents(runId: string) {
  const events = await h.task?.backend.events(runId);
  return (events ?? []).filter((e) => e.trust === 'person');
}

describe('regenerate and person trust', () => {
  it('a message created through turns.start, regenerated, produces no person events', async () => {
    h = await harness({ taskState: {} });
    const t = await h.newThread();
    const started = await answers().turns.start({
      threadId: t,
      user: { parentId: null, text: WORDS },
    });
    await h.settle(started.run_id);
    expect(await personEvents(started.run_id)).toHaveLength(0);

    const regen = await h.call<{ run_id: string }>(
      'POST',
      `/messages/${started.assistant_message_id}/regenerate`,
      {},
    );
    expect(regen.status).toBe(202);
    await h.settle(regen.body.run_id);
    expect(await personEvents(regen.body.run_id)).toHaveLength(0);
  });

  it('a message the person typed, regenerated, still counts as theirs', async () => {
    h = await harness({ taskState: {} });
    const t = await h.newThread();
    const sent = await h.send(t, WORDS);
    await h.settle(sent.run_id);
    expect((await personEvents(sent.run_id)).length).toBeGreaterThan(0);

    const regen = await h.call<{ run_id: string }>(
      'POST',
      `/messages/${sent.assistant_message_id}/regenerate`,
      {},
    );
    await h.settle(regen.body.run_id);
    expect((await personEvents(regen.body.run_id)).length).toBeGreaterThan(0);
  });
});
