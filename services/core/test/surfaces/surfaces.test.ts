// biome-ignore-all lint/suspicious/noExplicitAny: the A2UI messages are read as plain JSON
// biome-ignore-all lint/correctness/noUnsafeOptionalChaining: results are read as `(x?.result as T).field` after a length check
// biome-ignore-all lint/style/noNonNullAssertion: one test moves a stored row to another workspace
/**
 * ------------------------------------------------------------------
 *  Title    |  DI3a: surface_emit through a real turn, and the question that waits
 *  Ref      |  roadmap DI1, GU1 · services/core/src/surfaces
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A model asks through a real turn: the call meets the
 *           |  permission gate, Core checks the spec with no model
 *           |  call, keeps it, and the answer's block refers to it by
 *           |  id. A spec that fails is answered with the exact
 *           |  problems and the guide once, then with "stop and use
 *           |  words". A question with `wait` pauses the run (nothing
 *           |  to do with an approval), resumes with the person's
 *           |  answer as the tool result, uses the default when nobody
 *           |  answers, waits behind an open approval, and is capped.
 * ------------------------------------------------------------------
 */

import {
  ALL_ACTIONS,
  type AutonomyTier,
  type Message,
  type Part,
  type RunEvent,
  SURFACE_FENCE,
  type Surface,
  surfaceIdOf,
} from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../src/obs/errors';
import { TaintLedger } from '../../src/permissions/taint';
import { SurfaceService } from '../../src/surfaces/ask';
import { surfaceRoutes } from '../../src/surfaces/routes';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { surfaceTool } from '../../src/surfaces/tool';
import { gateIn } from '../redteam/harness';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 20_000 });

let h: Harness;
afterEach(async () => h?.close());

const CHOICES = {
  kind: 'choices',
  spec: {
    ask: 'Which motion for the drawer?',
    options: [
      { id: 'slide', label: 'Slide in', preview: { motion: 'arrive', ms: 240 } },
      { id: 'fade', label: 'Fade', preview: { motion: 'fade' } },
      { id: 'none', label: 'No motion' },
    ],
    default: 'slide',
  },
};
const WAITING = { ...CHOICES, spec: { ...CHOICES.spec, wait: true } };
const PLAIN = {
  kind: 'choices',
  spec: {
    ask: 'Which name for the notebook?',
    options: [
      { id: 'a', label: 'Plans' },
      { id: 'b', label: 'Notes' },
    ],
    default: 'a',
    wait: true,
  },
};

interface Setup {
  tier?: AutonomyTier;
  priv?: boolean;
  tainted?: boolean;
  waitMs?: Partial<Record<AutonomyTier, number>>;
}

async function setup(o: Setup = {}) {
  const store = new MemorySurfaceStore();
  const state = { tier: o.tier ?? 'balanced', priv: o.priv ?? false, tainted: o.tainted ?? false };
  const svc = new SurfaceService({
    store,
    workspaceId: 'ws_1',
    keepsLocal: async () => state.priv,
    tier: async () => state.tier,
    tainted: async () => state.tainted,
    openApproval: async (t) => (await h.perms.pendingApprovals()).some((a) => a.thread_id === t),
    resume: (id) => h.worker.resume(id),
    ...(o.waitMs && { waitMs: o.waitMs }),
  });
  h = await harness({ extraTools: [surfaceTool(svc)] });
  return { store, svc, state };
}

const resultsOf = async (messageId: string) =>
  ((await h.repo.getMessage(messageId)) as Message).parts.filter(
    (p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result',
  );

const until = async (fn: () => Promise<boolean> | boolean, ms = 8000) => {
  const t0 = Date.now();
  while (!(await fn())) {
    if (Date.now() - t0 > ms) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 20));
  }
};

const call = (c: unknown) => `/tool surface_emit ${JSON.stringify(c)}`;
/** The fake model's /seq: the first line carries the directive, the rest are `name json`, one call after each result. */
const seq = (...calls: [string, unknown][]) =>
  `/seq ${calls.map(([n, a]) => `${n} ${JSON.stringify(a)}`).join('\n')}`;

