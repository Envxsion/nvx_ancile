/**
 * Agent mail (AM1): each test states the behaviour a person would expect. A case marked `it.fails` is a known
 * open case, described in the comment above it.
 */
import { describe, expect, it } from 'vitest';
import { mailTool } from '../../src/mail/tool';
import { NOTEBOOKS, THREADS, WS, world } from './support';

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'sent';
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
};

describe('the loop guard', () => {
  // Open: a ring never counts as a pair; covered today by automations asking (base.cedar).
  it.fails('stops three threads that pass a message round in a ring with nobody writing', async () => {
    const w = world();
    // A third thread in the same notebook, so nothing asks: Drift report -> Writing -> Twin -> Drift report.
    w.threads.rows.set(THREADS.twin, {
      id: THREADS.twin,
      title: 'Twin',
      notebook_id: NOTEBOOKS.research,
      workspace_id: WS,
      settings: {},
    });
    const ring = [THREADS.drift, THREADS.writing, THREADS.twin];
    const outcomes: string[] = [];
    let run = 0;
    // 30 laps in five minutes: 90 messages, each read by the next thread's (woken) turn, nobody typing.
    for (let lap = 0; lap < 30; lap++) {
      for (let i = 0; i < ring.length; i++) {
        const from = ring[i] as string;
        const to = ring[(i + 1) % ring.length] as string;
        outcomes.push(await code(w.send(from, to, `lap ${lap}: carry on`)));
        await w.mail.take({ threadId: to, runId: `run_${++run}`, userMessageId: `msg_${run}` });
        w.tick(3_000);
      }
    }
    // The guard's promise (agent-mail.md rule 5): agents that keep each other going without the person are stopped.
    expect(outcomes).toContain('mail.loop_guard');
  });

  // Open: slower than the window is never stopped.
  it.fails('stops two threads that answer each other every two minutes for an hour with nobody writing', async () => {
    const w = world();
    const outcomes: string[] = [];
    let run = 0;
    for (let i = 0; i < 30; i++) {
      const [from, to] = i % 2 === 0 ? [THREADS.drift, THREADS.writing] : [THREADS.writing, THREADS.drift];
      outcomes.push(await code(w.send(from, to, `turn ${i}`)));
      await w.mail.take({ threadId: to, runId: `run_${++run}`, userMessageId: `msg_${run}` });
      w.tick(2 * 60_000);
    }
    expect(outcomes).toContain('mail.loop_guard');
  });
});

describe('sending from an engine session (the MCP bridge)', () => {
  it('sends when called the way claudecode/mcp-server.ts calls a hosted tool that has no `scoped`', async () => {
    const w = world();
    const tool = mailTool({ mail: w.mail });
    // The tool is offered to engines, so the bridge lists it.
    expect(tool.offerToEngines).toBe(true);
    // claudecode/mcp-server.ts:465-466: `const scope = spec.scoped ? await spec.scoped(base) : { workspaceId }`.
    // The gate was given the thread (this.check(threadId, notebookId, ...)); the tool is not.
    const base = { workspaceId: WS, threadId: THREADS.engine, notebookId: NOTEBOOKS.research };
    const scope = tool.scoped ? await tool.scoped(base) : { workspaceId: WS };
    const out = await code(
      tool.execute(
        { to: THREADS.writing, text: 'The build is green.' },
        { idempotencyKey: 'claude-code:1', signal: new AbortController().signal, scope },
      ),
    );
    expect(out).toBe('sent');
  });
});

describe('a message whose turn failed', () => {
  // Open, a design call: delivery is recorded before a model reads the message.
  it.fails('is still given to the next question when the run that took it never reached a model', async () => {
    const w = world();
    await w.send(THREADS.drift, THREADS.writing, 'Section 3 changed: use the new figures.');
    // Turn 1 compiles its context (take), then fails before any model answers (provider down, stopped, Core restart
    // followed by a new question rather than a retry). Nothing tells the mailbox.
    const first = await w.mail.take({
      threadId: THREADS.writing,
      runId: 'run_failed',
      userMessageId: 'msg_1',
    });
    expect(first.block).toContain('Section 3 changed');
    // The person asks again with a new message: a new run, a new question.
    const next = await w.mail.take({ threadId: THREADS.writing, runId: 'run_2', userMessageId: 'msg_2' });
    expect(next.block).toContain('Section 3 changed');
  });
});
