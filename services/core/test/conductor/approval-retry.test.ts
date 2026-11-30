/**
 * AV1: an approval is for one run of one call. A call the model repeats in the same turn is answered from
 * what was saved and nothing runs twice; the same call in a later turn asks again and says it already ran; a
 * try that started and did not finish, or failed, says so and runs under the first try's idempotency key; a
 * yes that was never used runs out; a read is never answered from a saved result.
 */
import type { Approval, Message, ThreadPath } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { hashArgs } from '../../src/permissions/argsHash';
import { ALREADY_DONE, APPROVAL_USE_MS } from '../../src/permissions/notes';
import type { ToolSpec } from '../../src/tools/registry';
import { type Harness, harness } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

interface Ran {
  args: unknown;
  key: string;
}

/** A tool that records every time it really runs. */
function notesPost(over: Partial<ToolSpec> & { failFirst?: boolean } = {}) {
  const ran: Ran[] = [];
  const { failFirst, ...rest } = over;
  const spec: ToolSpec = {
    name: 'notes_post',
    description: 'Post a note',
    inputSchema: { type: 'object', additionalProperties: true },
    action: 'notes.post',
    tier: 'gated',
    destructive: false,
    source: { kind: 'builtin' },
    resource: () => 'notes:inbox',
    async execute(args, ctx) {
      ran.push({ args, key: ctx.idempotencyKey });
      if (failFirst && ran.length === 1) throw new Error('the notes service dropped the connection');
      return { saved: true, n: ran.length };
    },
    ...rest,
  };
  return { spec, ran };
}

const approve = async (id: string) =>
  expect((await h.call('POST', `/approvals/${id}`, { decision: 'approve', scope: 'once' })).status).toBe(200);

async function lastAssistant(threadId: string): Promise<Message> {
  const path = (await h.call<ThreadPath>('GET', `/threads/${threadId}/path`)).body;
  return path.messages.at(-1) as Message;
}

/** One turn that calls the tool and is approved: the first try. */
async function firstTry(text: string) {
  const t = await h.newThread();
  const sent = await h.send(t, text);
  expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
  const [asked] = await h.perms.pendingApprovals();
  expect(asked?.note_kind ?? null).toBeNull();
  await approve(asked?.id as string);
  expect((await h.settle(sent.run_id)).status).toBe('succeeded');
  return { t, sent, first: h.perms.approvals.get(asked?.id as string) };
}

/** Another turn in the same thread, which should be asked about. */
async function nextTurn(t: string, parent: string, text: string) {
  const sent = await h.send(t, text, { parent_id: parent });
  expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
  const pending = await h.perms.pendingApprovals();
  expect(pending).toHaveLength(1);
  return { sent, pending: pending[0] };
}

const CALL = '/tool notes_post {"title":"Plan","body":"Ship it"}';

describe('the same call, asked again in the same turn', () => {
  it('is answered from the saved result and nothing runs again', async () => {
    const { spec, ran } = notesPost();
    h = await harness({ extraTools: [spec] });
    const t = await h.newThread();
    // The model calls the tool, and after every result calls it again with the same arguments.
    const sent = await h.send(t, '/loop notes_post {"title":"Plan","body":"Ship it"}');
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    const [asked] = await h.perms.pendingApprovals();
    await approve(asked?.id as string);
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');

    expect(ran).toHaveLength(1);
    expect(await h.perms.pendingApprovals()).toHaveLength(0);
    const results = (await lastAssistant(t)).parts.flatMap((p) => (p.type === 'tool_result' ? [p] : []));
    expect(results.length).toBeGreaterThan(1);
    expect(results[0]?.result).toEqual({ saved: true, n: 1 });
    for (const later of results.slice(1)) {
      expect(later.ok).toBe(true);
      expect(String(later.result)).toContain(ALREADY_DONE);
      expect(String(later.result)).toContain('"saved":true');
    }
    // The step says so, and the decision log shows the first approval was what answered.
    const evs = await h.eventsOf(sent.run_id);
    expect(
      evs.some((e) => e.type === 'tool.result' && e.preview === 'Already done. Nothing ran again.'),
    ).toBe(true);
    const logged = (await h.perms.listDecisions()).filter((d) => d.approval_id === asked?.id);
    expect(logged.length).toBeGreaterThan(1);
  });

  it('asks again when something else changed in between: rerunning after an edit is not a retry', async () => {
    const { spec, ran } = notesPost();
    h = await harness({ extraTools: [spec] });
    const t = await h.newThread();
    const sent = await h.send(
      t,
      [
        '/seq notes_post {"title":"Plan"}',
        'fs_write {"path":"edit.md","content":"x"}',
        'notes_post {"title":"Plan"}',
      ].join('\n'),
    );
    // The post, then a write, each asked about and approved.
    for (let step = 0; step < 2; step++) {
      expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
      await approve((await h.perms.pendingApprovals())[0]?.id as string);
    }
    // The same post again, but a write came between: it is a new question, not the model repeating itself.
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    expect(ran).toHaveLength(1);
    const [again] = await h.perms.pendingApprovals();
    expect(again?.tool).toBe('notes_post');
    expect(again?.note_kind).toBe('repeat');
    await approve(again?.id as string);
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    expect(ran).toHaveLength(2);
  });

  it('is not answered from a saved result for a read: a read should be fresh', async () => {
    const { spec, ran } = notesPost({ name: 'notes_look', action: 'notes.look', readOnly: true });
    h = await harness({ extraTools: [spec] });
    const t = await h.newThread();
    const sent = await h.send(t, '/loop notes_look {"q":"plan"}');
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    await approve((await h.perms.pendingApprovals())[0]?.id as string);
    // The second, identical call asks again instead of being answered from the first.
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    expect(ran).toHaveLength(1);
    expect(await h.perms.pendingApprovals()).toHaveLength(1);
  });
});