describe('surface_emit in a real turn', () => {
  it('runs through the gate, checks, keeps the surface and hands back the block an answer uses', async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const sent = await h.send(t, call(CHOICES));
    await h.settle(sent.run_id);
    const [r] = await resultsOf(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; surface_id: string; block: string };
    expect(out.ok).toBe(true);
    expect(out.block).toBe(`\`\`\`${SURFACE_FENCE}\n${out.surface_id}\n\`\`\``);
    expect(surfaceIdOf(`${out.surface_id}\n`)).toBe(out.surface_id);
    const kept = await store.get(out.surface_id, 'ws_1');
    expect(kept).toMatchObject({
      kind: 'choices',
      source: 'model',
      status: 'shown',
      wait: false,
      private: false,
    });
    expect(kept?.thread_id).toBe(t);
    expect((kept?.spec as { ask: string }).ask).toBe('Which motion for the drawer?');
  });

  it('returns a kind its guide when sent with no spec, and the index for "?"', async () => {
    await setup();
    const t = await h.newThread();
    const a = await h.send(t, call({ kind: 'form' }));
    await h.settle(a.run_id);
    const [g] = await resultsOf(a.assistant_message_id);
    expect((g?.result as { guide: string }).guide).toContain('form: one to 12 small facts');
    expect((g?.result as { guide: string }).guide).toContain('Example:');
    const b = await h.send(t, call({ kind: '?' }), { parent_id: a.assistant_message_id });
    await h.settle(b.run_id);
    const [i] = await resultsOf(b.assistant_message_id);
    expect((i?.result as { index: string }).index).toMatch(/^Draw it when a picture, map, diagram/);
  });

  it('answers a surface that fails with the exact problems and the guide, once, and keeps nothing', async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const bad = {
      kind: 'choices',
      spec: { ...CHOICES.spec, options: [{ id: 'only', label: 'Only' }], default: 'only' },
    };
    const sent = await h.send(t, call(bad));
    await h.settle(sent.run_id);
    const [r] = await resultsOf(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; problems: { code: string }[]; guide: string; what_to_do: string };
    expect(out.ok).toBe(false);
    expect(out.problems.map((p) => p.code)).toContain('options_count');
    expect(out.guide).toContain('choices:');
    expect(out.what_to_do).toContain('send the whole call again once');
    expect(store.rows.size).toBe(0);
  });

  it('on the second failure in one answer says stop, and refuses that kind for the rest of the run', async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const bad = {
      kind: 'choices',
      spec: { ...CHOICES.spec, options: [{ id: 'only', label: 'Only' }], default: 'only' },
    };
    const bad2 = {
      kind: 'choices',
      spec: {
        ...CHOICES.spec,
        ask: 'Which motion should it use?',
        options: [{ id: 'only', label: 'Only' }],
        default: 'only',
      },
    };
    const sent = await h.send(
      t,
      seq(['surface_emit', bad], ['surface_emit', bad2], ['surface_emit', CHOICES]),
    );
    await h.settle(sent.run_id);
    const rs = await resultsOf(sent.assistant_message_id);
    expect(rs).toHaveLength(3);
    expect((rs[1]?.result as { what_to_do: string }).what_to_do).toContain('Do not call surface_emit again');
    expect((rs[1]?.result as { guide?: string }).guide).toBeUndefined();
    expect((rs[2]?.result as { ok: boolean; what_to_do: string }).ok).toBe(false);
    expect((rs[2]?.result as { what_to_do: string }).what_to_do).toContain('off for choices');
    expect(store.rows.size).toBe(0);
  });

  it('marks a surface made in a private notebook as private, and a run that read outside content as tainted', async () => {
    const { store, state } = await setup({ priv: true, tainted: true });
    const t = await h.newThread();
    const sent = await h.send(t, call(CHOICES));
    await h.settle(sent.run_id);
    const [row] = [...store.rows.values()];
    expect(row?.private).toBe(true);
    expect(row?.tainted).toBe(true);
    state.priv = false;
  });

  it('keeps an action card from a run that read outside content, marked tainted, and still refuses a destructive first', async () => {
    const { store, state } = await setup({ tainted: true });
    const card = {
      kind: 'action',
      spec: {
        title: 'Keep going',
        why: 'It is ready.',
        actions: [{ id: 'n', label: 'Start a new thread', action: 'new-thread' }],
      },
    };
    const t = await h.newThread();
    const a = await h.send(t, call(card));
    await h.settle(a.run_id);
    const [kept] = await resultsOf(a.assistant_message_id);
    expect((kept?.result as { ok: boolean }).ok).toBe(true);
    expect([...store.rows.values()][0]).toMatchObject({ kind: 'action', tainted: true, status: 'shown' });
    const destructive = {
      kind: 'action',
      spec: {
        ...card.spec,
        actions: [
          { id: 'd', label: 'Delete the thread', action: 'delete-thread' },
          { id: 'n', label: 'Start a new thread', action: 'new-thread' },
        ],
      },
    };
    state.tainted = true;
    const b = await h.send(t, call(destructive), { parent_id: a.assistant_message_id });
    await h.settle(b.run_id);
    const [bad] = await resultsOf(b.assistant_message_id);
    expect((bad?.result as { problems: { code: string }[] }).problems.map((p) => p.code)).toContain(
      'action_destructive_first',
    );
    expect(store.rows.size).toBe(1);
  });

  it('keeps three cards in one answer and refuses the fourth', async () => {
    // 25 Nov: it was one, so a card with a slip could not be redrawn and a map and a chart could not sit together.
    const { store, svc } = await setup();
    const scope = { threadId: 'thr_1', notebookId: null };
    const plain = (ask: string) => ({
      ...PLAIN,
      spec: { ...PLAIN.spec, wait: false, ask },
    });
    for (const [i, ask] of ['Which one?', 'Which two?', 'Which three?'].entries()) {
      // What the tool asks before it stores: the run's earlier cards are counted.
      const c = await svc.check(plain(ask), scope, 'run_1');
      expect(c.ok, `card ${i + 1}`).toBe(true);
      if (c.ok) await svc.store(c.call, scope, { runId: 'run_1', callId: `c${i}` }, null);
    }
    const fourth = await svc.check(plain('Which four?'), scope, 'run_1');
    expect(fourth.ok).toBe(false);
    if (!fourth.ok) expect(fourth.problems.map((p) => p.code)).toEqual(['too_many_cards']);
    // Another answer starts again from none.
    expect((await svc.check(plain('Which one?'), scope, 'run_2')).ok).toBe(true);
    expect(store.rows.size).toBe(3);
  });
});

