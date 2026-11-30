/**
 * W3 item 2: personas, through the routes and the wiring main.ts calls. A persona is a prompt, a model and a
 * tool preset; choosing one sets them on the thread. A model that is gone, cannot answer, or is not allowed in
 * the thread is never applied and never hidden: the thread keeps its model and a notice says why.
 */
import { describe, expect, it } from 'vitest';
import { getEffectiveScope } from '../../src/scopes';
import { w3World } from './world';

const persona = (over: Record<string, unknown> = {}) => ({
  name: 'Reviewer',
  prompt: 'You are a strict code reviewer.',
  ...over,
});

describe('personas', () => {
  it('lists a persona with what is wrong with it now: a gone model, one with no key, a missing preset', async () => {
    const w = await w3World();
    await w.call(
      'POST',
      '/personas',
      persona({ name: 'Fine', model: 'fake/beta', tool_preset: 'read_only' }),
    );
    await w.call('POST', '/personas', persona({ name: 'Gone', model: 'fake/retired' }));
    await w.call('POST', '/personas', persona({ name: 'No key', model: 'openai/nokey' }));
    await w.call('POST', '/personas', persona({ name: 'No preset', tool_preset: 'tp_deleted' }));
    await w.call('POST', '/personas', persona({ name: 'Plain' }));
    const list = (await w.call('GET', '/personas')).body.personas as { name: string; state: unknown }[];
    const state = (n: string) => list.find((p) => p.name === n)?.state;
    expect(state('Fine')).toEqual({ model: 'ok', tool_preset: 'ok' });
    expect(state('Gone')).toEqual({ model: 'gone', tool_preset: 'none' });
    expect(state('No key')).toEqual({ model: 'not_ready', tool_preset: 'none' });
    expect(state('No preset')).toEqual({ model: 'none', tool_preset: 'missing' });
    expect(state('Plain')).toEqual({ model: 'none', tool_preset: 'none' });
  });

  it('asked for a thread, the list says up front which models that thread may not use', async () => {
    const w = await w3World();
    await w.call('POST', '/personas', persona({ name: 'Cloud', model: 'openai/cloud' }));
    await w.call('POST', '/personas', persona({ name: 'Local', model: 'ollama/local' }));
    const stateOf = async (thread: string | null) =>
      Object.fromEntries(
        (await w.call('GET', `/personas${thread ? `?thread=${thread}` : ''}`)).body.personas.map(
          (p: { name: string; state: { model: string } }) => [p.name, p.state.model],
        ),
      );
    // Without a thread nothing is known about where it may go.
    expect(await stateOf(null)).toEqual({ Cloud: 'ok', Local: 'ok' });
    expect(await stateOf(await w.threadIn('nb_private'))).toEqual({ Cloud: 'not_allowed', Local: 'ok' });
    expect(await stateOf(await w.threadIn('nb_a'))).toEqual({ Cloud: 'ok', Local: 'ok' });
    expect((await w.call('GET', '/personas?thread=thr_nope')).status).toBe(404);
  });

  it('choosing one sets the thread persona line, its model and its tool preset, and keeps the instructions', async () => {
    const w = await w3World();
    const { body: p } = await w.call(
      'POST',
      '/personas',
      persona({ model: 'fake/beta', tool_preset: 'read_only' }),
    );
    const t = await w.threadIn('nb_a', { ancile: { instructions: 'Answer briefly.', persona: 'old' } });
    const r = await w.call('POST', `/threads/${t}/persona`, { persona_id: p.id });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      persona_id: p.id,
      model: 'fake/beta',
      tool_preset: 'read_only',
      applied: { persona: true, model: true, tool_preset: true },
      notices: [],
    });
    const thread = await w.threads.getThread(t);
    expect(thread?.settings.ancile).toEqual({
      instructions: 'Answer briefly.',
      persona: 'You are a strict code reviewer.',
    });
    expect(thread?.settings.model).toBe('fake/beta');
    expect(thread?.settings.persona_id).toBe(p.id);
    expect((await getEffectiveScope(w.scopes, { threadId: t })).scope.tool_preset).toBe('read_only');
  });

  it('a persona naming a gone model says so and the thread keeps the model it had', async () => {
    const w = await w3World();
    const { body: p } = await w.call(
      'POST',
      '/personas',
      persona({ model: 'fake/retired', tool_preset: 'read_only' }),
    );
    const t = await w.threadIn('nb_a', { model: 'fake/alpha' });
    const r = await w.call('POST', `/threads/${t}/persona`, { persona_id: p.id });
    expect(r.body.applied).toEqual({ persona: true, model: false, tool_preset: true });
    expect(r.body.model).toBe('fake/alpha');
    expect(r.body.notices).toHaveLength(1);
    expect(r.body.notices[0].code).toBe('persona.model_gone');
    expect(r.body.notices[0].title).toContain('fake/retired');
    expect(r.body.notices[0].hint).toContain('fake/alpha');
    expect((await w.threads.getThread(t))?.settings.model).toBe('fake/alpha');
    // The parts that could be applied were.
    expect((await w.threads.getThread(t))?.settings.ancile?.persona).toBe('You are a strict code reviewer.');
  });

  it('a thread with no model of its own is told it keeps the default model', async () => {
    const w = await w3World();
    const { body: p } = await w.call('POST', '/personas', persona({ model: 'fake/retired' }));
    const t = await w.threadIn('nb_a');
    const r = await w.call('POST', `/threads/${t}/persona`, { persona_id: p.id });
    expect(r.body.model).toBeNull();
    expect(r.body.notices[0].hint).toContain('the default model');
  });

  it('a model with no key is not applied either, and says it cannot answer', async () => {
    const w = await w3World();
    const { body: p } = await w.call('POST', '/personas', persona({ model: 'openai/nokey' }));
    const t = await w.threadIn('nb_a');
    const r = await w.call('POST', `/threads/${t}/persona`, { persona_id: p.id });
    expect(r.body.notices[0].code).toBe('persona.model_not_ready');
    expect((await w.threads.getThread(t))?.settings.model).toBeUndefined();
  });

  it('a private notebook keeps to models on this computer: a cloud model is refused out loud, a local one applied', async () => {
    const w = await w3World();
    const cloud = (await w.call('POST', '/personas', persona({ name: 'Cloud', model: 'openai/cloud' }))).body;
    const local = (await w.call('POST', '/personas', persona({ name: 'Local', model: 'ollama/local' }))).body;
    const t = await w.threadIn('nb_private');
    const a = await w.call('POST', `/threads/${t}/persona`, { persona_id: cloud.id });
    expect(a.body.applied.model).toBe(false);
    expect(a.body.notices[0].code).toBe('persona.model_not_allowed');
    const b = await w.call('POST', `/threads/${t}/persona`, { persona_id: local.id });
    expect(b.body.applied.model).toBe(true);
    expect(b.body.model).toBe('ollama/local');
  });

  it('a tool preset that no longer exists is not applied: the thread would be left with no tools at all', async () => {
    const w = await w3World();
    const { body: p } = await w.call('POST', '/personas', persona({ tool_preset: 'tp_deleted' }));
    const t = await w.threadIn('nb_a');
    const r = await w.call('POST', `/threads/${t}/persona`, { persona_id: p.id });
    expect(r.body.applied.tool_preset).toBe(false);
    expect(r.body.notices[0].code).toBe('persona.tool_preset_missing');
    expect((await getEffectiveScope(w.scopes, { threadId: t })).scope.tool_preset).toBeNull();
  });

  it('taking a persona off clears its words, leaves the model and tools, and says so', async () => {
    const w = await w3World();
    const { body: p } = await w.call('POST', '/personas', persona({ model: 'fake/beta' }));
    const t = await w.threadIn('nb_a', { ancile: { instructions: 'Keep me.', persona: '' } });
    await w.call('POST', `/threads/${t}/persona`, { persona_id: p.id });
    const r = await w.call('POST', `/threads/${t}/persona`, { persona_id: null });
    expect(r.body.persona_id).toBeNull();
    expect(r.body.notices[0].code).toBe('persona.cleared');
    const thread = await w.threads.getThread(t);
    expect(thread?.settings.ancile).toEqual({ instructions: 'Keep me.', persona: '' });
    expect(thread?.settings.persona_id).toBeNull();
    expect(thread?.settings.model).toBe('fake/beta');
  });

  it('choosing one can be undone: the words, the model, the tools and the persona come back as they were', async () => {
    const w = await w3World();
    const { body: p } = await w.call(
      'POST',
      '/personas',
      persona({ model: 'fake/beta', tool_preset: 'read_only' }),
    );
    const t = await w.threadIn('nb_a', {
      model: 'fake/alpha',
      ancile: { instructions: 'Answer briefly.', persona: 'Before.' },
    });
    const r = await w.call('POST', `/threads/${t}/persona`, { persona_id: p.id });
    expect(r.body.previous).toEqual({
      persona: 'Before.',
      persona_id: null,
      model: 'fake/alpha',
      tool_preset: null,
    });
    const u = await w.call('POST', `/threads/${t}/persona/undo`, r.body.previous);
    expect(u.status).toBe(200);
    const thread = await w.threads.getThread(t);
    expect(thread?.settings.ancile).toEqual({ instructions: 'Answer briefly.', persona: 'Before.' });
    expect(thread?.settings.model).toBe('fake/alpha');
    expect(thread?.settings.persona_id).toBeNull();
    expect((await getEffectiveScope(w.scopes, { threadId: t })).scope.tool_preset).toBeNull();
  });

  it('undo puts back only what the choice changed: a model it could not apply is left alone', async () => {
    const w = await w3World();
    const { body: p } = await w.call('POST', '/personas', persona({ model: 'fake/retired' }));
    const t = await w.threadIn('nb_a', { model: 'fake/alpha' });
    const r = await w.call('POST', `/threads/${t}/persona`, { persona_id: p.id });
    expect(r.body.previous).toEqual({ persona: '', persona_id: null });
    // The person changes the thread's model by hand before undoing: undo must not put the old one back.
    await w.threads.patchThread(t, { settings: { model: 'fake/beta' } });
    await w.call('POST', `/threads/${t}/persona/undo`, r.body.previous);
    const thread = await w.threads.getThread(t);
    expect(thread?.settings.model).toBe('fake/beta');
    expect(thread?.settings.ancile?.persona).toBe('');
  });

  it('taking a persona off can be undone as well', async () => {
    const w = await w3World();
    const { body: p } = await w.call('POST', '/personas', persona());
    const t = await w.threadIn('nb_a');
    await w.call('POST', `/threads/${t}/persona`, { persona_id: p.id });
    const off = await w.call('POST', `/threads/${t}/persona`, { persona_id: null });
    expect(off.body.previous).toEqual({ persona: 'You are a strict code reviewer.', persona_id: p.id });
    await w.call('POST', `/threads/${t}/persona/undo`, off.body.previous);
    const thread = await w.threads.getThread(t);
    expect(thread?.settings.persona_id).toBe(p.id);
    expect(thread?.settings.ancile?.persona).toBe('You are a strict code reviewer.');
  });

  it('refuses an undo that is not a snapshot, and one for a thread that is not there', async () => {
    const w = await w3World();
    const t = await w.threadIn('nb_a');
    expect((await w.call('POST', `/threads/${t}/persona/undo`, { persona: 5 })).status).toBe(400);
    expect(
      (await w.call('POST', '/threads/thr_nope/persona/undo', { persona: '', persona_id: null })).status,
    ).toBe(404);
  });

  it('a persona saved for one notebook is refused in another, and an unknown one is not found', async () => {
    const w = await w3World();
    const { body: p } = await w.call('POST', '/personas', persona({ notebook_id: 'nb_a' }));
    const t = await w.threadIn('nb_b');
    const r = await w.call('POST', `/threads/${t}/persona`, { persona_id: p.id });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('persona.other_notebook');
    expect((await w.call('POST', `/threads/${t}/persona`, { persona_id: 'prs_nope' })).status).toBe(404);
    expect((await w.call('POST', '/threads/thr_nope/persona', { persona_id: null })).status).toBe(404);
  });

  it('a name is unique per notebook, and a notebook sees the workspace personas and its own', async () => {
    const w = await w3World();
    await w.call('POST', '/personas', persona({ name: 'Everywhere' }));
    await w.call('POST', '/personas', persona({ name: 'Only A', notebook_id: 'nb_a' }));
    expect((await w.call('POST', '/personas', persona({ name: 'everywhere' }))).status).toBe(409);
    const names = async (q: string) =>
      (await w.call('GET', `/personas${q}`)).body.personas.map((p: { name: string }) => p.name);
    expect(await names('?notebook=nb_a')).toEqual(['Everywhere', 'Only A']);
    expect(await names('?notebook=nb_b')).toEqual(['Everywhere']);
  });
});
