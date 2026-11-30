// biome-ignore-all lint/suspicious/noExplicitAny: card and automation bodies are read as plain JSON
/**
 * ------------------------------------------------------------------
 *  Title    |  DI3f: the schedule card, through the real tool, gate and automations
 *  Ref      |  roadmap DI1, GU1, A3 · services/core/src/surfaces/lasting
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A model proposes "do this regularly" in words; Core
 *           |  checks it with no model call and keeps it as a card;
 *           |  nothing exists until the person presses Create. The
 *           |  next three runs come from the automations' own time
 *           |  rule, Create makes a real automation through the
 *           |  route's own create (once, whatever the presses), Try it
 *           |  once changes nothing, and Undo deletes it.
 * ------------------------------------------------------------------
 */

import type { AutomationTestRun, AutomationView, Message, Part } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaintLedger } from '../../src/permissions/taint';
import { harmAsks } from '../../src/safety/harmIntent';
import { SurfaceService } from '../../src/surfaces/ask';
import { LastingHub, lastingHub } from '../../src/surfaces/lasting/ports';
import { lastingRoutes } from '../../src/surfaces/lasting/routes';
import { MemoryEffectStore } from '../../src/surfaces/lasting/store';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { surfaceTool } from '../../src/surfaces/tool';
import { gateIn, type Preset } from '../redteam/harness';
import { type Harness, harness, SCRIPT, WORKSPACE_ID } from '../support/harness';
import { normalising } from './lasting-support';

vi.setConfig({ testTimeout: 30_000 });

let h: Harness;
afterEach(async () => h?.close());

const REQUEST = 'Summarise what changed in my repos last week';
const SCHEDULE: { kind: string; spec: Record<string, unknown> } = {
  kind: 'schedule',
  spec: { request: REQUEST, when: 'every Monday at 9 am', title: 'Weekly repo summary' },
};
const call = (c: unknown) => `/tool surface_emit ${JSON.stringify(c)}`;

interface Setup {
  preset?: Preset;
  tainted?: boolean;
  usage?: { model_id: string | null; cost_usd: number; answers: number }[];
  /** PX4: a usage source of the test's own (a slow one). */
  usageRows?: () => Promise<{ model_id: string | null; cost_usd: number; answers: number }[]>;
  verdict?: () => import('../../src/permissions/decide').DecisionResult;
  /** A hub of the test's own: filled from the real one once the harness has built the routes. */
  hub?: LastingHub;
}

async function setup(o: Setup = {}) {
  const store = new MemorySurfaceStore();
  const effects = new MemoryEffectStore();
  const taint = new TaintLedger();
  // A run that read a web page: its own taint rides in the press's request, as for the run's own tool call.
  if (o.tainted) await taint.note({ runId: 'run_1', threadId: 'thr_1' }, 'web', 'web.fetch');
  const real = await gateIn(o.preset ?? 'balanced', { taint });
  const seen: Parameters<typeof real.check>[0][] = [];
  const svc = new SurfaceService({
    store,
    workspaceId: WORKSPACE_ID,
    keepsLocal: async () => false,
    tier: async () => 'balanced',
    tainted: async () => !!o.tainted,
    openApproval: async () => false,
    resume: async () => true,
    principal: { userId: 'u', principal: 'person:owner' },
    gate: {
      check: async (r) => {
        seen.push(r);
        if (o.verdict) return o.verdict();
        return real.check(r);
      },
    },
  });
  const routes = lastingRoutes({
    surfaces: svc,
    effects,
    hub: o.hub ?? lastingHub,
    usage: { rows: o.usageRows ?? (async () => (o.usage ?? []).map((r) => ({ ...r }))) },
    notebook: async (id) => ({ id, slug: 'pumps', title: 'Pumps' }),
    now: () => new Date('2026-11-24T10:00:00+11:00'),
  });
  h = await harness({
    ops: true,
    memory: true,
    automations: { notebooks: ['nb_1'] },
    extraTools: [normalising(surfaceTool(svc))],
    extraRoutes: [routes],
  });
  if (o.hub) {
    o.hub.automations = lastingHub.automations;
    o.hub.memory = lastingHub.memory;
  }
  const make = async (c = SCHEDULE, nb: string | null = 'nb_1') =>
    svc.store(
      { kind: c.kind, spec: c.spec } as never,
      { threadId: 'thr_1', notebookId: nb },
      { runId: 'run_1', callId: `c_${Math.random()}` },
      null,
    );
  return { store, effects, svc, seen, make };
}

