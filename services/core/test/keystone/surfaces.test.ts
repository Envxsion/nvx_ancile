/**
 * ------------------------------------------------------------------
 *  Title    |  DI3c: Keystone answers with surfaces (Core)
 *  Ref      |  K4, K1, RT1 · spec DI3 §6 · wiring/di3c.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Rung 1: words that name a view draw it from Core's own
 *           |  data and the provider is never called, in a private
 *           |  notebook too. Rung 3: the one cheap model that answers
 *           |  may add one surface to its words in the same request,
 *           |  through the real permission gate and the real checker; a
 *           |  call that fails any of it is dropped and the words stand.
 *           |  Open as a thread carries the surface.
 *  How      |  The real route, registry, gateway and surface service
 *           |  (in-memory store). A scripted client stands in for the
 *           |  model and records every request, so each test can say
 *           |  what did and did not reach one. Nothing touches a
 *           |  network.
 * ------------------------------------------------------------------
 */

import type { Surface } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelRequest, StreamChunk } from '../../src/gateway/types';
import { decideView, measure } from '../../src/keystone/decide';
import type { NormaliseCall } from '../../src/keystone/surfaceAnswer';
import type { ViewOpenRequest } from '../../src/keystone/views';
import { gateIn } from '../redteam/harness';
import { ask, CHOICES, emit, events, model, post, words, world } from './surfaceWorld';

const VIEWS = ['usage.spend', 'runs.recent'];

// "this week" runs from Monday to today, so on a Monday it is one day and the view's window reads "today": the clock
// is a Friday, and only Date is faked so the world's own waits still run (30 Nov, a Monday, broke it).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-27T10:00:00'));
});
afterEach(() => vi.useRealTimers());

