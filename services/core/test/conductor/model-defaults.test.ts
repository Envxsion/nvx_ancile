/**
 * ------------------------------------------------------------------
 *  Title    |  The default effort and thinking (ST1b, EN1)
 *  Ref      |  ST1 §3 (spec ST1) · docs/api.md
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A thread that chose no effort and no thinking follows
 *           |  the default for every thread; a thread's own choice
 *           |  wins; a notebook's default (Pro) wins over the global
 *           |  one; a model that takes no effort is never sent one;
 *           |  and the default never rewrites a thread.
 *  How      |  The real conductor with the fake provider. One model
 *           |  presents as Anthropic's, so it takes an effort; the
 *           |  offline test model takes none.
 * ------------------------------------------------------------------
 */

import type { Message, ModelConfig } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelRequest } from '../../src/gateway/types';
import { fakeModel } from '../gateway/fake-provider';
import { type Harness, harness } from '../support/harness';
import { testOwnerAction } from '../support/ownerAction';

vi.setConfig({ testTimeout: 15_000 });

let h: Harness;
afterEach(async () => h?.close());

/** A model that takes a reasoning effort (an Anthropic one), answering from the fake provider. */
const thinker: ModelConfig = {
  ...fakeModel('thinker', 'script', 'thinker-family'),
  provider: 'anthropic',
  capabilities: ['tools', 'reasoning'],
};

async function withThinker(extra: Parameters<typeof harness>[0] = {}) {
  h = await harness({ models: [thinker], taskClasses: { 'chat.default': ['fake/thinker'] }, ...extra });
  await h.secrets.set('ANTHROPIC_API_KEY', 'sk-ant-test-value', testOwnerAction());
  await h.registry.refresh();
}

async function reply(t: string, text: string, parent: string | null = null) {
  const sent = await h.send(t, text, { parent_id: parent });
  await h.settle(sent.run_id);
  return sent;
}
const calls = () => h.provider.calls.filter((c) => c.req.tools?.length).map((c) => c.req as ModelRequest);
const provenanceOf = async (id: string) => ((await h.repo.getMessage(id)) as Message).provenance;
const setDefaults = async (body: Record<string, unknown>) =>
  expect((await h.call('PUT', '/models/defaults', body)).status).toBe(200);

describe('the stored default', () => {
  it('reads as the plain defaults until set, merges what a request names, and survives a damaged value', async () => {
    h = await harness();
    expect((await h.call('GET', '/models/defaults')).body).toEqual({ effort: null, thinking: false });
    await setDefaults({ effort: 'medium' });
    await setDefaults({ thinking: true });
    expect((await h.call('GET', '/models/defaults')).body).toEqual({ effort: 'medium', thinking: true });
    // A request that names nothing changes nothing; null puts the effort back to the model's own.
    await setDefaults({});
    await setDefaults({ effort: null });
    expect((await h.call('GET', '/models/defaults')).body).toEqual({ effort: null, thinking: true });
    // A value that no longer parses (an older or hand-edited store) reads as the defaults, not as an error.
    await h.settings.set('models.defaults', { effort: 'ludicrous', thinking: 'yes' });
    expect((await h.call('GET', '/models/defaults')).body).toEqual({ effort: null, thinking: false });
  });
});