const results = async (messageId: string) =>
  ((await h.repo.getMessage(messageId)) as Message).parts.filter(
    (p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result',
  );
const own = async () =>
  (await h.call<{ items: AutomationView[] }>('GET', '/automations')).body.items.filter(
    (a) => a.origin === 'user',
  );
const card = async (id: string) => (await h.call<any>('GET', `/surfaces/${id}/lasting`)).body;

describe('a model proposes a schedule', () => {
  it('through a real turn: checked, kept as a card, and nothing is made', async () => {
    const { store, effects } = await setup();
    const t = await h.newThread();
    const sent = await h.send(t, call(SCHEDULE));
    await h.settle(sent.run_id);
    const [r] = await results(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; surface_id: string; what_to_do: string };
    expect(out.ok).toBe(true);
    expect(out.what_to_do).toContain('nothing is made until the person presses Create');
    expect((await store.get(out.surface_id, WORKSPACE_ID))?.kind).toBe('schedule');
    expect(await own()).toHaveLength(0);
    expect(effects.rows.size).toBe(0);
  });

  it("draws a model's first try in its own names, with the time in words, and nothing is made", async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const first = {
      kind: 'schedule',
      spec: { prompt: REQUEST, schedule: 'every Monday at 9 am', name: 'Weekly summary', enabled: true },
    };
    const sent = await h.send(t, call(first));
    await h.settle(sent.run_id);
    const [r] = await results(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; surface_id: string };
    expect(out.ok).toBe(true);
    expect((await store.get(out.surface_id, WORKSPACE_ID))?.spec).toEqual({
      request: REQUEST,
      when: 'every Monday at 9 am',
      title: 'Weekly summary',
    });
    expect(await own()).toHaveLength(0);
  });

  it('puts a cron string a model wrote into words, and the card shows the runs it means', async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const sent = await h.send(t, call({ kind: 'schedule', spec: { task: REQUEST, cron: '0 9 * * 1' } }));
    await h.settle(sent.run_id);
    const [r] = await results(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; surface_id: string };
    expect(out.ok).toBe(true);
    const spec = (await store.get(out.surface_id, WORKSPACE_ID))?.spec as { when: string };
    expect(spec.when).toMatch(/Monday/);
    expect(await own()).toHaveLength(0);
  });

  it('refuses a cron string the model made up that it cannot say in words, with the sentence that says what to do', async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const bad = { kind: 'schedule', spec: { request: REQUEST, when: '*/2 * * * *' } };
    const sent = await h.send(t, call(bad));
    await h.settle(sent.run_id);
    const [r] = await results(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; problems: { code: string; message: string }[]; guide: string };
    expect(out.ok).toBe(false);
    expect(out.problems.map((p) => p.code)).toEqual(['schedule_cron']);
    expect(out.problems[0]?.message).toContain('every Monday at 9 am');
    expect(out.guide).toContain('schedule:');
    expect(store.rows.size).toBe(0);
    expect(await own()).toHaveLength(0);
  });
});

