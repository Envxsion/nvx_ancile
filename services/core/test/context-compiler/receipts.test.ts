/**
 * ------------------------------------------------------------------
 *  Title    |  A real turn leaves a receipt of what went into it (M11)
 *  Ref      |  spec M11 · docs/api.md
 *           |  (Context receipts)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Through the real conductor, memory service and routes:
 *           |  a question asked in a notebook with notes and sources
 *           |  is packed by the compiler, and GET /messages/:id/
 *           |  context says what went in, what was left out and why.
 *  How      |  The in-memory harness (a real git memory repository,
 *           |  the fake model, a recorded retriever).
 * ------------------------------------------------------------------
 */

import type { ContextReceipt, ModelConfig, SearchResponse } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { Retriever } from '../../src/conductor/retrieval';
import { fakeModel } from '../gateway/fake-provider';
import { type Harness, harness } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

const hit = (n: number, chars = 1_800, score = 1 - n / 20) => ({
  kind: 'chunk' as const,
  chunk_id: `chk_${n}`,
  source_id: `src_${Math.ceil(n / 3)}`,
  source_title: `Source ${Math.ceil(n / 3)}`,
  text: `Passage ${n}. ${'The P-300 pump moves forty-two litres a minute. '.repeat(Math.ceil(chars / 50))}`.slice(
    0,
    chars,
  ),
  heading_path: ['Specs'],
  page: n,
  char_start: n * 100,
  char_end: n * 100 + chars,
  score,
  rerank_score: null,
  ranks: { vector: n, text: n },
});

const RESPONSE = (n: number): SearchResponse => ({
  hits: Array.from({ length: n }, (_, i) => hit(i + 1)),
  mode: 'hybrid',
  embedder: 'local/test',
  ms: 3,
});

const retrieverOf = (n: number): Retriever => ({ search: async () => RESPONSE(n) });

/** A project notes file with `n` ordinary notes and three the person wrote. */
function notes(n: number): string {
  const lines = Array.from(
    { length: n },
    (_, i) =>
      `- Finding ${i}: the P-300 pump's seal wore faster at site ${i} than the maintenance schedule allows for in dusty air. <!-- m:h:f${String(i).padStart(9, '0')} st:confirmed sl:observed -->`,
  );
  const mine = [
    '- Always quote pump flow in litres a minute. <!-- m:h:aaaaaaaaa1 st:confirmed sl:you -->',
    '- The commissioning date is the 14th. <!-- m:h:aaaaaaaaa2 st:confirmed sl:you -->',
  ];
  return `---\ntype: projects\nscope: notebook\nupdated: 2026-11-22\n---\n# Pumps\n\n${[...mine, ...lines].join('\n')}\n`;
}

async function ask(text: string, extra: Record<string, unknown> = {}) {
  const t = await h.newThread({ notebook_id: 'nbk_pumps' });
  const sent = await h.send(t, text, extra);
  await h.settle(sent.run_id);
  return { t, sent };
}

const receiptOf = async (messageId: string) =>
  (await h.call<ContextReceipt>('GET', `/messages/${messageId}/context`)).body;

