/**
 * ------------------------------------------------------------------
 *  Title    |  Beam results in the thread (B2): what Core writes
 *  Ref      |  DESIGN.md §9 (Beam) · services/core/src/beam/results.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A fused answer carries a record of the answers it was made
 *           |  from (model, time, cost, outcome), written by Core when the
 *           |  fusing turn starts, through the same seam Pro starts its
 *           |  turns by (pro/answers.ts), so the thread can fold them
 *           |  under it without asking Pro's own store.
 *  How      |  Real turns on the in-memory Core with fake models: one that
 *           |  answers, one that fails, one that calls a tool. Nothing
 *           |  here runs Pro's code; the test plays the part of its
 *           |  orchestrator with the calls it makes.
 * ------------------------------------------------------------------
 */
import type { Message, ThreadPath } from '@nvx/contracts';
import { proai } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { memberOutcome } from '../../src/beam/results';
import { fakeModel } from '../../src/gateway/fake';
import { proAnswers } from '../../src/pro/answers';
import { type Harness, harness, WORKSPACE_ID } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

const models = () => [
  fakeModel('good', 'say:Paris.'),
  fakeModel('bad', 'fail:500'),
  fakeModel('tooly', 'script'),
  fakeModel('fuser', 'say:Paris, said two of them.'),
];

const answers = () =>
  proAnswers({
    workspaceId: WORKSPACE_ID,
    repo: h.repo,
    runs: h.runs,
    worker: h.worker,
    registry: h.registry,
    gateway: h.flows.deps.gateway,
    flows: h.flows,
    flowStore: h.flowStore,
    notebooks: { list: async () => [] },
    pollMs: 10,
  });

const beamOf = (m: { provenance: Record<string, unknown> } | null) =>
  ((m as { provenance: Record<string, unknown> }).provenance.beam ?? {}) as proai.BeamProvenance;

/** What Pro's orchestrator does: candidates on one question, then the fusing turn. */
async function beam(question: string, picks: string[], beamId = 'bm_1', fuser = 'fake/fuser') {
  const a = answers();
  const t = await h.newThread();
  const first = await h.send(t, question);
  await h.settle(first.run_id);
  const asked = first.user_message_id;
  const candidates = [];
  for (const [i, model] of picks.entries()) {
    const started = await a.turns.start({
      threadId: t,
      user: { existingId: asked },
      model,
      detached: true,
      provenanceExtra: {
        beam: { beam_id: beamId, role: 'candidate', label: `${String.fromCharCode(65 + i)}: ${model}` },
      },
    });
    candidates.push(started);
  }
  for (const c of candidates) await a.turns.wait(c.run_id);
  const fused = await a.turns.start({
    threadId: t,
    user: { existingId: asked },
    model: fuser,
    detached: true,
    instructions: 'Fuse them.',
    provenanceExtra: { beam: { beam_id: beamId, role: 'fused', label: 'Fused' } },
  });
  await a.turns.wait(fused.run_id);
  const m = (await a.threads.message(fused.assistant_message_id)) as NonNullable<
    Awaited<ReturnType<typeof a.threads.message>>
  >;
  return { t, a, candidates, fused, asked, beam: m.provenance.beam as proai.BeamProvenance };
}