describe('the same call, asked again in a later turn', () => {
  it('asks, and says it already ran once', async () => {
    const { spec, ran } = notesPost();
    h = await harness({ extraTools: [spec] });
    const { t, sent, first } = await firstTry(CALL);
    const second = await nextTurn(t, sent.assistant_message_id, CALL);

    expect(second.pending?.note_kind).toBe('repeat');
    expect(second.pending?.retry_of).toBeNull();
    const listed = (await h.call<{ items: Approval[] }>('GET', '/approvals')).body.items;
    expect(listed.find((a) => a.id === second.pending?.id)?.note).toMatchObject({
      kind: 'repeat',
      text: expect.stringContaining('already ran once'),
    });
    expect(ran).toHaveLength(1);
    // Approving runs it a second time, as a call of its own.
    await approve(second.pending?.id as string);
    expect((await h.settle(second.sent.run_id)).status).toBe('succeeded');
    expect(ran).toHaveLength(2);
    expect(ran[1]?.key).not.toBe(ran[0]?.key);
    expect(first?.ran_status).toBe('done');
  });

  it('asks plainly when the content is different', async () => {
    const { spec, ran } = notesPost();
    h = await harness({ extraTools: [spec] });
    const { t, sent } = await firstTry(CALL);
    const second = await nextTurn(
      t,
      sent.assistant_message_id,
      '/tool notes_post {"title":"Plan","body":"Ship it!"}',
    );
    expect(second.pending?.note_kind).toBeNull();
    const listed = (await h.call<{ items: Approval[] }>('GET', '/approvals')).body.items;
    expect(listed[0]).not.toHaveProperty('note');
    expect(ran).toHaveLength(1);
  });

  it('asks plainly in another thread: what ran there is not this conversation’s', async () => {
    const { spec } = notesPost();
    h = await harness({ extraTools: [spec] });
    await firstTry(CALL);
    const other = await h.newThread();
    const sent = await h.send(other, CALL);
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    expect((await h.perms.pendingApprovals())[0]?.note_kind).toBeNull();
  });

  it('does not count a try that is older than the window', async () => {
    const { spec } = notesPost();
    h = await harness({ extraTools: [spec] });
    const { t, sent, first } = await firstTry(CALL);
    // The first try began two hours ago.
    if (first) first.ran_at = new Date(Date.now() - 2 * APPROVAL_USE_MS).toISOString();
    const second = await nextTurn(t, sent.assistant_message_id, CALL);
    expect(second.pending?.note_kind).toBeNull();
  });
});