describe('a question that waits', () => {
  it('pauses the run with no approval, and resumes with the answer as the tool result', async () => {
    const { store, svc } = await setup();
    const t = await h.newThread();
    const sent = await h.send(t, call(WAITING));
    const paused = await h.settle(sent.run_id);
    expect(paused.status).toBe('waiting_approval');
    const [q] = await store.waiting(t);
    expect(q).toMatchObject({ kind: 'choices', status: 'waiting', wait: true });
    expect(q?.deadline).toBeTruthy();
    // It is a question, not an approval: no approval was asked, and nothing is pending at the gate.
    const events = await h.eventsOf(sent.run_id);
    expect(events.some((e: RunEvent) => e.type === 'approval.required')).toBe(false);
    expect(await h.perms.pendingApprovals()).toHaveLength(0);

    await svc.answer((q as Surface).id, { answer: { picked: 'fade' } });
    const done = await h.settle(sent.run_id);
    expect(done.status).toBe('succeeded');
    const [r] = await resultsOf(sent.assistant_message_id);
    expect(r?.result).toMatchObject({ ok: true, answered: true, answer: { picked: 'fade' } });
    // What came back is the id, never the label.
    expect(JSON.stringify(r?.result)).not.toContain('"Fade"');
    expect((await store.get((q as Surface).id, 'ws_1'))?.status).toBe('answered');
  });

  it('survives a restart of the worker: the run stays paused, and the answer still resumes it', async () => {
    const { store, svc } = await setup();
    const t = await h.newThread();
    const sent = await h.send(t, call(WAITING));
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    await h.restart();
    expect((await h.runs.get(sent.run_id))?.status).toBe('waiting_approval');
    const [q] = await store.waiting(t);
    await svc.answer((q as Surface).id, { answer: { picked: 'none' } });
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    const [r] = await resultsOf(sent.assistant_message_id);
    expect(r?.result).toMatchObject({ answered: true, answer: { picked: 'none' } });
  });

  it('uses the default when nobody answers in the time the tier allows, and says so', async () => {
    const { store } = await setup({ waitMs: { balanced: 80 } });
    const t = await h.newThread();
    const sent = await h.send(t, call(WAITING));
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    await until(async () => (await h.runs.get(sent.run_id))?.status === 'succeeded');
    const [r] = await resultsOf(sent.assistant_message_id);
    expect(r?.result).toMatchObject({ ok: true, timed_out: true, assumed: 'slide' });
    expect((r?.result as { what_to_do: string }).what_to_do).toContain('say what you assumed');
    expect([...store.rows.values()][0]?.status).toBe('timed_out');
  });

  it('carries on with the default when the person dismisses it', async () => {
    const { store, svc } = await setup();
    const t = await h.newThread();
    const sent = await h.send(t, call(WAITING));
    await h.settle(sent.run_id);
    const [q] = await store.waiting(t);
    await svc.answer((q as Surface).id, { dismissed: true });
    await h.settle(sent.run_id);
    const [r] = await resultsOf(sent.assistant_message_id);
    expect(r?.result).toMatchObject({ dismissed: true, assumed: 'slide' });
  });

  it('answers once: a second answer, or an answer after the clock, is refused', async () => {
    const { store, svc } = await setup();
    const t = await h.newThread();
    const sent = await h.send(t, call(WAITING));
    await h.settle(sent.run_id);
    const [q] = await store.waiting(t);
    await svc.answer((q as Surface).id, { answer: { picked: 'fade' } });
    await expect(svc.answer((q as Surface).id, { answer: { picked: 'none' } })).rejects.toMatchObject({
      code: 'surface.already_answered',
    });
    await svc.expire((q as Surface).id);
    expect((await store.get((q as Surface).id, 'ws_1'))?.status).toBe('answered');
  });

  it('refuses an answer that was not offered, and says what fits', async () => {
    const { store, svc } = await setup();
    const t = await h.newThread();
    const sent = await h.send(t, call(WAITING));
    await h.settle(sent.run_id);
    const [q] = await store.waiting(t);
    await expect(svc.answer((q as Surface).id, { answer: { picked: 'Slide in' } })).rejects.toMatchObject({
      code: 'surface.bad_answer',
    });
    expect((await store.get((q as Surface).id, 'ws_1'))?.status).toBe('waiting');
  });

  it('waits behind an approval: while one is open in the thread the question cannot be answered', async () => {
    const { store, svc } = await setup();
    const t = await h.newThread();
    const sent = await h.send(t, call(WAITING));
    await h.settle(sent.run_id);
    const [q] = await store.waiting(t);
    const approval = await h.perms.createApproval({
      runId: 'run_other',
      stepSeq: 1,
      threadId: t,
      callId: 'c_other',
      principal: 'agent:default',
      tool: 'fs_write',
      action: 'fs.write',
      resource: 'file:x',
      args: { path: 'x' },
      argsPreview: 'x',
      tier: 'gated',
      suggestions: [],
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      argsHash: 'h',
    } as never);
    expect((await svc.read((q as Surface).id))?.behind_gate).toBe(true);
    await expect(svc.answer((q as Surface).id, { answer: { picked: 'fade' } })).rejects.toMatchObject({
      code: 'surface.behind_gate',
    });
    await h.perms.resolveApproval(approval.id, { status: 'cancelled' });
    expect((await svc.read((q as Surface).id))?.behind_gate).toBe(false);
    await svc.answer((q as Surface).id, { answer: { picked: 'fade' } });
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
  });

  it('lets an approval come first: a gated call before the question asks the gate, and the question is made after', async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const sent = await h.send(
      t,
      seq(['fs_write', { path: 'docs/a.md', content: 'x' }], ['surface_emit', WAITING]),
    );
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    const ask = (await h.eventsOf(sent.run_id)).find(
      (e): e is Extract<RunEvent, { type: 'approval.required' }> => e.type === 'approval.required',
    );
    expect(ask).toBeTruthy();
    expect(store.rows.size).toBe(0);
    await h.call('POST', `/approvals/${ask?.approval_id}`, { decision: 'approve', scope: 'once' });
    await until(async () => (await store.waiting(t)).length === 1);
    expect((await h.runs.get(sent.run_id))?.status).toBe('waiting_approval');
  });

  it('allows one waiting question at a time in a thread, and three in a run', async () => {
    const { store, svc } = await setup();
    const t = await h.newThread();
    const first = await h.send(t, call(WAITING));
    await h.settle(first.run_id);
    expect(await store.waiting(t)).toHaveLength(1);
    // A second question in the same thread, while the first waits, is told to decide.
    const checked = await svc.admit(
      { kind: 'choices', spec: PLAIN.spec as never },
      { threadId: t, notebookId: null },
      'run_b',
    );
    expect(checked).toMatchObject({ ok: false });
    expect((checked as { why: string }).why).toContain('Decide, and say what you assumed');
  });

  it('refuses the fourth question in a run with "decide, and say what you assumed"', async () => {
    const { store, svc } = await setup();
    for (let i = 0; i < 3; i++)
      await store.create({
        workspaceId: 'ws_1',
        threadId: `thr_${i}`,
        notebookId: null,
        runId: 'run_x',
        callId: `c${i}`,
        kind: 'choices',
        spec: PLAIN.spec,
        source: 'model',
        private: false,
        tainted: false,
        wait: true,
        deadline: new Date(Date.now() + 1000),
      });
    for (const s of await store.waiting()) await store.settle(s.id, 'answered', { picked: 'a' });
    const fourth = await svc.admit(
      { kind: 'choices', spec: PLAIN.spec as never },
      { threadId: 'thr_9', notebookId: null },
      'run_x',
    );
    expect(fourth).toMatchObject({ ok: false });
    expect((fourth as { why: string }).why).toContain('say what you assumed');
  });

  it('on Auto waits only for taste (previews) or what cannot be undone, and otherwise goes on with the default', async () => {
    const { store } = await setup({ tier: 'auto' });
    const t = await h.newThread();
    const plain = await h.send(t, call(PLAIN));
    expect((await h.settle(plain.run_id)).status).toBe('succeeded');
    const [r] = await resultsOf(plain.assistant_message_id);
    expect(r?.result).toMatchObject({ ok: true, assumed: 'a' });
    expect((r?.result as { what_to_do: string }).what_to_do).toContain('Auto');
    expect([...store.rows.values()][0]).toMatchObject({ status: 'shown', wait: false });

    const taste = await h.send(t, call(WAITING), { parent_id: plain.assistant_message_id });
    expect((await h.settle(taste.run_id)).status).toBe('waiting_approval');
    expect(await store.waiting(t)).toHaveLength(1);
  });

  it('on Auto also waits for a critical decision, up to 6 minutes, and refuses critical with no assumption', async () => {
    const { store, svc } = await setup({ tier: 'auto' });
    const critical = {
      ...PLAIN,
      spec: { ...PLAIN.spec, critical: true, assumption: 'The name is not stated; I would pick Plans.' },
    };
    const t = await h.newThread();
    const bare = await h.send(t, call({ ...PLAIN, spec: { ...PLAIN.spec, critical: true } }));
    expect((await h.settle(bare.run_id)).status).toBe('succeeded');
    const [r] = await resultsOf(bare.assistant_message_id);
    expect(r?.result).toMatchObject({ ok: false });
    expect((r?.result as { problems: { code: string }[] }).problems.map((p) => p.code)).toContain(
      'assumption_missing',
    );
    expect(store.rows.size).toBe(0);

    const scope = { threadId: 'thr_c', notebookId: null };
    const a = await svc.admit({ kind: 'choices', spec: critical.spec as never }, scope, null);
    expect(a).toMatchObject({ ok: true, mode: 'wait', waitMs: 6 * 60_000 });
    const lasting = { ...PLAIN.spec, irreversible: true };
    expect(await svc.admit({ kind: 'choices', spec: lasting as never }, scope, null)).toMatchObject({
      mode: 'wait',
      waitMs: 6 * 60_000,
    });
    expect(await svc.admit({ kind: 'choices', spec: PLAIN.spec as never }, scope, null)).toMatchObject({
      mode: 'show',
    });

    const sent = await h.send(t, call(critical), { parent_id: bare.assistant_message_id });
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    const [row] = await store.waiting(t);
    expect(row?.deadline && Date.parse(row.deadline) - Date.now()).toBeGreaterThan(5 * 60_000);
    // one waiting question a thread still holds on Auto
    const second = await svc.admit(
      { kind: 'choices', spec: critical.spec as never },
      { threadId: t, notebookId: null },
      null,
    );
    expect(second).toMatchObject({ ok: false });
  });

  it('never waits longer than the approvals own limit', async () => {
    const { svc } = await setup();
    const a = await svc.admit(
      { kind: 'choices', spec: PLAIN.spec as never },
      { threadId: 'thr_1', notebookId: null },
      null,
    );
    expect(a).toMatchObject({ ok: true, mode: 'wait' });
    expect((a as { waitMs: number }).waitMs).toBe(30 * 60_000);
    const capped = new SurfaceService({ ...svc.deps, approvalTtlMs: 5_000 });
    expect(
      await capped.admit(
        { kind: 'choices', spec: PLAIN.spec as never },
        { threadId: 'thr_1', notebookId: null },
        null,
      ),
    ).toMatchObject({ waitMs: 5_000 });
  });
});