describe('rung 1: a view answers with no model', () => {
  it('"spend by model this week" draws the chart first, says so, and the provider is never called', async () => {
    const w = await world({ views: { ids: VIEWS } });
    const evs = await ask(w, 'spend by model this week');
    expect(evs.map((e) => e.type)).toEqual(['surface_open', 'surface_done', 'done']);
    const open = evs[0];
    if (open?.type !== 'surface_open') throw new Error('no surface');
    expect(open).toMatchObject({
      rung: 1,
      view: 'usage.spend',
      size: 'tall',
      line: 'Drawn from your usage records. No model was asked.',
      surface: {
        kind: 'chart',
        source: 'ancile',
        spec: { view: 'usage.spend', params: { by: 'model', days: 7 } },
      },
    });
    expect(evs.at(-1)).toMatchObject({ type: 'done', input_tokens: 0, output_tokens: 0, cost_usd: 0 });
    expect(w.client.calls).toHaveLength(0);
    expect(w.opened[0]).toMatchObject({ view: 'usage.spend', params: { by: 'model', days: 7 } });
  });

  it('"my runs today" asks the runs view for today', async () => {
    const w = await world({ views: { ids: VIEWS } });
    const evs = await ask(w, 'my runs today');
    expect(evs[0]).toMatchObject({ type: 'surface_open', rung: 1, view: 'runs.recent' });
    expect(w.opened[0]?.params).toMatchObject({ days: 1 });
    expect(w.client.calls).toHaveLength(0);
  });

  it('a private notebook needs no model of its own for a view, and the surface says it stays here', async () => {
    const w = await world({ views: { ids: VIEWS }, privateNotebooks: ['nb_secret'], models: [model()] });
    const res = await post(w.app, '/keystone/answer', {
      question: 'spend by model this week',
      notebook_id: 'nb_secret',
    });
    expect(res.status).toBe(200);
    const evs = await events(res);
    expect(evs[0]).toMatchObject({
      type: 'surface_open',
      surface: { private: true, notebook_id: 'nb_secret' },
    });
    expect(w.opened[0]?.private).toBe(true);
    expect(w.client.calls).toHaveLength(0);
  });

  it('data the host knows at once rides the stream as paths', async () => {
    const w = await world({
      views: {
        ids: VIEWS,
        open: async (req) => ({
          surface: { ...(await w2(req)), id: 'sf_aaaaaaaaaaaaaaaa' },
          data: [{ path: '/series/0', value: { label: 'small', value: 1.5 } }],
        }),
      },
    });
    // A surface is needed for the schema; build one by hand.
    async function w2(req: ViewOpenRequest): Promise<Surface> {
      return {
        id: 'sf_aaaaaaaaaaaaaaaa',
        thread_id: null,
        notebook_id: null,
        run_id: null,
        kind: 'chart',
        spec: { view: req.view },
        catalog: 0,
        source: 'ancile',
        private: false,
        tainted: false,
        status: 'shown',
        wait: false,
        deadline: null,
        behind_gate: false,
        answer: null,
        created_at: new Date().toISOString(),
        answered_at: null,
      };
    }
    const evs = await ask(w, 'spend by model today');
    expect(evs.map((e) => e.type)).toEqual(['surface_open', 'surface_data', 'surface_done', 'done']);
    expect(evs[1]).toMatchObject({ surface_id: 'sf_aaaaaaaaaaaaaaaa', path: '/series/0' });
  });

  it('a free-form question about the same thing goes to a model, not a chart', async () => {
    const w = await world({
      views: { ids: VIEWS },
      script: () => [words('It rose because of one long run.')],
    });
    const evs = await ask(w, 'why did my spend go up so much last week and what should I change');
    expect(evs[0]?.type).toBe('start');
    expect(w.client.calls).toHaveLength(1);
    expect(w.opened).toHaveLength(0);
  });

  it('asking to read the notebook is a question about it, not a request for a view', async () => {
    const w = await world({ views: { ids: VIEWS } });
    const evs = await ask(w, 'spend by model this week', {
      notebook_id: 'nb_open',
      read: { notebook: true, thread: false },
    });
    expect(evs[0]?.type).toBe('start');
    expect(w.opened).toHaveLength(0);
  });

  it('a view the registry cannot draw falls back to a model: no error for something typed', async () => {
    for (const open of [async () => null, async () => Promise.reject(new Error('boom'))]) {
      const w = await world({ views: { ids: VIEWS, open }, script: () => [words('Words instead.')] });
      const evs = await ask(w, 'spend by model this week');
      expect(evs.map((e) => e.type)).toEqual(['start', 'delta', 'done']);
    }
  });

  it('with no registry bound nothing matches, so the bar is as it was', async () => {
    const w = await world({ script: () => [words('Words.')] });
    const evs = await ask(w, 'spend by model this week');
    expect(evs[0]?.type).toBe('start');
  });

  it('only views the registry holds are offered, at GET /keystone/views', async () => {
    const w = await world({ views: { ids: ['usage.spend'] } });
    const res = await w.app.request('/keystone/views');
    const body = (await res.json()) as { views: { id: string; phrases: string[] }[] };
    expect(body.views.map((v) => v.id)).toEqual(['usage.spend']);
    const none = await world();
    expect(
      ((await (await none.app.request('/keystone/views')).json()) as { views: unknown[] }).views,
    ).toEqual([]);
  });
});

