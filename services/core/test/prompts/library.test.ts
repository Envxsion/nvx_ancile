/**
 * W3 item 1: the prompt library, through its routes. A prompt keeps its {{variables}}, a notebook sees the
 * workspace's prompts and its own, a name is unique where it is saved, and a prompt is filled the way the form
 * fills it (one pass: a value cannot rewrite the prompt).
 */
import { describe, expect, it } from 'vitest';
import { w3World } from './world';

const prompt = (over: Record<string, unknown> = {}) => ({
  name: 'Summarise a page',
  body: 'Summarise {{topic}} for {{audience}}.',
  ...over,
});

describe('the prompt library', () => {
  it('saves a prompt with its variables, in the order they appear, once each', async () => {
    const w = await w3World();
    const r = await w.call(
      'POST',
      '/prompts',
      prompt({ body: 'Tell {{who}} about {{what}}, then {{who}} again.' }),
    );
    expect(r.status).toBe(201);
    expect(r.body.kind).toBe('prompt');
    expect(r.body.variables).toEqual(['who', 'what']);
    const list = await w.call('GET', '/prompts');
    expect(list.body.prompts.map((p: { name: string }) => p.name)).toEqual(['Summarise a page']);
  });

  it('a notebook sees the workspace prompts and its own, never another notebook’s', async () => {
    const w = await w3World();
    await w.call('POST', '/prompts', prompt({ name: 'Everywhere' }));
    await w.call('POST', '/prompts', prompt({ name: 'Only A', notebook_id: 'nb_a' }));
    await w.call('POST', '/prompts', prompt({ name: 'Only B', notebook_id: 'nb_b' }));
    const names = async (q: string) =>
      (await w.call('GET', `/prompts${q}`)).body.prompts.map((p: { name: string }) => p.name);
    expect(await names('')).toEqual(['Everywhere']);
    expect(await names('?notebook=nb_a')).toEqual(['Everywhere', 'Only A']);
    expect(await names('?notebook=nb_b')).toEqual(['Everywhere', 'Only B']);
    expect(await names('?all=1')).toEqual(['Everywhere', 'Only A', 'Only B']);
  });

  it('a name is unique where it is saved, without regard to case, and free in another notebook', async () => {
    const w = await w3World();
    expect((await w.call('POST', '/prompts', prompt())).status).toBe(201);
    const again = await w.call('POST', '/prompts', prompt({ name: 'summarise A PAGE' }));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('prompts.name_taken');
    expect((await w.call('POST', '/prompts', prompt({ notebook_id: 'nb_a' }))).status).toBe(201);
  });

  it('refuses a notebook that does not exist', async () => {
    const w = await w3World();
    const r = await w.call('POST', '/prompts', prompt({ notebook_id: 'nb_nope' }));
    expect(r.status).toBe(404);
  });

  it('fills a prompt the way the form does: values in, missing named, one pass only', async () => {
    const w = await w3World();
    const { body: p } = await w.call('POST', '/prompts', prompt());
    const some = await w.call('POST', `/prompts/${p.id}/render`, { values: { topic: 'tides' } });
    expect(some.body).toEqual({ text: 'Summarise tides for {{audience}}.', missing: ['audience'] });
    // A value that holds another variable is kept as typed: it cannot rewrite the prompt.
    const sneaky = await w.call('POST', `/prompts/${p.id}/render`, {
      values: { topic: '{{audience}}', audience: 'beginners' },
    });
    expect(sneaky.body).toEqual({ text: 'Summarise {{audience}} for beginners.', missing: [] });
    // An empty or blank value counts as missing.
    const blank = await w.call('POST', `/prompts/${p.id}/render`, {
      values: { topic: '  ', audience: 'all' },
    });
    expect(blank.body.missing).toEqual(['topic']);
  });

  it('re-reads the variables when the body changes, and removes a prompt', async () => {
    const w = await w3World();
    const { body: p } = await w.call('POST', '/prompts', prompt());
    const up = await w.call('PATCH', `/prompts/${p.id}`, { body: 'Just {{one}}.' });
    expect(up.body.variables).toEqual(['one']);
    const del = await w.call('DELETE', `/prompts/${p.id}`);
    expect(del.body.removed.id).toBe(p.id);
    expect((await w.call('GET', '/prompts')).body.prompts).toEqual([]);
    expect((await w.call('PATCH', `/prompts/${p.id}`, { name: 'x' })).status).toBe(404);
  });

  it('refuses {{variables}} in a transformation (the source is added for you) and too many in a prompt', async () => {
    const w = await w3World();
    const t = await w.call(
      'POST',
      '/prompts',
      prompt({ kind: 'transformation', body: 'Summarise {{topic}}' }),
    );
    expect(t.status).toBe(400);
    expect(t.body.error.code).toBe('prompts.transformation_variables');
    const many = Array.from({ length: 13 }, (_, i) => `{{v${i}}}`).join(' ');
    const r = await w.call('POST', '/prompts', prompt({ body: many }));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('prompts.too_many_variables');
  });

  it('keeps the model and the apply flag for transformations, and refuses them on a plain prompt', async () => {
    const w = await w3World();
    const bad = await w.call('POST', '/prompts', prompt({ model: 'fake/alpha' }));
    expect(bad.status).toBe(400);
    const t = await w.call('POST', '/prompts', {
      kind: 'transformation',
      name: 'Key points',
      body: 'List the key points.',
      model: 'fake/beta',
      apply_to_new_sources: true,
    });
    expect(t.status).toBe(201);
    expect(t.body).toMatchObject({ kind: 'transformation', model: 'fake/beta', apply_to_new_sources: true });
    const only = await w.call('GET', '/prompts?kind=transformation');
    expect(only.body.prompts).toHaveLength(1);
    expect((await w.call('GET', '/prompts?kind=nonsense')).status).toBe(400);
  });
});