describe('the fused answer records its members', () => {
  it('names each member with its model, time, cost and outcome, in the order they were asked', async () => {
    h = await harness({ models: models() });
    const { beam: b, candidates } = await beam('What is the capital of France?', ['fake/good', 'fake/bad']);
    // The seam kept what the caller recorded, and added the members.
    expect(b).toMatchObject({ beam_id: 'bm_1', role: 'fused', label: 'Fused' });
    expect(proai.BeamProvenance.safeParse(b).success).toBe(true);
    expect(b.members).toHaveLength(2);
    expect(b.members?.[0]).toMatchObject({
      message_id: candidates[0]?.assistant_message_id,
      label: 'A: fake/good',
      kind: 'model',
      model_id: 'fake/good',
      outcome: 'done',
      tool_calls: 0,
    });
    expect(b.members?.[0]?.ms).toEqual(expect.any(Number));
    expect(b.members?.[0]?.cost_usd).toEqual(expect.any(Number));
    expect(b.members?.[0]?.why).toBeUndefined();
    expect(b.members?.[0]?.fell_back_from).toBeUndefined();
  });

  it('a member whose model failed and was answered by another says so', async () => {
    h = await harness({ models: models() });
    const { beam: b, candidates } = await beam('What is the capital of France?', ['fake/good', 'fake/bad']);
    // Core's fallback answered for it: the member is a finished answer, named for the model that wrote it.
    expect(b.members?.[1]).toMatchObject({
      message_id: candidates[1]?.assistant_message_id,
      outcome: 'done',
      fell_back_from: 'fake/bad',
    });
    expect(b.members?.[1]?.model_id).not.toBe('fake/bad');
    expect(b.members?.[1]?.model_id).toEqual(expect.any(String));
    expect(b.members?.[0]?.fell_back_from).toBeUndefined();
  });

  it("a member that could not answer at all says why, in Core's words", async () => {
    // Nothing else can answer for it: the registry holds only models that fail.
    h = await harness({
      models: [fakeModel('bad', 'fail:500'), fakeModel('worse', 'fail:timeout')],
      offline: false,
    });
    const { beam: b, candidates } = await beam(
      'What is the capital of France?',
      ['fake/bad', 'fake/worse'],
      'bm_1',
      'fake/bad',
    );
    const failed = b.members?.[0];
    expect(failed).toMatchObject({
      message_id: candidates[0]?.assistant_message_id,
      outcome: 'failed',
    });
    expect(failed?.why?.code).toEqual(expect.stringMatching(/^[a-z_]+\.[a-z_]+/));
    expect(failed?.why?.title.length).toBeGreaterThan(0);
    expect(failed?.why?.hint.length).toBeGreaterThan(0);
    // Core's own words, never the provider's raw text.
    expect(JSON.stringify(failed?.why)).not.toContain('upstream exploded');
    expect(failed?.capped).toBeUndefined();
    expect(b.members?.[1]?.outcome).toBe('failed');
  });

  it('a member that used a tool counts its calls', async () => {
    h = await harness({ models: models() });
    const { beam: b } = await beam('/tool fs_read {"path":"notes.md"}', ['fake/good', 'fake/tooly']);
    expect(b.members?.[0]?.tool_calls).toBe(0);
    expect(b.members?.[1]).toMatchObject({ outcome: 'done', tool_calls: 1 });
  });

  it('a member a spend cap stopped says so', async () => {
    h = await harness({ models: models() });
    const a = answers();
    const t = await h.newThread();
    const first = await h.send(t, 'Question');
    await h.settle(first.run_id);
    const c1 = await a.turns.start({
      threadId: t,
      user: { existingId: first.user_message_id },
      model: 'fake/good',
      detached: true,
      provenanceExtra: { beam: { beam_id: 'bm_2', role: 'candidate', label: 'A: good' } },
    });
    const c2 = await a.turns.start({
      threadId: t,
      user: { existingId: first.user_message_id },
      model: 'fake/good',
      detached: true,
      provenanceExtra: { beam: { beam_id: 'bm_2', role: 'candidate', label: 'B: capped' } },
    });
    await a.turns.wait(c1.run_id);
    await a.turns.wait(c2.run_id);
    // What a run stopped by the cap you set leaves on its answer (BG1: budget.cap_stop).
    await h.repo.updateMessage(c2.assistant_message_id, {
      status: 'error',
      provenance: {
        beam: { beam_id: 'bm_2', role: 'candidate', label: 'B: capped' },
        error: {
          code: 'budget.cap_stop',
          title: 'Good reached the spend cap you set',
          hint: 'Raise the cap in Settings › Models › Spend and limits to go on now.',
        },
      },
    });
    const fused = await a.turns.start({
      threadId: t,
      user: { existingId: first.user_message_id },
      model: 'fake/fuser',
      detached: true,
      provenanceExtra: { beam: { beam_id: 'bm_2', role: 'fused', label: 'Fused' } },
    });
    await a.turns.wait(fused.run_id);
    const m = await a.threads.message(fused.assistant_message_id);
    const members = beamOf(m).members;
    expect(members?.[1]).toMatchObject({ outcome: 'failed', capped: true });
    expect(members?.[1]?.why?.code).toBe('budget.cap_stop');
  });

  it('another beam on the same question is not mixed in', async () => {
    h = await harness({ models: models() });
    const one = await beam('What is the capital of France?', ['fake/good', 'fake/good'], 'bm_a');
    // A second beam on the same question, started from the first one's question.
    const a = one.a;
    const c = await a.turns.start({
      threadId: one.t,
      user: { existingId: one.asked },
      model: 'fake/good',
      detached: true,
      provenanceExtra: { beam: { beam_id: 'bm_b', role: 'candidate', label: 'A: other' } },
    });
    await a.turns.wait(c.run_id);
    const fused = await a.turns.start({
      threadId: one.t,
      user: { existingId: one.asked },
      model: 'fake/fuser',
      detached: true,
      provenanceExtra: { beam: { beam_id: 'bm_b', role: 'fused', label: 'Fused' } },
    });
    await a.turns.wait(fused.run_id);
    const m = await a.threads.message(fused.assistant_message_id);
    const members = beamOf(m).members ?? [];
    expect(members.map((x) => x.message_id)).toEqual([c.assistant_message_id]);
    expect(one.beam.members).toHaveLength(2);
  });

  it('the members reach the thread as the Cockpit reads it', async () => {
    h = await harness({ models: models() });
    const { t, fused } = await beam('What is the capital of France?', ['fake/good', 'fake/bad']);
    const path = (
      await h.call<ThreadPath>('GET', `/threads/${t}/path?head=${fused.assistant_message_id}&exact=1`)
    ).body;
    const m = path.messages.at(-1) as Message;
    expect(m.id).toBe(fused.assistant_message_id);
    expect((m.provenance.beam as proai.BeamProvenance).members).toHaveLength(2);
    // The siblings are the members, so the thread still offers them as versions.
    expect(m.siblings?.count).toBe(4);
    // A row opened in the Cockpit loads its member alone, by this call (BeamMembers.tsx).
    const one = (m.provenance.beam as proai.BeamProvenance).members?.[0];
    const alone = (
      await h.call<ThreadPath>('GET', `/threads/${t}/path?head=${one?.message_id}&exact=1&limit=1`)
    ).body;
    expect(alone.messages.map((x) => x.id)).toEqual([one?.message_id]);
    expect(alone.messages[0]?.parts.some((p) => p.type === 'text')).toBe(true);
  });

  it('a beam with nothing recorded before it (an older run) is left exactly as Pro wrote it', async () => {
    h = await harness({ models: models() });
    const a = answers();
    const t = await h.newThread();
    const first = await h.send(t, 'Q');
    await h.settle(first.run_id);
    const fused = await a.turns.start({
      threadId: t,
      user: { existingId: first.user_message_id },
      model: 'fake/fuser',
      detached: true,
      provenanceExtra: { beam: { beam_id: 'bm_none', role: 'fused', label: 'Fused' } },
    });
    await a.turns.wait(fused.run_id);
    const m = await a.threads.message(fused.assistant_message_id);
    // No candidates exist for it: nothing is claimed.
    expect(beamOf(m).members).toBeUndefined();
  });
});