describe('rung 3: the answering model adds one surface to its words', () => {
  it('offers surface_emit with the fields of each kind, once, and draws what the model asks for', async () => {
    const w = await world({ script: () => [words('Two ways to store runs. '), emit(CHOICES)] });
    const evs = await ask(w, 'Which store should the runs use?');
    expect(evs.map((e) => e.type)).toEqual(['start', 'delta', 'surface_open', 'surface_done', 'done']);
    const open = evs[2];
    if (open?.type !== 'surface_open') throw new Error('no surface');
    expect(open).toMatchObject({ rung: 3, size: 'regular', surface: { kind: 'choices', source: 'model' } });
    expect(open.surface.thread_id).toBeNull();
    // One request, with the tool; the words come from it, and no second request was made.
    expect(w.client.calls).toHaveLength(1);
    const sent = w.client.calls[0] as ModelRequest;
    expect(sent.tools?.map((t) => t.name)).toEqual(['surface_emit']);
    expect(sent.tools?.[0]?.description).toContain('choices {');
    expect(sent.tools?.[0]?.description).toContain('action {');
    expect(sent.system).toContain('surface_emit');
    // The gate was asked, on the real arguments.
    expect(w.gated).toMatchObject([
      { action: 'surface.emit', tool: 'surface_emit', runId: null, args: CHOICES, toolTier: 'auto' },
    ]);
  });

  it('GEN2: says the surface is being built when the call begins, and again when the kind is named, before it opens', async () => {
    const begin = (tool: string): StreamChunk => ({ type: 'tool_start', callId: 'call_1', tool });
    const part = (partial: string): StreamChunk => ({
      type: 'tool_args',
      callId: 'call_1',
      tool: 'surface_emit',
      partial,
    });
    const w = await world({
      script: () => [
        words('Two ways. '),
        begin('surface_emit'),
        part('{"ki'),
        part('{"kind":"choices","sp'),
        emit(CHOICES),
      ],
    });
    const evs = await ask(w, 'Which store should the runs use?');
    expect(evs.map((e) => e.type)).toEqual([
      'start',
      'delta',
      'surface_building',
      'surface_building',
      'surface_open',
      'surface_done',
      'done',
    ]);
    expect(evs.filter((e) => e.type === 'surface_building')).toEqual([
      { type: 'surface_building' },
      { type: 'surface_building', kind: 'choices' },
    ]);
  });

  it('GEN2: never says it for a plain answer, or for another tool', async () => {
    const run = async (s: StreamChunk[]) =>
      (await ask(await world({ script: () => s }), 'Which store?')).map((e) => e.type);
    expect(await run([words('Words. ')])).toEqual(['start', 'delta', 'done']);
    expect(await run([words('Words. '), { type: 'tool_start', callId: 'a', tool: 'run_shell' }])).toEqual([
      'start',
      'delta',
      'done',
    ]);
  });

  it('a choice in the bar is stored open for an answer, and never holds anything', async () => {
    const w = await world({
      script: () => [
        words('Pick one. '),
        emit({ kind: 'choices', spec: { ...CHOICES.spec, wait: true, irreversible: true } }),
      ],
    });
    const evs = await ask(w, 'Which store should the runs use?');
    const open = evs.find((e) => e.type === 'surface_open');
    if (open?.type !== 'surface_open') throw new Error('no surface');
    expect(open.surface).toMatchObject({ status: 'waiting', deadline: null });
    expect(open.surface.spec).not.toHaveProperty('wait');
    expect(open.surface.spec).not.toHaveProperty('irreversible');
    // The pick is settled once, through the same service the thread uses.
    const settled = await w.service.answer(open.surface.id, { answer: { picked: 'files' } });
    expect(settled).toMatchObject({ status: 'answered', answer: { picked: 'files' } });
  });

  it('the gate decides: an ask or a refusal drops the surface and the words stand', async () => {
    for (const outcome of ['ask', 'deny']) {
      const w = await world({
        script: () => [words('Words are enough. '), emit(CHOICES)],
        gate: { check: async () => ({ outcome }) as never },
      });
      const evs = await ask(w, 'Which store should the runs use?');
      expect(evs.map((e) => e.type)).toEqual(['start', 'delta', 'done']);
      expect(w.store.rows.size).toBe(0);
    }
  });

  it('with no gate bound nothing is drawn (it never skips the gate)', async () => {
    const w = await world({ script: () => [words('Words. '), emit(CHOICES)], gate: null });
    const evs = await ask(w, 'Which store should the runs use?');
    expect(evs.map((e) => e.type)).toEqual(['start', 'delta', 'done']);
  });

  it('a spec that fails the checker is dropped, with no second request and no error', async () => {
    const yesNo = {
      kind: 'choices',
      spec: {
        ask: 'Should I use Postgres?',
        options: [
          { id: 'y', label: 'Yes' },
          { id: 'n', label: 'No' },
        ],
      },
    };
    const w = await world({ script: () => [words('Use Postgres. '), emit(yesNo)] });
    const evs = await ask(w, 'Should I use Postgres?');
    expect(evs.map((e) => e.type)).toEqual(['start', 'delta', 'done']);
    expect(w.client.calls).toHaveLength(1);
    expect(w.store.rows.size).toBe(0);
  });

  it('a kind that is not offered, a tool that is not ours and a second call are all ignored', async () => {
    const w = await world({
      script: () => [
        words('Words. '),
        { type: 'tool_call', callId: 'a', tool: 'run_shell', args: { cmd: 'ls' } },
        emit({ kind: 'diagram', spec: {} }, 'b'),
        emit(CHOICES, 'c'),
      ],
    });
    const evs = await ask(w, 'Which store should the runs use?');
    // The first call (the other tool) was the one tried; nothing drew, and the rest were not run.
    expect(evs.map((e) => e.type)).toEqual(['start', 'delta', 'done']);
    expect(w.store.rows.size).toBe(0);
  });

  it('a model that only calls the tool is not an empty answer', async () => {
    const w = await world({ script: () => [emit(CHOICES)] });
    const evs = await ask(w, 'Which store should the runs use?');
    expect(evs.map((e) => e.type)).toEqual(['start', 'surface_open', 'surface_done', 'done']);
  });

  it('a model without tools, or any fallback without them, is sent no tool', async () => {
    const w = await world({
      models: [model({ capabilities: [] })],
      script: () => [words('Plain.')],
    });
    await ask(w, 'Which store should the runs use?');
    expect((w.client.calls[0] as ModelRequest).tools).toBeUndefined();
    expect((w.client.calls[0] as ModelRequest).system).not.toContain('surface_emit');
    expect((w.client.calls[0] as ModelRequest).maxOutputTokens).toBe(500);
  });

  it('a fallback without tools is left out, and the model that answers first is still offered cards', async () => {
    // 25 Nov: one tool-less free model among the fallbacks took the cards from every answer in the bar.
    const w = await world({
      models: [
        model(),
        model({
          id: 'box/plain',
          provider_model: 'plain',
          capabilities: [],
          price: { input_per_mtok: 1, output_per_mtok: 3 },
        }),
      ],
      script: () => [words('Plain.')],
    });
    await ask(w, 'Which store should the runs use?');
    expect((w.client.calls[0] as ModelRequest).tools?.length).toBeGreaterThan(0);
    expect((w.client.calls[0] as ModelRequest).system).toContain('surface_emit');
    // Room to write the card: a comparison or a compose card cut off half-written draws nothing.
    expect((w.client.calls[0] as ModelRequest).maxOutputTokens).toBeGreaterThanOrEqual(2000);
  });

  it('a question nothing in the workspace is about is answered from what the model knows; one with sources keeps to them', async () => {
    const plain = await world({ script: () => [words('Eight pins.')] });
    await ask(plain, 'What are the pins on a 555 timer?');
    const known = (plain.client.calls[0] as ModelRequest).system ?? '';
    expect(known).toContain('own general knowledge');
    expect(known).not.toContain('cite it after each claim');

    const sourced = await world({ script: () => [words('Here. [1]')], passages: true });
    await ask(sourced, 'What should I do next with the saved page?', { notebook_id: 'nb_open' });
    const kept = (sourced.client.calls[0] as ModelRequest).system ?? '';
    expect(kept).toContain('cite it after each claim');
    // 25 Nov: material about something else (this very chat, imported) is ignored, not answered from.
    expect(kept).toContain('When it does not');
  });

  it('an answer that drew on the person’s sources marks its surface as outside content, and an action card says so', async () => {
    const card = {
      kind: 'action',
      spec: {
        title: 'Keep going from here',
        why: 'The plan is ready to look at.',
        actions: [{ id: 'new', label: 'Start a new thread', action: 'new-thread' }],
      },
    };
    const w = await world({ script: () => [words('Here. [1] '), emit(card)], passages: true });
    const evs = await ask(w, 'What should I do next with the saved page?', { notebook_id: 'nb_open' });
    const open = evs.find((e) => e.type === 'surface_open');
    expect(open).toMatchObject({ surface: { kind: 'action', tainted: true } });
  });

  it('a private notebook marks the surface private', async () => {
    const w = await world({
      privateNotebooks: ['nb_p'],
      models: [
        model({
          id: 'ollama/home',
          provider: 'ollama',
          base_url: 'http://127.0.0.1:11434',
          provider_model: 'scripted',
          price: { input_per_mtok: 0, output_per_mtok: 0 },
        }),
      ],
      script: () => [words('Words. '), emit(CHOICES)],
    });
    const evs = await ask(w, 'Which store should the runs use?', { notebook_id: 'nb_p' });
    expect(evs.find((e) => e.type === 'surface_open')).toMatchObject({ surface: { private: true } });
  });

  it('the real gate allows it in every preset, on the real arguments, with no run', async () => {
    for (const preset of ['careful', 'balanced', 'hands_off', 'auto'] as const) {
      const gate = await gateIn(preset);
      const w = await world({
        script: () => [words('Words. '), emit(CHOICES)],
        gate: { check: (req) => gate.check({ ...req, userId: 'u' } as never) },
      });
      const evs = await ask(w, 'Which store should the runs use?');
      expect(
        evs.map((e) => e.type),
        preset,
      ).toContain('surface_open');
    }
  });
});

