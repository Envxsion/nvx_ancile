/**
 * W3: the prompt and persona store, one suite against memory and against Postgres (migration 0097). What is
 * saved is what a restart reads back; a name is unique where it is saved, without regard to case; a notebook
 * sees the workspace's rows and its own.
 */
import type { Persona, SavedPrompt } from '@nvx/contracts';
import { expect, it } from 'vitest';
import { MemoryPromptStore, NameTaken, PgPromptStore, type PromptStore } from '../../src/prompts/store';
import { eachBackend, uid } from '../support/stores';

const prompt = (over: Partial<SavedPrompt> = {}): SavedPrompt => ({
  id: uid('prm'),
  kind: 'prompt',
  name: 'Name',
  body: 'Hello {{who}}',
  notebook_id: null,
  model: null,
  apply_to_new_sources: false,
  variables: ['who'],
  created_at: '2026-11-22T01:00:00.000Z',
  updated_at: '2026-11-22T01:00:00.000Z',
  ...over,
});
const persona = (over: Partial<Persona> = {}): Persona => ({
  id: uid('prs'),
  name: 'Persona',
  prompt: 'You are kind.',
  notebook_id: null,
  model: null,
  tool_preset: null,
  created_at: '2026-11-22T01:00:00.000Z',
  updated_at: '2026-11-22T01:00:00.000Z',
  ...over,
});

eachBackend('the prompt store', (backend) => {
  const make = async (): Promise<{ store: PromptStore; ws: string }> => {
    const b = backend();
    if (!b.sql) return { store: new MemoryPromptStore(), ws: b.owner.workspaceId };
    // A workspace of its own per test, so tests never see each other's rows.
    return { store: new PgPromptStore(b.sql), ws: uid('wsp') };
  };

  it('reads back what was saved, variables and all, and updates it in place', async () => {
    const { store, ws } = await make();
    const p = prompt({ variables: ['who', 'what'], body: '{{who}} {{what}}' });
    await store.putPrompt(ws, p, 'insert');
    expect(await store.prompt(ws, p.id)).toEqual(p);
    await store.putPrompt(ws, { ...p, name: 'Renamed', body: 'x', variables: [] }, 'update');
    expect(await store.prompt(ws, p.id)).toMatchObject({ name: 'Renamed', body: 'x', variables: [] });
    expect(await store.removePrompt(ws, p.id)).toBe(true);
    expect(await store.removePrompt(ws, p.id)).toBe(false);
  });

  it('keeps a workspace to its own rows', async () => {
    const { store, ws } = await make();
    const p = prompt();
    await store.putPrompt(ws, p, 'insert');
    expect(await store.prompt(`${ws}_other`, p.id)).toBeNull();
    expect(await store.prompts(`${ws}_other`)).toEqual([]);
  });

  it('says a name is taken in the same kind and place, without regard to case, and not elsewhere', async () => {
    const { store, ws } = await make();
    await store.putPrompt(ws, prompt({ name: 'Same' }), 'insert');
    await expect(store.putPrompt(ws, prompt({ name: 'SAME' }), 'insert')).rejects.toBeInstanceOf(NameTaken);
    // Another notebook, and another kind, are other places.
    await store.putPrompt(ws, prompt({ name: 'Same', notebook_id: 'nb_1' }), 'insert');
    await store.putPrompt(ws, prompt({ name: 'Same', kind: 'transformation', variables: [] }), 'insert');
  });

  it('lists the workspace’s rows, or a notebook’s view of them, or everything, by name', async () => {
    const { store, ws } = await make();
    await store.putPrompt(ws, prompt({ name: 'b everywhere' }), 'insert');
    await store.putPrompt(ws, prompt({ name: 'A only one', notebook_id: 'nb_1' }), 'insert');
    await store.putPrompt(ws, prompt({ name: 'only two', notebook_id: 'nb_2' }), 'insert');
    await store.putPrompt(ws, prompt({ name: 'T', kind: 'transformation', variables: [] }), 'insert');
    const names = async (q?: Parameters<PromptStore['prompts']>[1]) =>
      (await store.prompts(ws, q)).map((p) => p.name);
    expect(await names({ notebookId: null })).toEqual(['b everywhere', 'T']);
    expect(await names({ notebookId: 'nb_1' })).toEqual(['A only one', 'b everywhere', 'T']);
    expect(await names()).toEqual(['A only one', 'b everywhere', 'only two', 'T']);
    expect(await names({ kind: 'transformation' })).toEqual(['T']);
  });

  it('finds the transformations switched on for new sources', async () => {
    const { store, ws } = await make();
    await store.putPrompt(
      ws,
      prompt({ name: 'on', kind: 'transformation', variables: [], apply_to_new_sources: true }),
      'insert',
    );
    await store.putPrompt(ws, prompt({ name: 'off', kind: 'transformation', variables: [] }), 'insert');
    await store.putPrompt(ws, prompt({ name: 'plain' }), 'insert');
    expect((await store.applyOnNew(ws)).map((p) => p.name)).toEqual(['on']);
  });

  it('keeps personas the same way: round trip, unique names, a notebook’s view', async () => {
    const { store, ws } = await make();
    const p = persona({ name: 'Reviewer', model: 'm/1', tool_preset: 'read_only' });
    await store.putPersona(ws, p, 'insert');
    expect(await store.persona(ws, p.id)).toEqual(p);
    await expect(store.putPersona(ws, persona({ name: 'reviewer' }), 'insert')).rejects.toBeInstanceOf(
      NameTaken,
    );
    await store.putPersona(ws, persona({ name: 'Mine', notebook_id: 'nb_1' }), 'insert');
    await store.putPersona(ws, persona({ name: 'Theirs', notebook_id: 'nb_2' }), 'insert');
    const names = async (nb?: string | null) => (await store.personas(ws, nb)).map((x) => x.name);
    expect(await names(null)).toEqual(['Reviewer']);
    expect(await names('nb_1')).toEqual(['Mine', 'Reviewer']);
    expect(await names()).toEqual(['Mine', 'Reviewer', 'Theirs']);
    expect(await store.removePersona(ws, p.id)).toBe(true);
  });
});