describe('a turn in a notebook', () => {
  it('keeps a receipt: the mode, the room, and a line for every item with its reason', async () => {
    h = await harness({
      memory: true,
      retriever: retrieverOf(14),
      contextCompiler: true,
    });
    await h.memory?.save('PROJECTS/test-notebook.md', { content: notes(150), base_sha: null });

    const { sent } = await ask('How fast is the P-300 pump?');
    const r = await receiptOf(sent.assistant_message_id);

    expect(r.message_id).toBe(sent.assistant_message_id);
    expect(r.mode).toBe('balanced');
    expect(r.mode_reason).toBe('default');
    expect(r.window).toBe(32_000);
    expect(r.room).toBe(6_400);
    expect(r.sections.map((s) => s.section)).toEqual(['rules', 'facts', 'recent', 'evidence']);

    // The house rules and the person's own notes are in, whole.
    const rules = r.items.filter((i) => i.section === 'rules');
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.every((i) => i.included)).toBe(true);
    const mine = r.items.find((i) => i.id.endsWith('#h:aaaaaaaaa1'));
    expect(mine).toMatchObject({ section: 'facts', included: true, state: 'confirmed' });

    // Notes that did not fit say so; nothing is left out without a reason.
    const out = r.items.filter((i) => !i.included);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((i) => i.reason !== null)).toBe(true);
    expect(out.some((i) => i.reason === 'budget' && i.section === 'facts')).toBe(true);
    expect(r.counts.included + r.counts.left_out).toBe(r.items.length + r.not_listed);
    expect(r.counts.by_reason.budget).toBeGreaterThan(0);

    // No section is over its room (a section may use room another left unused, never more than the whole).
    const total = r.sections.reduce((n, s) => n + s.used, 0);
    expect(total).toBeLessThanOrEqual(r.room);
  });

  it('says what the model was sent, and only that: a line is in the request exactly when the receipt says so', async () => {
    h = await harness({ memory: true, retriever: retrieverOf(14), contextCompiler: true });
    await h.memory?.save('PROJECTS/test-notebook.md', { content: notes(150), base_sha: null });
    const { sent } = await ask('How fast is the P-300 pump?');
    const r = await receiptOf(sent.assistant_message_id);

    // Everything the fake model was handed, as one string: the system prompt and every message.
    const req = h.provider.calls.filter((c) => c.req.tools?.length).at(-1)?.req;
    const wire = `${req?.system ?? ''}\n${(req?.messages ?? []).map((m) => m.content).join('\n')}`;

    const notesOf = r.items.filter((i) => i.part === 'memory' && /#h:f\d{9}$/.test(i.id));
    expect(notesOf.length).toBe(150);
    for (const i of notesOf) {
      const n = Number(i.id.slice(-9));
      expect(wire.includes(`Finding ${n}:`), `${i.id} ${i.included ? 'included' : i.reason}`).toBe(
        i.included,
      );
    }
    const passages = r.items.filter((i) => i.section === 'evidence');
    expect(passages).toHaveLength(8);
    for (const i of passages) {
      const n = Number(i.id.slice(4));
      expect(wire.includes(`Passage ${n}. `), `${i.id} ${i.included ? 'included' : i.reason}`).toBe(
        i.included,
      );
    }
    // An included passage is numbered as the model read it.
    const first = passages.find((i) => i.marker === 1);
    expect(wire).toContain(`[1] ${first?.source} · page ${first?.page}`);
  });

  it('puts the passages in with the strongest first and the next strongest last', async () => {
    h = await harness({ memory: true, retriever: retrieverOf(14), contextCompiler: true });
    const { sent } = await ask('How fast is the P-300 pump?');
    const r = await receiptOf(sent.assistant_message_id);
    const given = r.items
      .filter((i) => i.section === 'evidence' && i.included)
      .sort((a, b) => (a.marker ?? 0) - (b.marker ?? 0));
    expect(given.length).toBeGreaterThanOrEqual(3);
    expect(given.map((i) => i.marker)).toEqual(given.map((_, i) => i + 1));
    const scores = given.map((i) => i.score ?? 0);
    expect(scores[0]).toBe(Math.max(...scores));
    const sorted = [...scores].sort((a, b) => b - a);
    expect(scores.at(-1)).toBe(sorted[1]);
    // The ones that did not fit are named, with their score and source.
    const left = r.items.filter((i) => i.section === 'evidence' && !i.included);
    expect(left.length).toBeGreaterThan(0);
    expect(left.every((i) => i.reason === 'budget' && i.source.startsWith('Source'))).toBe(true);
  });

  it('leaves out passages that are far weaker than the best, with the reason', async () => {
    const weak: Retriever = {
      search: async () => ({
        hits: [hit(1, 400, 0.9), hit(2, 400, 0.8), hit(3, 400, 0.01), hit(4, 400, 0.005)],
        mode: 'hybrid',
        embedder: 'local/test',
        ms: 3,
      }),
    };
    h = await harness({ retriever: weak, contextCompiler: true });
    const { sent } = await ask('How fast is the P-300 pump?');
    const r = await receiptOf(sent.assistant_message_id);
    const by = new Map(r.items.map((i) => [i.id, i]));
    expect(by.get('chk_1')).toMatchObject({ included: true, reason: null });
    expect(by.get('chk_2')).toMatchObject({ included: true });
    // Balanced leaves out a passage under a tenth of the best score, though there is room.
    expect(by.get('chk_3')).toMatchObject({ included: false, reason: 'low_score', score: 0.01 });
    expect(by.get('chk_4')).toMatchObject({ included: false, reason: 'low_score' });
    expect(r.counts.by_reason.low_score).toBe(2);
  });

  it('uses the deep mode for the deep chat job, with more room and more passages', async () => {
    h = await harness({
      retriever: retrieverOf(14),
      contextCompiler: true,
      taskClasses: { 'chat.default': ['offline/test'], 'chat.deep': ['offline/test'] },
    });
    const balanced = await receiptOf((await ask('How fast is it?')).sent.assistant_message_id);
    const deep = await receiptOf(
      (await ask('How fast is it? Think it through.', { task_class: 'chat.deep' })).sent.assistant_message_id,
    );
    expect(deep.mode).toBe('deep');
    expect(deep.mode_reason).toBe('deep_job');
    expect(deep.room).toBeGreaterThan(balanced.room);
    const given = (r: ContextReceipt) => r.items.filter((i) => i.section === 'evidence' && i.included).length;
    expect(given(deep)).toBeGreaterThan(given(balanced));
  });

  it('uses the minimal mode for a small window, and still gives the best passage', async () => {
    const tiny: ModelConfig = { ...fakeModel('tiny', 'script'), context_window: 8_000 };
    h = await harness({
      retriever: retrieverOf(6),
      contextCompiler: true,
      models: [tiny],
      taskClasses: { 'chat.default': ['fake/tiny'] },
    });
    const { sent } = await ask('How fast is the P-300 pump?');
    const r = await receiptOf(sent.assistant_message_id);
    expect(r.mode).toBe('minimal');
    expect(r.mode_reason).toBe('small_window');
    expect(r.window).toBe(8_000);
    const given = r.items.filter((i) => i.section === 'evidence' && i.included);
    expect(given.length).toBeGreaterThanOrEqual(1);
    expect(given.length).toBeLessThanOrEqual(3);
  });

  it('is the same pinned memory whatever the job, so the cached start does not move', async () => {
    h = await harness({
      memory: true,
      retriever: retrieverOf(4),
      contextCompiler: true,
      taskClasses: { 'chat.default': ['offline/test'], 'chat.deep': ['offline/test'] },
    });
    await h.memory?.save('PROJECTS/test-notebook.md', { content: notes(150), base_sha: null });
    const a = await receiptOf((await ask('First question')).sent.assistant_message_id);
    const b = await receiptOf(
      (await ask('Second question', { task_class: 'chat.deep' })).sent.assistant_message_id,
    );
    const pinned = (r: ContextReceipt) =>
      r.items
        .filter((i) => i.part === 'memory' && i.included)
        .map((i) => i.id)
        .sort();
    expect(pinned(b)).toEqual(pinned(a));
  });

  it('uses the handoff mode when a handover is waiting, and gives recent work the biggest share', async () => {
    h = await harness({
      memory: true,
      retriever: retrieverOf(6),
      contextCompiler: { handoff: async () => true },
    });
    const { sent } = await ask('Where were we?');
    const r = await receiptOf(sent.assistant_message_id);
    expect(r.mode).toBe('handoff');
    expect(r.mode_reason).toBe('handoff');
    const recent = r.sections.find((s) => s.section === 'recent');
    const evidence = r.sections.find((s) => s.section === 'evidence');
    expect(recent?.budget).toBe(Math.floor(r.room * 0.4));
    expect(evidence?.budget).toBe(Math.floor(r.room * 0.2));
    // The handoff row asks for six passages at most.
    expect(r.items.filter((i) => i.section === 'evidence' && i.included).length).toBeLessThanOrEqual(6);
  });

  it('never costs the answer its memory: a fault in the compiler packs the notes as before', async () => {
    h = await harness({
      memory: true,
      retriever: retrieverOf(3),
      contextCompiler: {
        skipped: () => {
          throw new Error('the index is not readable');
        },
      },
    });
    const { sent } = await ask('How fast is the P-300 pump?');
    const req = h.provider.calls.filter((c) => c.req.tools?.length).at(-1)?.req;
    // The house rules are still in the frozen start of the request, and the turn finished.
    expect(req?.system).toContain('Lead with the answer');
    expect((await h.repo.getMessage(sent.assistant_message_id))?.status).toBe('complete');
    // The passages were not touched by the fault: their receipt was kept.
    const r = await receiptOf(sent.assistant_message_id);
    expect(r.items.some((i) => i.section === 'evidence' && i.included)).toBe(true);
  });

  it('answers 404 for a message that has no receipt, and for one that is not an answer', async () => {
    h = await harness({ contextCompiler: true });
    const t = await h.newThread();
    const sent = await h.send(t, '/say hello');
    await h.settle(sent.run_id);
    const none = await h.call('GET', '/messages/msg_01NOSUCHMESSAGE0000000000/context');
    expect(none.status).toBe(404);
    const user = await h.call('GET', `/messages/${sent.user_message_id}/context`);
    expect(user.status).toBe(404);
  });
});

describe('a turn without the compiler', () => {
  it('is packed as before and has no receipt route', async () => {
    h = await harness({ retriever: retrieverOf(14) });
    const { sent } = await ask('How fast is the P-300 pump?');
    expect((await h.call('GET', `/messages/${sent.assistant_message_id}/context`)).status).toBe(404);
  });
});