describe('Open as a thread carries the surface', () => {
  it('gives the thread a copy of its own, the pick made in the bar, and the block that shows it', async () => {
    const w = await world({ script: () => [words('Two ways. '), emit(CHOICES)] });
    const evs = await ask(w, 'Which store should the runs use?');
    const open = evs.find((e) => e.type === 'surface_open');
    if (open?.type !== 'surface_open') throw new Error('no surface');
    await w.service.answer(open.surface.id, { answer: { picked: 'files' } });
    const res = await post(w.app, '/keystone/answer/thread', {
      question: 'Which store should the runs use?',
      answer: 'Two ways.',
      surface_id: open.surface.id,
    });
    expect(res.status).toBe(201);
    const { thread_id } = (await res.json()) as { thread_id: string };
    const msgs = await w.threads.messages(thread_id);
    const text = msgs
      .at(-1)
      ?.parts.map((p) => (p.type === 'text' ? p.text : ''))
      .join('');
    const id = /```ancile-surface\n(sf_[a-z0-9]{16})\n```/.exec(text ?? '')?.[1];
    expect(id).toBeTruthy();
    expect(id).not.toBe(open.surface.id);
    const copy = await w.service.read(id as string);
    expect(copy).toMatchObject({
      thread_id,
      kind: 'choices',
      status: 'answered',
      answer: { picked: 'files' },
    });
  });

  it('a view answer carries its view and params, and a gone surface leaves the words alone', async () => {
    const w = await world({ views: { ids: VIEWS } });
    const evs = await ask(w, 'spend by model this week');
    const open = evs[0];
    if (open?.type !== 'surface_open') throw new Error('no surface');
    const ok = await post(w.app, '/keystone/answer/thread', {
      question: 'spend by model this week',
      answer: 'Spend by model, last 7 days.',
      surface_id: open.surface.id,
    });
    const { thread_id } = (await ok.json()) as { thread_id: string };
    const text = (await w.threads.messages(thread_id))
      .at(-1)
      ?.parts.map((p) => (p.type === 'text' ? p.text : ''))
      .join('');
    expect(text).toContain('```ancile-surface');
    const gone = await post(w.app, '/keystone/answer/thread', {
      question: 'spend by model this week',
      answer: 'Spend by model, last 7 days.',
      surface_id: 'sf_zzzzzzzzzzzzzzzz',
    });
    expect(gone.status).toBe(201);
    const t2 = ((await gone.json()) as { thread_id: string }).thread_id;
    const t2text = (await w.threads.messages(t2))
      .at(-1)
      ?.parts.map((p) => (p.type === 'text' ? p.text : ''))
      .join('');
    expect(t2text).toBe('Spend by model, last 7 days.');
  });
});

