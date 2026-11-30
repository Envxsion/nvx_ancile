/**
 * W3: the wiring main.ts calls (wiring/w3.ts) over the real Postgres store, asked through the routes: a name taken
 * is a 409 from the database's own unique index, a notebook sees the workspace's rows and its own, a persona is
 * chosen and a new source is run through each switched-on transformation, all reading what the database holds.
 */
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { PgPromptStore } from '../../src/prompts/store';
import { WS, w3World } from './world';

const base = inject('pgUrl');

describe.skipIf(!base)('the prompt library over Postgres', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(base as string, { max: 2, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });
  beforeEach(async () => {
    await sql`delete from core.saved_prompts where workspace_id = ${WS}`;
    await sql`delete from core.saved_personas where workspace_id = ${WS}`;
  });

  it('keeps prompts by place, refuses a taken name from the unique index, and keeps the variables', async () => {
    const w = await w3World({ store: new PgPromptStore(sql) });
    const a = await w.call('POST', '/prompts', { name: 'Everywhere', body: 'Hi {{who}}' });
    expect(a.status).toBe(201);
    await w.call('POST', '/prompts', { name: 'Only A', body: 'x', notebook_id: 'nb_a' });
    await w.call('POST', '/prompts', { name: 'Only B', body: 'x', notebook_id: 'nb_b' });
    const names = async (q: string) =>
      (await w.call('GET', `/prompts${q}`)).body.prompts.map((p: { name: string }) => p.name);
    expect(await names('')).toEqual(['Everywhere']);
    expect(await names('?notebook=nb_a')).toEqual(['Everywhere', 'Only A']);
    expect(await names('?all=1')).toEqual(['Everywhere', 'Only A', 'Only B']);
    const taken = await w.call('POST', '/prompts', { name: 'EVERYWHERE', body: 'y' });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('prompts.name_taken');
    expect((await w.call('GET', `/prompts?all=1`)).body.prompts[0].variables).toEqual(['who']);
    const up = await w.call('PATCH', `/prompts/${a.body.id}`, { body: 'Hi {{who}} and {{whom}}' });
    expect(up.body.variables).toEqual(['who', 'whom']);
    expect((await w.call('DELETE', `/prompts/${a.body.id}`)).body.removed.id).toBe(a.body.id);
  });

  it('chooses a persona read from the database, and says what it could not apply', async () => {
    const w = await w3World({ store: new PgPromptStore(sql) });
    const p = (
      await w.call('POST', '/personas', {
        name: 'Old hand',
        prompt: 'You remember everything.',
        model: 'fake/retired',
        tool_preset: 'read_only',
      })
    ).body;
    expect((await w.call('POST', '/personas', { name: 'old HAND', prompt: 'x' })).status).toBe(409);
    const t = await w.threadIn('nb_a', { model: 'fake/alpha' });
    const r = await w.call('POST', `/threads/${t}/persona`, { persona_id: p.id });
    expect(r.body.applied).toEqual({ persona: true, model: false, tool_preset: true });
    expect(r.body.notices[0].code).toBe('persona.model_gone');
    expect((await w.call('GET', '/personas?notebook=nb_a')).body.personas[0].state).toEqual({
      model: 'gone',
      tool_preset: 'ok',
    });
  });

  it('a new source runs the transformations switched on in the database, and only those', async () => {
    const w = await w3World({ store: new PgPromptStore(sql) });
    const t = (arg: object) => ({ kind: 'transformation', body: 'List the key points.', ...arg });
    await w.call('POST', '/prompts', t({ name: 'On', apply_to_new_sources: true }));
    await w.call('POST', '/prompts', t({ name: 'Off' }));
    await w.sourceReady('src_1');
    await w.settled();
    const runs = w.kn.filter((c) => c.path === '/transformations/run');
    expect(runs).toHaveLength(1);
    expect(runs[0]?.body).toMatchObject({ source_id: 'src_1', only_if_missing: true });
  });
});