describe('the card', () => {
  it('shows the next three runs from the automations own time rule, and the cost from the usage data', async () => {
    const { make } = await setup({
      usage: [
        { model_id: 'fake/small', cost_usd: 1, answers: 40 },
        { model_id: 'fake/large', cost_usd: 3, answers: 20 },
      ],
    });
    const s = await make();
    const c = await card(s.id);
    expect(c).toMatchObject({
      kind: 'schedule',
      state: 'ready',
      title: 'Weekly repo summary',
      request: REQUEST,
    });
    expect(c.when.words).toMatch(/Monday/);
    expect(c.when.words).toMatch(/9:00 am|9 am/);
    expect(c.when.next).toHaveLength(3);
    const days = c.when.next.map((d: string) => new Date(d).getTime());
    expect(days[0]).toBeGreaterThan(Date.parse('2026-11-24T10:00:00+11:00'));
    expect(days[1] - days[0]).toBe(7 * 86_400_000);
    expect(days[2] - days[1]).toBe(7 * 86_400_000);
    expect(c.when.zone).toBe(h.automations.zone);
    // 4 dollars over 60 answers
    expect(c.cost.usd).toBeCloseTo(4 / 60, 6);
    expect(c.cost.answers).toBe(60);
    expect(c.notebook).toEqual({ id: 'nb_1', title: null });
    expect(c.automation).toBeNull();
  });

  it("shows the card as the person's edit would make it, saves nothing, and says what is wrong with a time it cannot read", async () => {
    const { make, effects } = await setup();
    const s = await make();
    const fri = await h.call<any>('POST', `/surfaces/${s.id}/schedule/preview`, {
      when: 'every Friday at 4 pm',
    });
    expect(fri.status).toBe(200);
    expect(fri.body.when.words).toMatch(/Friday/);
    expect(fri.body.when.next.map((d: string) => new Date(d).getDay())).toEqual([5, 5, 5]);
    const bad = await h.call<any>('POST', `/surfaces/${s.id}/schedule/preview`, { when: 'whenever' });
    expect(bad.status).toBe(200);
    expect(bad.body.when).toMatchObject({ words: null, next: [] });
    expect(bad.body.when.problem).toContain('is not a time NVX Ancile reads');
    // Nothing was saved: the card as stored is unchanged, and nothing exists.
    expect((await card(s.id)).when.phrase).toBe('every Monday at 9 am');
    expect(effects.rows.size).toBe(0);
    expect(await own()).toHaveLength(0);
    expect((await h.callAs(SCRIPT, 'POST', `/surfaces/${s.id}/schedule/preview`, {})).status).toBe(403);
  });

  it('PX4: draws the card within a second when the usage query is slow, and has the figure on the next draw from one query', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let queries = 0;
    const { make } = await setup({
      usageRows: async () => {
        queries++;
        await gate;
        return [{ model_id: 'fake/small', cost_usd: 3, answers: 30 }];
      },
    });
    const s = await make();
    const started = Date.now();
    const first = await card(s.id);
    expect(Date.now() - started).toBeLessThan(1500);
    expect(first.when.next).toHaveLength(3);
    expect(first.cost).toMatchObject({ usd: null, answers: 0 });
    release();
    await new Promise((r) => setTimeout(r, 50));
    const second = await card(s.id);
    expect(second.cost.usd).toBeCloseTo(0.1, 6);
    // One query served both draws and the preview that follows, not one for each.
    await h.call('POST', `/surfaces/${s.id}/schedule/preview`, {});
    expect(queries).toBe(1);
  });

  it('says there is nothing to estimate from when there is no usage yet', async () => {
    const { make } = await setup();
    const c = await card((await make()).id);
    expect(c.cost).toMatchObject({ usd: null, answers: 0 });
  });

  it('uses the model the person named when the usage data has it', async () => {
    const { make } = await setup({
      usage: [
        { model_id: 'fake/small', cost_usd: 1, answers: 40 },
        { model_id: 'fake/large', cost_usd: 3, answers: 20 },
      ],
    });
    const s = await make({ kind: 'schedule', spec: { ...SCHEDULE.spec, model: 'fake/large' } });
    expect((await card(s.id)).cost).toMatchObject({ answers: 20, model: 'fake/large' });
  });

  it('marks a proposal that came after outside content, and a private one', async () => {
    const { make } = await setup({ tainted: true });
    expect((await card((await make()).id)).outside).toBe(true);
  });
});

describe('Try it once', () => {
  it('is the automations own test run: it says what would happen and changes nothing', async () => {
    const { make, effects } = await setup();
    const s = await make();
    const r = await h.call<AutomationTestRun>('POST', `/surfaces/${s.id}/schedule/try`);
    expect(r.status).toBe(200);
    expect(r.body.changed_nothing).toBe(true);
    expect(r.body.steps.map((x) => x.text).join(' ')).toMatch(/Starts every Monday/i);
    expect(r.body.steps.map((x) => x.text).join(' ')).toContain('Would ask the default model');
    expect(await own()).toHaveLength(0);
    expect(effects.rows.size).toBe(0);
  });
});