describe('Branch from this answer, on a member', () => {
  it('starts a branch at the member, and the next message continues from that answer, not the fused one', async () => {
    h = await harness({ models: models() });
    const { t, candidates, fused, asked } = await beam('What is the capital of France?', [
      'fake/good',
      'fake/tooly',
    ]);
    const member = candidates[1]?.assistant_message_id as string;
    // What the Cockpit's button does: a branch at the member, then the thread opens there.
    const b = await h.call<{ id: string; head_message_id: string }>('POST', `/messages/${member}/branch`, {});
    expect(b.status).toBe(201);
    expect(b.body.head_message_id).toBe(member);
    const open = await h.call('PATCH', `/threads/${t}`, { active_head_id: b.body.head_message_id });
    expect(open.status).toBe(200);
    // Writing the next message on it: the answer's parent is the member, so the fused answer is not in its past.
    const next = await h.send(t, 'And Spain?', { parent_id: member });
    await h.settle(next.run_id);
    const path = (
      await h.call<ThreadPath>('GET', `/threads/${t}/path?head=${next.assistant_message_id}&exact=1`)
    ).body;
    const ids = path.messages.map((m) => m.id);
    expect(ids).toEqual([asked, member, next.user_message_id, next.assistant_message_id]);
    expect(ids).not.toContain(fused.assistant_message_id);
    // The fused answer and its members are untouched and still siblings under the question.
    const fusedAgain = (
      await h.call<ThreadPath>('GET', `/threads/${t}/path?head=${fused.assistant_message_id}&exact=1`)
    ).body.messages.at(-1) as Message;
    expect((fusedAgain.provenance.beam as proai.BeamProvenance).members).toHaveLength(2);
  });
});

describe('memberOutcome', () => {
  const base = { status: 'complete', provenance: {} } as const;
  it('reads a finished answer, a stopped one and a failed one', () => {
    expect(memberOutcome({ ...base })).toBe('done');
    expect(memberOutcome({ ...base, status: 'stopped' })).toBe('stopped');
    expect(memberOutcome({ ...base, status: 'error' })).toBe('failed');
  });
  it('leaves an answer still being written out, so it is never counted as done or as failed', () => {
    expect(memberOutcome({ ...base, status: 'streaming' })).toBeNull();
    expect(memberOutcome({ ...base, status: 'pending' })).toBeNull();
  });
});