describe('an earlier try that did not finish cleanly', () => {
  it('that started and left no result asks, says part of it may have run, and reuses the first try’s key', async () => {
    const { spec, ran } = notesPost();
    h = await harness({ extraTools: [spec] });
    const { t, sent, first } = await firstTry(CALL);
    // As a crash leaves it: started, nothing after.
    if (first) {
      first.ran_status = 'started';
      first.result = null;
    }
    const second = await nextTurn(t, sent.assistant_message_id, CALL);
    expect(second.pending?.note_kind).toBe('partial');
    expect(second.pending?.retry_of).toBe(first?.id);
    await approve(second.pending?.id as string);
    expect((await h.settle(second.sent.run_id)).status).toBe('succeeded');
    expect(ran).toHaveLength(2);
    expect(ran[1]?.key).toBe(ran[0]?.key);
    expect(ran[1]?.key).toBe(`apr:${first?.id}`);
  });

  it('that failed asks, says it stopped with an error, and reuses the first try’s key', async () => {
    const { spec, ran } = notesPost({ failFirst: true });
    h = await harness({ extraTools: [spec] });
    const { t, sent, first } = await firstTry(CALL);
    expect(first?.ran_status).toBe('failed');
    expect(first?.result).toMatchObject({ v: { error: expect.stringContaining('dropped the connection') } });
    const second = await nextTurn(t, sent.assistant_message_id, CALL);
    expect(second.pending?.note_kind).toBe('failed');
    expect(second.pending?.retry_of).toBe(first?.id);
    await approve(second.pending?.id as string);
    expect((await h.settle(second.sent.run_id)).status).toBe('succeeded');
    expect(ran).toHaveLength(2);
    expect(ran[1]?.key).toBe(ran[0]?.key);
  });

  it('a failed try is not answered from a saved result in the same turn', async () => {
    const { spec, ran } = notesPost({ failFirst: true });
    h = await harness({ extraTools: [spec] });
    const t = await h.newThread();
    const sent = await h.send(t, '/loop notes_post {"title":"Plan"}');
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    await approve((await h.perms.pendingApprovals())[0]?.id as string);
    // The first try failed; the model's repeat is asked about, with the reason.
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    expect(ran).toHaveLength(1);
    expect((await h.perms.pendingApprovals())[0]?.note_kind).toBe('failed');
  });
});

describe('a yes that was never used', () => {
  it('runs out after an hour: the call asks again and says why, and nothing ran', async () => {
    const { spec, ran } = notesPost();
    h = await harness({ extraTools: [spec] });
    const t = await h.newThread();
    const sent = await h.send(t, CALL);
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    const [asked] = await h.perms.pendingApprovals();
    // Answered, but the run could not pick the answer up (Core was down, say).
    await h.perms.resolveApproval(asked?.id as string, {
      status: 'approved',
      decidedBy: 'u',
      scope: 'once',
      approvedArgsHash: asked?.args_hash as string,
    });
    const later = Date.now() + APPROVAL_USE_MS + 60_000;
    h.clock.now = later;
    h.perms.now = () => later;
    await h.worker.reconcileNow();
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    expect(ran).toHaveLength(0);
    const pending = await h.perms.pendingApprovals();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.id).not.toBe(asked?.id);
    expect(pending[0]?.note_kind).toBe('lapsed');
    // Answering the new question runs the call, once.
    await approve(pending[0]?.id as string);
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    expect(ran).toHaveLength(1);
  });

  it('is still good just inside the hour', async () => {
    const { spec, ran } = notesPost();
    h = await harness({ extraTools: [spec] });
    const t = await h.newThread();
    const sent = await h.send(t, CALL);
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    const [asked] = await h.perms.pendingApprovals();
    await h.perms.resolveApproval(asked?.id as string, {
      status: 'approved',
      decidedBy: 'u',
      scope: 'once',
      approvedArgsHash: asked?.args_hash as string,
    });
    const later = Date.now() + APPROVAL_USE_MS - 60_000;
    h.clock.now = later;
    h.perms.now = () => later;
    await h.worker.reconcileNow();
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    expect(ran).toHaveLength(1);
  });
});

describe('fields a tool says are new on every try', () => {
  it('are not part of what was approved, so a retry that differs only in them is the same call', async () => {
    const { spec, ran } = notesPost({ volatileArgs: ['requested_at'] });
    h = await harness({ extraTools: [spec] });
    const { t, sent, first } = await firstTry(
      '/tool notes_post {"title":"Plan","requested_at":"2026-10-22T10:00:00Z"}',
    );
    expect(first?.args_hash).toBe(hashArgs({ title: 'Plan' }));
    expect(first?.approved_args_hash).toBe(hashArgs({ title: 'Plan' }));
    const second = await nextTurn(
      t,
      sent.assistant_message_id,
      '/tool notes_post {"requested_at":"2026-10-22T10:00:09Z","title":"Plan"}',
    );
    // Found as the same content, so it is a repeat; the timestamp did not make it look new.
    expect(second.pending?.note_kind).toBe('repeat');
    expect(ran).toHaveLength(1);
  });
});