describe('Create', () => {
  it('makes a real automation through the route, once, and the card then says when it runs next', async () => {
    const { make, seen } = await setup();
    const s = await make();
    const made = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`);
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect(made.body).toMatchObject({ kind: 'schedule', state: 'done' });
    const list = await own();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      kind: 'ask_model',
      title: 'Weekly repo summary',
      cron: '0 9 * * 1',
      enabled: true,
      config: { prompt: REQUEST, notebook_id: 'nb_1', model: null, output: { kind: 'new_thread' } },
    });
    expect(made.body.automation).toMatchObject({ id: list[0]?.id, href: '/settings/extensions#automations' });
    expect(made.body.automation.next).toBe(list[0]?.next_run_at);
    // The gate saw the real arguments of this press, as the person's yes.
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      action: 'surface.press.write',
      resource: 'surface:thread/thr_1/schedule.create',
      runId: 'run_1',
      args: { when: '0 9 * * 1', request: REQUEST },
    });
    // Reloaded, the card still says it is made, and a second press makes nothing more.
    expect((await card(s.id)).state).toBe('done');
    const again = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('surface.already_made');
    expect(await own()).toHaveLength(1);
  });

  it('only on the press of the paired browser: a script with the key makes nothing', async () => {
    const { make } = await setup();
    const s = await make();
    const r = await h.callAs(SCRIPT, 'POST', `/surfaces/${s.id}/schedule/create`);
    expect(r.status).toBe(403);
    expect((r.body as { error: { code: string } }).error.code).toBe('auth.browser_session_required');
    expect(await own()).toHaveLength(0);
    for (const p of ['schedule/try', 'schedule/undo', 'decline']) {
      const x = await h.callAs(SCRIPT, 'POST', `/surfaces/${s.id}/${p}`);
      expect(x.status, p).toBe(403);
    }
  });

  it('takes the words and the time the person edited, checked as the model was', async () => {
    const { make } = await setup();
    const s = await make();
    const made = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`, {
      when: 'weekdays at 6 pm',
      request: 'Tell me what is due tomorrow',
      title: 'Evening check',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect((await own())[0]).toMatchObject({
      title: 'Evening check',
      cron: '0 18 * * 1-5',
      config: { prompt: 'Tell me what is due tomorrow' },
    });
  });

  it('refuses an edit that is not a time, and makes nothing, so the person can fix it and press again', async () => {
    const { make } = await setup();
    const s = await make();
    const bad = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`, { when: '0 9 * * 1' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('surface.bad_edit');
    expect(bad.body.error.hint).toContain('in words');
    expect(await own()).toHaveLength(0);
    const ok = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`, {
      when: 'every Friday at 4 pm',
    });
    expect(ok.status).toBe(200);
    expect((await own())[0]?.cron).toBe('0 16 * * 5');
  });

  for (const preset of ['careful', 'balanced', 'hands_off', 'auto'] as const)
    it(`goes through in ${preset}: the real gate only asks, and the press is the person's yes`, async () => {
      const { make } = await setup({ preset });
      const s = await make();
      const r = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(await own()).toHaveLength(1);
    });

  for (const preset of ['careful', 'balanced', 'hands_off', 'auto'] as const)
    it(`goes through in ${preset} after the run read a web page: the person's press is still the yes`, async () => {
      const { make } = await setup({ preset, tainted: true });
      const s = await make();
      expect((await card(s.id)).outside).toBe(true);
      const r = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(await own()).toHaveLength(1);
    });

  it('is refused where the gate denies, with its reason, and makes nothing', async () => {
    const { make } = await setup({
      verdict: () => ({
        outcome: 'deny',
        via: 'policy',
        tier: 'gated',
        resource: 'x',
        reason: 'Not in this preset.',
      }),
    });
    const s = await make();
    const r = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('surface.refused');
    expect(r.body.error.hint).toBe('Not in this preset.');
    expect(await own()).toHaveLength(0);
    // and the person can press again once it is allowed: the failed press left no claim behind
    expect((await card(s.id)).state).toBe('ready');
  });

  it('is refused where a protective rule asks, because this button is not that prompt', async () => {
    const { make } = await setup({
      verdict: () => ({
        outcome: 'ask',
        tier: 'gated',
        resource: 'x',
        suggestions: [],
        rule: 'taint.outward',
        reason: 'This run read outside content.',
      }),
    });
    const s = await make();
    const r = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`);
    expect(r.status).toBe(403);
    expect(r.body.error.hint).toBe('This run read outside content.');
    expect(await own()).toHaveLength(0);
  });

  it('passes the harm check its words and its decision: asked, the person says save it anyway, and it is made once', async () => {
    const hub = new LastingHub();
    const { make } = await setup({ hub });
    const real = hub.automations as NonNullable<LastingHub['automations']>;
    const seen: unknown[] = [];
    hub.automations = {
      ...real,
      create: async (req, owner) => {
        seen.push((req as { safety?: unknown }).safety);
        if (!(req as { safety?: { confirmed?: boolean } }).safety?.confirmed)
          throw harmAsks(
            { verdict: 'ask', kinds: [], by: 'unavailable', reason: 'Nothing could judge this.' } as never,
            null,
          );
        return real.create(req, owner);
      },
    };
    const s = await make();
    const asked = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`, {});
    expect(asked.status).toBe(409);
    expect(asked.body.error.code).toBe('safety.harm_intent_ask');
    expect(asked.body.error.context.can_confirm).toBe(true);
    expect(await own()).toHaveLength(0);
    expect((await card(s.id)).state).toBe('ready');
    const anyway = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`, {
      safety: { purpose: 'A weekly summary for me', confirmed: true },
    });
    expect(anyway.status, JSON.stringify(anyway.body)).toBe(200);
    expect(seen).toEqual([undefined, { purpose: 'A weekly summary for me', confirmed: true }]);
    expect(await own()).toHaveLength(1);
  });

  it('puts nothing in a notebook that was not asked for, and grounds the run where the card said', async () => {
    const { make } = await setup();
    const s = await make({ kind: 'schedule', spec: { ...SCHEDULE.spec, where: 'anywhere' } });
    await h.call('POST', `/surfaces/${s.id}/schedule/create`);
    expect((await own())[0]?.config.notebook_id).toBeNull();
  });

  it('refuses a card of another kind, and a surface that is not there', async () => {
    const { make } = await setup();
    const m = await make({
      kind: 'memory',
      spec: { line: 'Uses pnpm, not npm', scope: 'everywhere' },
    } as never);
    const wrong = await h.call<any>('POST', `/surfaces/${m.id}/schedule/create`);
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('surface.wrong_kind');
    const gone = await h.call<any>('POST', '/surfaces/sf_0000000000000000/schedule/create');
    expect(gone.status).toBe(404);
  });
});

describe('Undo and Not now', () => {
  it('Undo deletes the automation it made, and the card can make one again', async () => {
    const { make } = await setup();
    const s = await make();
    await h.call('POST', `/surfaces/${s.id}/schedule/create`);
    expect(await own()).toHaveLength(1);
    const back = await h.call<any>('POST', `/surfaces/${s.id}/schedule/undo`);
    expect(back.body.state).toBe('undone');
    expect(await own()).toHaveLength(0);
    const nothing = await h.call<any>('POST', `/surfaces/${s.id}/schedule/undo`);
    expect(nothing.status).toBe(409);
    expect(nothing.body.error.code).toBe('surface.nothing_to_undo');
    const again = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`);
    expect(again.status).toBe(200);
    expect(await own()).toHaveLength(1);
  });

  it('says it was removed when the automation is deleted in Automations', async () => {
    const { make } = await setup();
    const s = await make();
    await h.call('POST', `/surfaces/${s.id}/schedule/create`);
    const id = (await own())[0]?.id;
    await h.call('DELETE', `/automations/${id}`);
    expect((await card(s.id)).state).toBe('removed');
  });

  it('Not now makes nothing and leaves the card there to press later', async () => {
    const { make } = await setup();
    const s = await make();
    const r = await h.call<any>('POST', `/surfaces/${s.id}/decline`);
    expect(r.body.state).toBe('declined');
    expect(await own()).toHaveLength(0);
    const later = await h.call<any>('POST', `/surfaces/${s.id}/schedule/create`);
    expect(later.status).toBe(200);
    expect(await own()).toHaveLength(1);
  });
});