describe('rung 2: a decision model picks a view the words missed (off until measured)', () => {
  const picks = (view: string, confidence = 0.93) => {
    const asked: { task: string; request: unknown; ctx: unknown }[] = [];
    const router = {
      decide: async (task: string, request: unknown, ctx: unknown) => {
        asked.push({ task, request, ctx });
        return {
          ok: true as const,
          answers: {
            route: {
              type: 'choice' as const,
              choice: view,
              confidence,
              probabilities: { [view]: confidence },
            },
          },
          receipt: { route: 'cf_clef_flash' },
          tried: [],
        };
      },
    };
    return { router: router as never, asked };
  };

  it('is off unless it is bound and switched on: the words that miss go to the model as before', async () => {
    const { router, asked } = picks('usage.spend');
    const w = await world({ views: { ids: VIEWS }, script: () => [words('Some words.')] });
    // Bound, but switched off.
    w.surfaces.bindDecider(router, () => false);
    expect((await ask(w, 'how much have I burned lately'))[0]?.type).toBe('start');
    expect(asked).toHaveLength(0);
    // Never bound.
    const none = await world({ views: { ids: VIEWS }, script: () => [words('Some words.')] });
    expect((await ask(none, 'how much have I burned lately'))[0]?.type).toBe('start');
  });

  it('switched on, a confident pick draws the view with no model writing anything, and says so', async () => {
    const { router, asked } = picks('usage.spend');
    const w = await world({ views: { ids: VIEWS } });
    w.surfaces.bindDecider(router, () => true);
    const evs = await ask(w, 'how much have I burned lately');
    expect(evs.map((e) => e.type)).toEqual(['surface_open', 'surface_done', 'done']);
    expect(evs[0]).toMatchObject({
      rung: 2,
      view: 'usage.spend',
      line: 'Drawn from your usage records. A decision model picked this view (cf_clef_flash); no model wrote anything.',
    });
    expect(w.client.calls).toHaveLength(0);
    // Its parameters are the defaults: the decision model chose the view and nothing else.
    expect(w.opened[0]?.params).toMatchObject({ by: 'model', days: 7 });
    expect(asked[0]).toMatchObject({ task: 'keystone_intent' });
  });

  it('a low probability, "none", or a view that is not there goes on to the model', async () => {
    for (const p of [picks('usage.spend', 0.5), picks('none', 0.99), picks('made.up', 0.99)]) {
      const w = await world({ views: { ids: VIEWS }, script: () => [words('Words.')] });
      w.surfaces.bindDecider(p.router, () => true);
      expect((await ask(w, 'how much have I burned lately'))[0]?.type).toBe('start');
    }
  });

  it('a private scope asks only a decision model on this computer', async () => {
    const { router, asked } = picks('usage.spend');
    const w = await world({ views: { ids: VIEWS }, privateNotebooks: ['nb_p'] });
    w.surfaces.bindDecider(router, () => true);
    await post(w.app, '/keystone/answer', { question: 'how much have I burned lately', notebook_id: 'nb_p' });
    expect(asked[0]?.ctx).toMatchObject({ private: true, only: 'local' });
  });

  it('a router that throws, or a long conversation, costs nothing: the model answers', async () => {
    const w = await world({ views: { ids: VIEWS }, script: () => [words('Words.')] });
    w.surfaces.bindDecider({ decide: async () => Promise.reject(new Error('down')) } as never, () => true);
    expect((await ask(w, 'how much have I burned lately'))[0]?.type).toBe('start');
    const { router, asked } = picks('usage.spend');
    w.surfaces.bindDecider(router, () => true);
    await ask(w, `${'tell me everything about my spending habits and why '.repeat(4)}please`);
    expect(asked).toHaveLength(0);
  });

  it('puts at most twelve views and "none" to the model', async () => {
    const { router, asked } = picks('v0');
    const many = Array.from({ length: 15 }, (_, i) => ({
      id: `v${i}`,
      title: `View ${i}`,
      phrases: [`thing${i}`],
      params: { defaults: {} },
    }));
    const out = await decideView(router, 'how much have I burned lately', many);
    expect(out?.match.id).toBe('v0');
    type Asked = { questions: { route: { criteria: Record<string, string> } } };
    const sent = asked[0]?.request as Asked;
    const q = sent.questions.route.criteria;
    expect(Object.keys(q)).toHaveLength(13);
    expect(Object.keys(q).at(-1)).toBe('none');
  });
});