describe('the routes', () => {
  it('serves a stored surface as A2UI 1.0 messages, and a later client sees the answer', async () => {
    const { a, store, svc } = await app();
    const t = await h.newThread();
    const sent = await h.send(t, call(WAITING));
    await h.settle(sent.run_id);
    const [q] = await store.waiting(t);
    const first = (await (await a.request(`/surfaces/${q?.id}/a2ui`)).json()) as {
      messages: Record<string, any>[];
    };
    expect(first.messages).toHaveLength(1);
    expect(first.messages[0]).toMatchObject({
      version: '1.0',
      createSurface: {
        surfaceId: q?.id,
        catalogId: 'https://ancile.nvx.sh/catalogs/surfaces/v0/catalog.json',
      },
    });
    expect(first.messages[0]?.createSurface.metadata.extensions.sh_nvx_ancile_wait).toBe(true);
    await svc.answer(q?.id as string, { answer: { picked: 'fade' } });
    const later = (await (await a.request(`/surfaces/${q?.id}/a2ui`)).json()) as {
      messages: Record<string, any>[];
    };
    expect(later.messages[1]).toEqual({
      version: '1.0',
      updateDataModel: { surfaceId: q?.id, path: '/picked', value: 'fade' },
    });
    expect((await a.request('/surfaces/sf_0000000000000000/a2ui')).status).toBe(404);
  });

  async function app() {
    const { store, svc } = await setup();
    const a = new Hono();
    a.route('/', surfaceRoutes({ service: svc }));
    a.onError(errorHandler as never);
    return { a, store, svc };
  }

  it('keeps a card from a tainted run, and its press asks at the gate with that run taint, never before a press', async () => {
    const { store, svc } = await setup({ tainted: true });
    const a = new Hono();
    a.route('/', surfaceRoutes({ service: svc }));
    a.onError(errorHandler as never);
    const send = ALL_ACTIONS.find((x) => x.risk === 'send')?.id ?? '';
    const card = {
      kind: 'action',
      spec: {
        title: 'Keep going',
        why: 'It is ready.',
        actions: [
          { id: 'n', label: 'Start a new thread', action: 'new-thread' },
          { id: 's', label: 'Send it', action: send },
        ],
      },
    };
    const t = await h.newThread();
    const sent = await h.send(t, call(card));
    await h.settle(sent.run_id);
    const [row] = [...store.rows.values()];
    expect(row).toMatchObject({ kind: 'action', tainted: true, status: 'shown' });
    const press = (id: string) =>
      a.request(`/surfaces/${row?.id}/press`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action_id: id }),
      });
    // No gate bound: nothing is decided and nothing runs.
    expect((await press('s')).status).toBe(400);
    const taint = new TaintLedger();
    await taint.note({ runId: row?.run_id ?? null, threadId: t }, 'web', 'web.fetch');
    svc.bindGate(await gateIn('hands_off', { taint }));
    const res = await press('s');
    expect(res.status).toBe(200);
    const out = (await res.json()) as { outcome: string; action: string; reason: string };
    expect(out).toMatchObject({ outcome: 'ask', action: send });
    expect(out.reason).toMatch(/read a web page/);
    expect((await press('nope')).status).toBe(400);
  });

  it('serves the surface, answers a waiting question, and refuses an id that is not there or another workspace', async () => {
    const { a, store } = await app();
    const t = await h.newThread();
    const sent = await h.send(t, call(WAITING));
    await h.settle(sent.run_id);
    const [q] = await store.waiting(t);
    const got = await a.request(`/surfaces/${q?.id}`);
    expect(got.status).toBe(200);
    expect(((await got.json()) as Surface).status).toBe('waiting');
    expect((await a.request('/surfaces/sf_0000000000000000')).status).toBe(404);
    expect((await a.request('/surfaces/not-an-id')).status).toBe(404);
    const bad = await a.request(`/surfaces/${q?.id}/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ answer: { picked: 'nope' } }),
    });
    expect(bad.status).toBe(400);
    const ok = await a.request(`/surfaces/${q?.id}/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ answer: { picked: 'fade' } }),
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Surface).answer).toEqual({ picked: 'fade' });
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    const again = await a.request(`/surfaces/${q?.id}/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ answer: { picked: 'fade' } }),
    });
    expect(again.status).toBe(409);
    // Another workspace's surface is not found.
    store.rows.get(q?.id as string)!.workspaceId = 'ws_other';
    expect((await a.request(`/surfaces/${q?.id}`)).status).toBe(404);
  });
});
