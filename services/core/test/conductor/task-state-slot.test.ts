/**
 * ------------------------------------------------------------------
 *  Title    |  The task state in the end-of-request slot
 *  Ref      |  spec RL1 (3.7, 6b, 8) · conductor/epoch.ts contextBlock
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  cache-prefix-stable: the state changes between two
 *           |  turns and the cached start of the request (tools,
 *           |  system, every message already sent) does not move by a
 *           |  byte. The state rides in the context block in front of
 *           |  the newest question, never in the system prompt, and
 *           |  only a thread whose state says more than its title
 *           |  carries it.
 * ------------------------------------------------------------------
 */
import type { Message } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contextBlock } from '../../src/conductor/epoch';
import { toSdkMessages } from '../../src/gateway/convert';
import type { ModelRequest } from '../../src/gateway/types';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 15_000 });

let h: Harness;
afterEach(async () => h?.close());

const chatCalls = () => h.provider.calls.filter((c) => c.req.tools?.length).map((c) => c.req);
const HEADER = 'Task state of this thread, kept by NVX Ancile.';

async function reply(t: string, text: string, parent: string | null = null) {
  const sent = await h.send(t, text, { parent_id: parent });
  await h.settle(sent.run_id);
  return sent;
}

type Ev = { kind: string; payload: unknown };
async function write(runId: string, events: Ev[]) {
  const ctx = await h.task?.contextOf(runId);
  if (!ctx) throw new Error('no context');
  for (const e of events) await h.task?.log.append(ctx, e);
}

/** The cached start of a request: tools, system, and each message's role and words. */
const start = (req: ModelRequest, messages = toSdkMessages(req.messages, { tools: true }).length) => ({
  tools: JSON.stringify((req.tools ?? []).map((t) => [t.name, t.description, t.inputSchema])),
  system: req.system ?? '',
  messages: toSdkMessages(req.messages, { tools: true }).slice(0, messages),
});

const lastUser = (req: ModelRequest) =>
  [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';

describe('cache-prefix-stable', () => {
  it('moves the state without moving the start of the request', async () => {
    h = await harness({ taskState: {} });
    const t = await h.newThread();
    const a = await reply(t, 'first question');
    await write(a.run_id, [
      { kind: 'goal.set', payload: { text: 'Move the login to the new API', source: 'model' } },
      { kind: 'decision.made', payload: { what: 'Keep the cookie name', why: 'Other apps read it' } },
    ]);
    const b = await reply(t, 'second question', a.assistant_message_id);
    // The second turn carries the state, in front of the question, and the system prompt does not.
    const r2 = chatCalls().at(-1) as ModelRequest;
    expect(lastUser(r2)).toContain(HEADER);
    expect(lastUser(r2)).toContain('Keep the cookie name');
    expect(lastUser(r2).indexOf(HEADER)).toBeLessThan(lastUser(r2).indexOf('second question'));
    expect(r2.system ?? '').not.toContain('Keep the cookie name');
    expect(r2.system ?? '').not.toContain(HEADER);

    // The state changes: a new decision, a new goal from the person, a next step.
    await write(b.run_id, [
      { kind: 'decision.made', payload: { what: 'Drop the old proxy', why: 'Nothing calls it' } },
      { kind: 'goal.set', payload: { text: 'Move the login, then retire the proxy', source: 'person' } },
      { kind: 'next.set', payload: { text: 'Delete the proxy config' } },
    ]);
    await reply(t, 'third question', b.assistant_message_id);
    const r3 = chatCalls().at(-1) as ModelRequest;
    expect(lastUser(r3)).toContain('Drop the old proxy');
    expect(lastUser(r3)).toContain('Move the login, then retire the proxy');

    // Every byte of the cached start is the same: tools, system, and all of turn 2's messages as they were sent.
    const before = start(r2);
    const after = start(r3, before.messages.length);
    expect(after.tools).toBe(before.tools);
    expect(after.system).toBe(before.system);
    expect(after.messages).toEqual(before.messages);
    // And the epoch did not change because the state did.
    const epoch = async (id: string) =>
      ((await h.repo.getMessage(id)) as Message).provenance.epoch as { id: string };
    expect((await epoch(b.assistant_message_id)).id).toBe((await epoch(a.assistant_message_id)).id);
  });

  it('leaves a thread with only its title as it was, word for word', async () => {
    h = await harness({ taskState: {} });
    const plain = await harness();
    const t = await h.newThread();
    const a = await reply(t, 'first question');
    // Steps recorded, and the title as the goal: still a plain chat.
    await write(a.run_id, [{ kind: 'step.starting', payload: { step: 1, key: 'k', tool: null } }]);
    await reply(t, 'second question', a.assistant_message_id);
    expect(lastUser(chatCalls().at(-1) as ModelRequest)).not.toContain(HEADER);
    expect(lastUser(chatCalls().at(-1) as ModelRequest)).not.toContain('Task state');
    await plain.close();
  });

  it('puts the state in the context block after the compaction note and before the answer instructions', () => {
    const block = contextBlock({
      date: '2026-11-04',
      memoryUpdate: null,
      memoryRanked: '',
      instructionsUpdate: '',
      note: 'COMPACTION NOTE',
      taskState: 'TASK STATE',
      answerInstructions: 'ANSWER ONLY',
      bridged: [],
      sources: 'SOURCES',
    });
    const at = (s: string) => block.indexOf(s);
    expect(at('COMPACTION NOTE')).toBeGreaterThan(0);
    expect(at('TASK STATE')).toBeGreaterThan(at('COMPACTION NOTE'));
    expect(at('ANSWER ONLY')).toBeGreaterThan(at('TASK STATE'));
    expect(at('SOURCES')).toBeGreaterThan(at('ANSWER ONLY'));
    // Without a state the block is exactly what it was before.
    expect(
      contextBlock({
        date: '2026-11-04',
        memoryUpdate: null,
        memoryRanked: '',
        instructionsUpdate: '',
        note: '',
        answerInstructions: '',
        bridged: [],
        sources: '',
      }),
    ).toBe("Today's date: 2026-11-04 (UTC).");
  });

  it('keeps the state out of the request when the end-of-request layout is off for the family', async () => {
    h = await harness({ taskState: {}, endContext: () => false });
    const t = await h.newThread();
    const a = await reply(t, 'first question');
    await write(a.run_id, [
      { kind: 'decision.made', payload: { what: 'Keep the cookie name', why: 'Other apps read it' } },
    ]);
    await reply(t, 'second question', a.assistant_message_id);
    const r = chatCalls().at(-1) as ModelRequest;
    expect(JSON.stringify(r)).not.toContain('Keep the cookie name');
  });
});