describe('the decision route can be measured before it is switched on', () => {
  it('counts right picks, wrong picks (the harmful miss) and misses, with the time each took', async () => {
    let t = 0;
    const clock = () => t;
    const answers: Record<string, string | null> = {
      'a one': 'usage.spend',
      'a two': 'usage.spend',
      'a three': null,
      'a four': 'runs.recent',
    };
    const expectIds: Record<string, string | null> = {
      'a one': 'usage.spend',
      'a two': 'runs.recent',
      'a three': 'usage.spend',
      'a four': null,
    };
    const r = await measure(
      async (q) => {
        t += q.endsWith('four') ? 400 : 100;
        const id = answers[q];
        return id ? { match: { id, title: id, params: {}, label: id }, confidence: 0.9, by: 'x' } : null;
      },
      Object.entries(expectIds).map(([question, expect]) => ({ question, expect })),
      clock,
    );
    expect(r).toMatchObject({ cases: 4, right: 1, wrongPick: 2, missed: 1, p50Ms: 100, p95Ms: 400 });
  });
});

describe('rung 3 with a real model: the names models use, in one call', () => {
  /** What a stand-in for release/0.2.0's reader does: title is ask, a string option is { id, label }. */
  const reads: NormaliseCall = (raw) => {
    const r = raw as { kind: string; spec: { title?: string; options?: unknown[] } };
    const spec: Record<string, unknown> = { ...r.spec };
    if (spec.title !== undefined) {
      spec.ask = spec.title;
      spec.title = undefined;
      delete spec.title;
    }
    spec.options = (r.spec.options ?? []).map((o) =>
      typeof o === 'string' ? { id: o.toLowerCase(), label: o } : o,
    );
    return { call: { kind: r.kind, spec }, notes: ['title read as ask'] };
  };
  const AS_WRITTEN = {
    kind: 'choices',
    spec: { title: 'Which store?', options: ['Postgres', 'Files'], default: 'postgres' },
  };

  it('reads the call first, so the checker sees ours; the gate sees the arguments as the model sent them', async () => {
    const w = await world({ normalise: reads, script: () => [words('Two ways. '), emit(AS_WRITTEN)] });
    const evs = await ask(w, 'Which store should the runs use?');
    const open = evs.find((e) => e.type === 'surface_open');
    expect(open).toMatchObject({ rung: 3, surface: { kind: 'choices', spec: { ask: 'Which store?' } } });
    expect(w.gated[0]).toMatchObject({ args: AS_WRITTEN });
  });

  it('reads the call with the release reader by default (no stand-in), so the same call is drawn', async () => {
    const w = await world({ script: () => [words('Two ways. '), emit(AS_WRITTEN)] });
    const evs = await ask(w, 'Which store should the runs use?');
    const open = evs.find((e) => e.type === 'surface_open');
    expect(open).toMatchObject({ rung: 3, surface: { kind: 'choices', spec: { ask: 'Which store?' } } });
  });

  it('puts each kind’s shape in the tool, so no guide has to be read first', async () => {
    const w = await world({ script: () => [words('Plain.')] });
    await ask(w, 'Which store should the runs use?');
    const description = (w.client.calls[0] as ModelRequest).tools?.[0]?.description ?? '';
    for (const field of ['ask', 'options', 'attributes', 'items', 'actions'])
      expect(description).toContain(field);
    // One request, one call: the description never asks the model to come back for a guide.
    expect(description).not.toMatch(/kind alone|read (its|the) guide/i);
  });
});
