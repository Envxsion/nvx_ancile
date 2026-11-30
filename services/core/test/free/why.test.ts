/**
 * FR1b item 3: the Why panel's model line says "a free offer" with its data terms badge when a free
 * offer answered. The answer is a real turn through the harness (the conductor, the worker, the
 * gateway), and the line is read from the real GET /messages/:id/explain.
 */
import { type Explain, type FreeOffer, NO_END, NO_LIMITS } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { FreeAnswers } from '../../src/free/answers';
import type { FreeCatalogue } from '../../src/free/catalogue';
import { FreeReader } from '../../src/free/reader';
import { type Harness, harness } from '../support/harness';

const offer = (over: Partial<FreeOffer> = {}): FreeOffer => ({
  id: 'fake/script',
  kind: 'model',
  provider: 'fake',
  provider_name: 'Fake',
  model: 'script',
  name: 'Offline test model (free)',
  limits: NO_LIMITS,
  context_window: 32_000,
  data_terms: 'kept_30_days',
  terms_source: 'https://example.test/terms',
  terms_read: '2026-10-20',
  terms_note: null,
  source_url: null,
  source_read: null,
  first_seen: '2026-11-20T00:00:00.000Z',
  last_seen: '2026-11-22T00:00:00.000Z',
  end: NO_END,
  stealth: false,
  claims: [{ source: 'openrouter', own: true, seen_at: '2026-11-22T00:00:00.000Z' }],
  status: 'usable',
  status_reason: 'The provider’s own answer says it is free.',
  paused_since: null,
  looked_terms: 'kept_30_days',
  looked_limits: NO_LIMITS,
  own_score: null,
  ...over,
});

/** Just enough of the catalogue for the reader: a fixed list. */
const listOf = (offers: FreeOffer[]) =>
  ({
    offers: async () => offers,
    state: async () => ({ checked_at: '2026-11-22T00:00:00.000Z' }),
    mark: async () => true,
    onChange: () => undefined,
  }) as unknown as Pick<FreeCatalogue, 'offers' | 'state' | 'mark' | 'onChange'>;

let h: Harness;
afterEach(async () => {
  await h?.close();
});

async function world(offers: FreeOffer[]) {
  let answers: FreeAnswers | null = null;
  h = await harness({ trust: { free: (m) => (answers ? answers.of(m) : Promise.resolve(null)) } });
  const reader = new FreeReader(listOf(offers));
  await reader.refresh();
  answers = new FreeAnswers(h.settings, reader, () => false);
  h.gateway.observe({ finished: answers.finished });
  return { answers, reader };
}

async function explained(text = 'hello') {
  const thread = await h.newThread();
  const sent = await h.send(thread, `/say ${text}`);
  await h.settle(sent.run_id);
  const x = await h.call<Explain>('GET', `/messages/${sent.assistant_message_id}/explain`);
  expect(x.status).toBe(200);
  return x.body;
}

describe('the Why panel names a free offer that answered', () => {
  it('says which offer and how its provider treats the data, as read when it answered', async () => {
    await world([offer()]);
    const x = await explained();
    expect(x.model.id).toBe('offline/test');
    expect(x.free).toEqual({
      offer_id: 'fake/script',
      name: 'Offline test model (free)',
      data_terms: 'kept_30_days',
      terms_words: 'Kept up to 30 days',
      terms_read: '2026-10-20',
    });
  });

  it('says nothing when the model that answered is not a free offer', async () => {
    await world([offer({ id: 'someone/else', provider: 'someone', model: 'else' })]);
    expect((await explained()).free).toBeNull();
  });

  it('keeps the terms it read then: a later change does not rewrite an answer', async () => {
    const { reader } = await world([offer()]);
    const x = await explained();
    expect(x.free?.data_terms).toBe('kept_30_days');
    // The provider's terms get worse afterwards; the reader reads the new list.
    (reader as unknown as { offers: Map<string, FreeOffer> }).offers.set(
      'fake/script',
      offer({ data_terms: 'may_train' }),
    );
    const again = await h.call<Explain>('GET', `/messages/${x.message_id}/explain`);
    expect(again.body.free?.data_terms).toBe('kept_30_days');
    expect(again.body.free?.terms_words).toBe('Kept up to 30 days');
  });

  it('is remembered across a restart of Core (it is saved with the settings)', async () => {
    const { reader } = await world([offer()]);
    const x = await explained();
    const after = new FreeAnswers(h.settings, reader, () => false);
    expect(await after.of({ run_id: x.run_id, model_id: x.model.id })).toMatchObject({
      offer_id: 'fake/script',
    });
  });

  it('never keeps more than the last hundred', async () => {
    const { answers } = await world([offer()]);
    for (let i = 0; i < 105; i++)
      answers.finished({
        model: {
          provider: 'fake',
          provider_model: 'script',
          price: { input_per_mtok: 0, output_per_mtok: 0 },
          id: 'offline/test',
        } as never,
        purpose: 'chat',
        notebookId: null,
        runId: `run_${i}`,
        ms: 1,
        costUsd: 0,
      });
    expect(await answers.of({ run_id: 'run_0', model_id: 'offline/test' })).toBeNull();
    expect(await answers.of({ run_id: 'run_104', model_id: 'offline/test' })).not.toBeNull();
  });
});