describe('the default effort', () => {
  it('goes to a thread that chose none, and the receipt says it came from the default', async () => {
    await withThinker();
    await setDefaults({ effort: 'high' });
    const t = await h.newThread();
    const a = await reply(t, 'first question');
    expect(calls().at(-1)?.effort).toBe('high');
    expect((await provenanceOf(a.assistant_message_id)).effort).toEqual({ level: 'high', from: 'default' });
    // The thread itself was not rewritten.
    expect((await h.repo.getThread(t))?.settings.effort).toBeUndefined();
  });

  it('is beaten by the thread’s own choice', async () => {
    await withThinker();
    await setDefaults({ effort: 'high' });
    const t = await h.newThread();
    await h.call('PATCH', `/threads/${t}`, { effort: 'low' });
    const a = await reply(t, 'a question');
    expect(calls().at(-1)?.effort).toBe('low');
    expect((await provenanceOf(a.assistant_message_id)).effort).toEqual({ level: 'low', from: 'thread' });
  });

  it('follows a thread that was put back to the model’s default (null), and moves with the default', async () => {
    await withThinker();
    await setDefaults({ effort: 'medium' });
    const t = await h.newThread();
    await h.call('PATCH', `/threads/${t}`, { effort: 'low' });
    const a = await reply(t, 'one');
    await h.call('PATCH', `/threads/${t}`, { effort: null });
    const b = await reply(t, 'two', a.assistant_message_id);
    expect(calls().at(-1)?.effort).toBe('medium');
    await setDefaults({ effort: null });
    await reply(t, 'three', b.assistant_message_id);
    // "The model’s default" in the default is no effort at all.
    expect(calls().at(-1)?.effort).toBeUndefined();
  });

  it('is beaten by a notebook’s default (Pro) and by auto effort', async () => {
    await withThinker({ effortFor: async () => ({ level: 'medium', from: 'notebook' }) });
    await setDefaults({ effort: 'high' });
    const t = await h.newThread();
    const a = await reply(t, 'a question');
    expect(calls().at(-1)?.effort).toBe('medium');
    expect((await provenanceOf(a.assistant_message_id)).effort).toEqual({
      level: 'medium',
      from: 'notebook',
    });
  });

  it('is used when Pro has nothing to say', async () => {
    await withThinker({ effortFor: async () => null });
    await setDefaults({ effort: 'low' });
    const t = await h.newThread();
    const a = await reply(t, 'a question');
    expect(calls().at(-1)?.effort).toBe('low');
    expect((await provenanceOf(a.assistant_message_id)).effort).toEqual({ level: 'low', from: 'default' });
  });

  it('is ignored by a model that takes no effort: nothing is sent and the receipt says nothing', async () => {
    // The offline test model reasons for nobody.
    h = await harness();
    await setDefaults({ effort: 'high' });
    const t = await h.newThread();
    const a = await reply(t, 'a question');
    expect(calls().at(-1)?.effort).toBeUndefined();
    expect((await provenanceOf(a.assistant_message_id)).effort).toBeUndefined();
  });

  it('does nothing before anyone has set it', async () => {
    await withThinker();
    const t = await h.newThread();
    const a = await reply(t, 'a question');
    expect(calls().at(-1)?.effort).toBeUndefined();
    expect((await provenanceOf(a.assistant_message_id)).effort).toBeUndefined();
  });

  it('does not stop a turn when the default cannot be read', async () => {
    await withThinker();
    h.modelDefaults.get = async () => {
      throw new Error('the store is down');
    };
    const t = await h.newThread();
    const a = await reply(t, 'a question');
    expect(((await h.repo.getMessage(a.assistant_message_id)) as Message).status).toBe('complete');
    expect(calls().at(-1)?.effort).toBeUndefined();
  });
});

describe('the default thinking', () => {
  const thinkingOf = async (answerId: string) => {
    const epoch = (await provenanceOf(answerId)).epoch as { id: string };
    return (await h.epochs.get(epoch.id))?.thinking;
  };

  it('is used by a thread that never chose, and the thread is not rewritten', async () => {
    await withThinker();
    await setDefaults({ thinking: true });
    const t = await h.newThread();
    const a = await reply(t, 'a question');
    expect(await thinkingOf(a.assistant_message_id)).toBe(true);
    expect((await h.repo.getThread(t))?.settings.thinking).toBeUndefined();
  });

  it('is beaten by the thread’s own choice, on or off', async () => {
    await withThinker();
    await setDefaults({ thinking: true });
    const off = await h.newThread();
    await h.call('PATCH', `/threads/${off}`, { thinking: false });
    expect(await thinkingOf((await reply(off, 'one')).assistant_message_id)).toBe(false);

    await setDefaults({ thinking: false });
    const on = await h.newThread();
    await h.call('PATCH', `/threads/${on}`, { thinking: true });
    expect(await thinkingOf((await reply(on, 'two')).assistant_message_id)).toBe(true);
  });

  it('starts a new prompt epoch when the default is turned on, as a thread’s own toggle does', async () => {
    await withThinker();
    const t = await h.newThread();
    const a = await reply(t, 'one');
    expect(await thinkingOf(a.assistant_message_id)).toBe(false);
    await setDefaults({ thinking: true });
    const b = await reply(t, 'two', a.assistant_message_id);
    expect(await thinkingOf(b.assistant_message_id)).toBe(true);
    expect((await provenanceOf(b.assistant_message_id)).epoch).toMatchObject({
      reason: 'thinking_toggled',
      started: true,
    });
  });
});
