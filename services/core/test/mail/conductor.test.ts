/**
 * ------------------------------------------------------------------
 *  Title    |  Agent mail in a real turn
 *  Ref      |  AM1 · conductor/pipeline.ts (openFrame) · context-compiler/turn.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The messages that wait for a thread are read at its next
 *           |  turn, in the end-of-request block in front of the
 *           |  person's question, fenced as data from another agent,
 *           |  never in the system prompt; the turn after it does not
 *           |  carry them again; a turn with none is byte for byte
 *           |  what it was.
 *  How      |  The conductor harness with the context compiler's mail
 *           |  hook set to the real mailbox over the in-memory store.
 * ------------------------------------------------------------------
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contextBlock } from '../../src/conductor/epoch';
import type { ModelRequest } from '../../src/gateway/types';
import { MAIL_HEADER } from '../../src/mail/block';
import { MailService } from '../../src/mail/service';
import { MemoryMailStore } from '../../src/mail/store';
import { type Harness, harness } from '../support/harness';
import { NOTEBOOKS, THREADS, WS } from './support';

vi.setConfig({ testTimeout: 15_000 });

let h: Harness;
afterEach(async () => h?.close());

const chatCalls = () => h.provider.calls.filter((c) => c.req.tools?.length).map((c) => c.req);
const lastUser = (req: ModelRequest) =>
  [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';

async function reply(t: string, text: string, parent: string | null = null) {
  const sent = await h.send(t, text, { parent_id: parent });
  await h.settle(sent.run_id);
  return sent;
}

/** A mailbox whose only other thread is the one that writes; every thread asked about is there. */
function mailbox() {
  const store = new MemoryMailStore();
  const tainted: string[] = [];
  const mail = new MailService({
    store,
    workspaceId: WS,
    threads: {
      get: async (id) => ({
        id,
        title: id === THREADS.drift ? 'Drift report' : 'This thread',
        notebook_id: NOTEBOOKS.research,
        workspace_id: WS,
        settings: {},
      }),
      byTitle: async () => [],
    },
    notebookTitle: async () => 'Research',
    keepsLocal: async () => false,
    personAt: async () => null,
    taint: { note: async (ref) => void tainted.push(String(ref.runId)) },
    at: () => '9:41 pm',
  });
  return { store, mail, tainted };
}

describe('a thread with mail waiting', () => {
  it('reads it at its next turn, in front of the question, and never in the system prompt', async () => {
    const m = mailbox();
    h = await harness({ contextCompiler: { mail: async (q) => (await m.mail.take(q)).block } });
    const t = await h.newThread();
    await m.mail.send(
      { threadId: THREADS.drift, notebookId: NOTEBOOKS.research },
      { to: t, text: 'The figures in section 3 changed.' },
      { key: 'k1' },
    );
    await reply(t, 'what is new?');
    const req = chatCalls().at(-1) as ModelRequest;
    const user = lastUser(req);
    expect(user).toContain(MAIL_HEADER);
    expect(user).toContain('Message from the thread "Drift report" in "Research", sent 9:41 pm');
    expect(user).toContain('The figures in section 3 changed.');
    expect(user.indexOf('The figures in section 3 changed.')).toBeLessThan(user.indexOf('what is new?'));
    expect(req.system ?? '').not.toContain('section 3');
    expect(req.system ?? '').not.toContain(MAIL_HEADER);
    // The run was noted as having read outside content.
    expect(m.tainted).toHaveLength(1);
  });

  it('does not carry them again on the turn after, and does not move the start of the request', async () => {
    const m = mailbox();
    h = await harness({ contextCompiler: { mail: async (q) => (await m.mail.take(q)).block } });
    const t = await h.newThread();
    const a = await reply(t, 'first question');
    await m.mail.send(
      { threadId: THREADS.drift, notebookId: NOTEBOOKS.research },
      { to: t, text: 'Only for the second turn.' },
      { key: 'k1' },
    );
    const b = await reply(t, 'second question', a.assistant_message_id);
    await reply(t, 'third question', b.assistant_message_id);
    const [, r2, r3] = chatCalls();
    expect(lastUser(r2 as ModelRequest)).toContain('Only for the second turn.');
    expect(lastUser(r3 as ModelRequest)).not.toContain('Only for the second turn.');
    expect((r3 as ModelRequest).system).toBe((r2 as ModelRequest).system);
    // What the second question was sent as, with its mail, is what the third turn's history carries for it.
    expect(JSON.stringify((r3 as ModelRequest).messages)).toContain('Only for the second turn.');
  });

  it('answers a thread with no mail exactly as before', async () => {
    const plain = await harness({ contextCompiler: true });
    const m = mailbox();
    h = await harness({ contextCompiler: { mail: async (q) => (await m.mail.take(q)).block } });
    const tp = await plain.newThread();
    const sp = await plain.send(tp, 'hello', { parent_id: null });
    await plain.settle(sp.run_id);
    const t = await h.newThread();
    await reply(t, 'hello');
    const user = lastUser(chatCalls().at(-1) as ModelRequest);
    const userPlain = lastUser(
      plain.provider.calls.filter((c) => c.req.tools?.length).at(-1)?.req as ModelRequest,
    );
    expect(user).toBe(userPlain);
    await plain.close();
  });

  it('answers the turn without them when the mailbox cannot be read, and leaves them waiting', async () => {
    h = await harness({
      contextCompiler: {
        mail: async () => {
          throw new Error('the mailbox is down');
        },
      },
    });
    const t = await h.newThread();
    await reply(t, 'still answers');
    expect(lastUser(chatCalls().at(-1) as ModelRequest)).toContain('still answers');
    expect(lastUser(chatCalls().at(-1) as ModelRequest)).not.toContain('Messages from other threads');
  });
});

describe('the end-of-request block', () => {
  it('puts the mail after the task state and before the answer instructions', () => {
    const base = {
      date: '2026-11-27',
      memoryUpdate: null,
      memoryRanked: '',
      instructionsUpdate: '',
      note: '',
      bridged: [],
      sources: 'SOURCES',
    };
    const block = contextBlock({
      ...base,
      taskState: 'TASK STATE',
      mail: 'THE MAIL',
      answerInstructions: 'ANSWER ONLY',
    });
    const at = (s: string) => block.indexOf(s);
    expect(at('THE MAIL')).toBeGreaterThan(at('TASK STATE'));
    expect(at('ANSWER ONLY')).toBeGreaterThan(at('THE MAIL'));
    expect(at('SOURCES')).toBeGreaterThan(at('ANSWER ONLY'));
    // Without mail the block is what it was before.
    expect(contextBlock({ ...base, sources: '', answerInstructions: '' })).toBe(
      "Today's date: 2026-11-27 (UTC).",
    );
  });
});
