/**
 * W3 item 3 (Core's half): saved transformations run on a source through Knowledge. The prompt travels as
 * data; a new source runs each switched-on transformation once, one after another; a failure never reaches the
 * source. (Knowledge's half, the fixed template and the keep-or-refuse rule, is tests/test_transformations.py.)
 */
import { KnowledgeTransformRequest } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { w3World } from './world';

const transformation = (over: Record<string, unknown> = {}) => ({
  kind: 'transformation',
  name: 'Key points',
  body: 'List the key points.',
  ...over,
});

describe('running a transformation on a source', () => {
  it('sends the prompt as data to Knowledge, with its model and notebook, and returns what Knowledge says', async () => {
    const w = await w3World();
    const { body: t } = await w.call(
      'POST',
      '/prompts',
      transformation({ model: 'fake/beta', notebook_id: 'nb_a', apply_to_new_sources: false }),
    );
    const r = await w.call('POST', `/transformations/${t.id}/run`, { source_id: 'src_1' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'saved', insight_id: 'ins_1' });
    expect(w.kn).toEqual([
      {
        method: 'post',
        path: '/transformations/run',
        body: {
          transformation: {
            id: t.id,
            name: 'Key points',
            prompt: 'List the key points.',
            model: 'fake/beta',
            notebook_id: 'nb_a',
            apply_to_new_sources: false,
          },
          source_id: 'src_1',
          only_if_missing: false,
        },
      },
    ]);
  });

  it('asks in exactly the shape Knowledge reads (the contract both tests hold to)', async () => {
    const w = await w3World();
    const { body: t } = await w.call('POST', '/prompts', transformation({ notebook_id: 'nb_a' }));
    await w.call('POST', `/transformations/${t.id}/run`, { source_id: 'src_1' });
    expect(KnowledgeTransformRequest.strict().safeParse(w.kn[0]?.body).success).toBe(true);
  });

  it('a plain prompt is not a transformation, and Knowledge is never asked', async () => {
    const w = await w3World();
    const { body: p } = await w.call('POST', '/prompts', { name: 'Plain', body: 'Hello {{who}}' });
    const r = await w.call('POST', `/transformations/${p.id}/run`, { source_id: 'src_1' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('prompts.not_a_transformation');
    expect(w.kn).toEqual([]);
  });

  it('says what Knowledge did when it kept nothing', async () => {
    const w = await w3World();
    const { body: t } = await w.call('POST', '/prompts', transformation());
    w.answers.run = {
      status: 'skipped',
      reason: 'length',
      insight_id: null,
      model_id: 'fake/alpha',
      note: null,
    };
    const r = await w.call('POST', `/transformations/${t.id}/run`, { source_id: 'src_1' });
    expect(r.body).toMatchObject({ status: 'skipped', reason: 'length' });
  });

  it('a source that finishes runs each switched-on transformation, once, in order, and not the others', async () => {
    const w = await w3World();
    await w.call('POST', '/prompts', transformation({ name: 'B on', apply_to_new_sources: true }));
    await w.call('POST', '/prompts', transformation({ name: 'A on', apply_to_new_sources: true }));
    await w.call('POST', '/prompts', transformation({ name: 'Off' }));
    await w.call('POST', '/prompts', { name: 'Not a transformation', body: 'x' });
    await w.sourceReady('src_9');
    await w.settled();
    const runs = w.kn.filter((c) => c.path === '/transformations/run');
    expect(runs.map((c) => (c.body as { transformation: { name: string } }).transformation.name)).toEqual([
      'A on',
      'B on',
    ]);
    for (const c of runs) {
      expect(c.body).toMatchObject({ source_id: 'src_9', only_if_missing: true });
    }
  });

  it('a source that is still being read, or any other news, starts nothing', async () => {
    const w = await w3World();
    await w.call('POST', '/prompts', transformation({ apply_to_new_sources: true }));
    await w.news('source.progress', { source_id: 'src_1', status: 'embedding' });
    await w.news('source.progress', { status: 'ready' });
    await w.news('run.updated', { source_id: 'src_1', status: 'ready' });
    await w.settled();
    expect(w.kn).toEqual([]);
    await w.sourceReady('src_1');
    await w.settled();
    expect(w.kn).toHaveLength(1);
  });

  it('a failing run never reaches the source and never stops the next transformation', async () => {
    const w = await w3World();
    await w.call('POST', '/prompts', transformation({ name: 'A', apply_to_new_sources: true }));
    await w.call('POST', '/prompts', transformation({ name: 'B', apply_to_new_sources: true }));
    w.answers.fail = new Error('the model is busy');
    await w.sourceReady('src_1');
    await expect(w.settled()).resolves.toBeUndefined();
    expect(w.kn.filter((c) => c.path === '/transformations/run')).toHaveLength(2);
  });

  it('two sources finishing together are run one after the other, never at once', async () => {
    const w = await w3World();
    await w.call('POST', '/prompts', transformation({ apply_to_new_sources: true }));
    const order: string[] = [];
    let busy = 0;
    let most = 0;
    (w.transformations as unknown as { run: (...a: unknown[]) => Promise<unknown> }).run = async (
      _id: unknown,
      source: unknown,
    ) => {
      busy++;
      most = Math.max(most, busy);
      order.push(`start ${source}`);
      await new Promise((r) => setTimeout(r, 5));
      order.push(`end ${source}`);
      busy--;
      return {};
    };
    await Promise.all([w.sourceReady('src_1'), w.sourceReady('src_2')]);
    await w.settled();
    expect(most).toBe(1);
    expect(order).toEqual(['start src_1', 'end src_1', 'start src_2', 'end src_2']);
  });

  it('lists the summaries a source holds, through Knowledge', async () => {
    const w = await w3World();
    w.answers.insights = [
      {
        id: 'ins_1',
        source_id: 'src_1',
        transformation_id: 'trf_1',
        content_md: 'x',
        model_id: 'm',
        created_at: 'now',
      },
    ];
    const r = await w.call('GET', '/transformations/results?source=src_1');
    expect(r.body.summaries).toHaveLength(1);
    expect(w.kn.at(-1)).toEqual({ method: 'get', path: '/sources/src_1/insights' });
    expect((await w.call('GET', '/transformations/results')).status).toBe(400);
  });
});
