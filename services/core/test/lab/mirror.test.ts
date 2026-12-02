/**
 * The lab bridge: engine events become run events and parts, and every
 * engine permission request is answered by Core's gate, never "always".
 */
import { describe, expect, it, vi } from 'vitest';
import type { EventBus } from '../../src/events/bus';
import { MemoryGuardLedger } from '../../src/guard/ledger';
import { type Engine, EngineError, type EngineEvent, type EngineMessage } from '../../src/lab/engine-client';
import { LabMirror } from '../../src/lab/event-mirror';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { MemoryRunEventLog } from '../../src/runs/events';
import { testOwnerAction } from '../support/ownerAction';

const place = { realDir: '/srv/ws/labs/thr_1', virtualDir: '/workspace/labs/thr_1' };

function setup() {
  let push: (e: EngineEvent) => void = () => undefined;
  const replies: { id: string; reply: string; message?: string }[] = [];
  const aborted: string[] = [];
  // What the engine says about its sessions when Core asks (check()).
  const state = {
    statuses: {} as Record<string, { type: string }>,
    messages: [] as EngineMessage[],
    // Ids of requests the engine no longer knows (someone else answered first): Core's own answer is refused.
    answered: new Set<string>(),
  };
  const engine: Engine = {
    createSession: async () => ({ id: 'ses_1', directory: place.realDir }),
    prompt: async () => undefined,
    abort: async (sessionId) => {
      aborted.push(sessionId);
    },
    reply: async (id, _directory, reply, message) => {
      if (state.answered.has(id)) throw new EngineError(404, `POST /permission/${id}/reply answered 404`);
      replies.push({ id, reply, ...(message && { message }) });
    },
    pendingPermissions: async () => [],
    diff: async () => [],
    revert: async () => undefined,
    statuses: async () => state.statuses,
    messages: async () => state.messages,
    follow: async (on) => {
      push = on;
    },
  };
  const events = new MemoryRunEventLog();
  const perms = new MemoryPermissionStore();
  const gate = createGate({ policy: new BuiltinPolicy(), store: perms, workspaceRoot: '/workspace' });
  const ledger = new MemoryGuardLedger();
  const notes: Record<string, unknown>[] = [];
  const bus = {
    publish: async (e: Record<string, unknown>) => {
      notes.push(e);
    },
  } as unknown as EventBus;
  const mirror = new LabMirror({ engine, events, gate, permissions: perms, userId: 'usr_1', bus, ledger });
  mirror.start();
  const send = async (type: string, properties: Record<string, unknown>) => {
    push({ type, properties });
    await new Promise((r) => setTimeout(r, 5));
  };
  const attach = () =>
    mirror.attach({
      runId: 'run_1',
      traceId: 't'.repeat(32),
      threadId: 'thr_1',
      workspaceId: 'wsp_1',
      messageId: 'msg_a',
      sessionId: 'ses_1',
      place,
    });
  return { mirror, events, perms, replies, send, attach, state, aborted, ledger, notes };
}

// The gate loads the Cedar WASM module on its first decision, which can take far longer than a fixed
// pause when many test files start at once. Wait for the effect instead of guessing how long it takes.
const pending = (t: { perms: MemoryPermissionStore }) =>
  vi.waitFor(async () => {
    const list = await t.perms.pendingApprovals();
    if (list.length === 0) throw new Error('no approval yet');
    return list;
  });

const ask = (id: string, permission: string, metadata: Record<string, unknown>, patterns: string[] = []) => ({
  id,
  sessionID: 'ses_1',
  permission,
  patterns,
  metadata,
});

describe('lab permission bridge', () => {
  it('lets reads inside the lab through, once, and logs the decision', async () => {
    const t = setup();
    await t.attach();
    await t.send('permission.asked', ask('per_1', 'read', { filepath: '/srv/ws/labs/thr_1/src/a.ts' }));
    await vi.waitFor(() => expect(t.replies).toEqual([{ id: 'per_1', reply: 'once' }]));
    expect((await t.perms.listDecisions())[0]).toMatchObject({
      action: 'fs.read',
      resource: 'fs:/workspace/labs/thr_1/src/a.ts',
      outcome: 'auto',
    });
  });

  it('asks a person before a shell command, and relays the answer as once', async () => {
    const t = setup();
    await t.attach();
    await t.send('permission.asked', ask('per_2', 'bash', { command: 'npm test' }, ['npm test']));
    expect(t.replies).toEqual([]);
    const [approval] = await pending(t);
    expect(approval).toMatchObject({
      tier: 'critical',
      action: 'shell.exec',
      resource: 'shell:npm test',
      suggestions: [],
    });
    const evs = await t.events.since('run_1', 0);
    expect(evs.some((e) => e.type === 'approval.required')).toBe(true);
    if (!approval) throw new Error('no approval');
    expect(await t.mirror.resolved(approval, 'approved')).toBe(true);
    expect(t.replies).toEqual([{ id: 'per_2', reply: 'once' }]);
  });

  it('turns a decline into a reject with the reason, which the engine gives the model', async () => {
    const t = setup();
    await t.attach();
    await t.send('permission.asked', ask('per_3', 'edit', { filepath: '/srv/ws/labs/thr_1/a.md' }));
    const [approval] = await pending(t);
    if (!approval) throw new Error('no approval');
    await t.mirror.resolved(approval, 'denied', 'not that file');
    expect(t.replies).toEqual([{ id: 'per_3', reply: 'reject', message: 'not that file' }]);
  });

  it('answers from a remembered grant without asking', async () => {
    const t = setup();
    await t.perms.createGrant(
      {
        userId: 'usr_1',
        principal: 'agent:lab',
        actionPattern: 'fs.write',
        resourcePattern: 'fs:/workspace/labs/**',
        effect: 'allow',
        scope: 'always',
        scopeRef: null,
        expiresAt: null,
        fromApprovalId: null,
      },
      testOwnerAction(),
    );
    await t.attach();
    await t.send('permission.asked', ask('per_4', 'edit', { filepath: '/srv/ws/labs/thr_1/b.md' }));
    await vi.waitFor(() => expect(t.replies).toEqual([{ id: 'per_4', reply: 'once' }]));
  });

  it('never approves requests from sessions no run is following', async () => {
    const t = setup();
    await t.send('permission.asked', { ...ask('per_5', 'bash', { command: 'ls' }), sessionID: 'ses_other' });
    expect(t.replies).toEqual([]);
    expect(await t.perms.pendingApprovals()).toEqual([]);
  });
});

describe('an answer to a lab request that Core did not send', () => {
  // The engine's own server password is the only thing that lets a caller answer its requests, so an answer
  // Core did not send came from something that got hold of it (path 4 of the lab's isolation notes).
  const replied = (id: string, reply: string, session = 'ses_1') => ({
    sessionID: session,
    requestID: id,
    reply,
  });
  const foreign = (t: ReturnType<typeof setup>) => t.ledger.events.filter((e) => e.kind === 'foreign_answer');
  const quiet = async () => new Promise((r) => setTimeout(r, 40));

  it('is recorded, told to the person, withdrawn from them, and stops the run', async () => {
    const t = setup();
    await t.attach();
    t.mirror.markStarted('ses_1');
    const done = t.mirror.wait('ses_1');
    await t.send('permission.asked', ask('per_9', 'bash', { command: 'npm test' }, ['npm test']));
    await pending(t);
    // Something holding the engine's password answers the question itself.
    await t.send('permission.replied', replied('per_9', 'once'));
    await vi.waitFor(() => expect(foreign(t)).toHaveLength(1));
    expect(foreign(t)[0]).toMatchObject({
      resource: 'lab',
      kind: 'foreign_answer',
      label: 'once: bash',
      count: 1,
    });
    // The person is told in plain words, whatever their notification settings say.
    const note = t.notes.find((n) => n.type === 'notification');
    expect(note).toMatchObject({ level: 'error', title: 'The lab was answered without you' });
    expect(note).not.toHaveProperty('category');
    // The question that was waiting for them is withdrawn, and nothing records it as approved.
    expect(await t.perms.pendingApprovals()).toEqual([]);
    expect((await t.perms.listDecisions()).filter((d) => d.outcome === 'approved')).toEqual([]);
    // The run stops, and says why.
    expect(t.aborted).toContain('ses_1');
    const out = await done;
    expect(out.status).toBe('error');
    expect(out.error?.title).toBe('The lab was stopped');
  });

  it('is not raised for Core’s own answers', async () => {
    const t = setup();
    await t.attach();
    await t.send('permission.asked', ask('per_1', 'read', { filepath: '/srv/ws/labs/thr_1/src/a.ts' }));
    await vi.waitFor(() => expect(t.replies).toEqual([{ id: 'per_1', reply: 'once' }]));
    await t.send('permission.replied', replied('per_1', 'once'));
    await quiet();
    expect(foreign(t)).toEqual([]);
    expect(t.aborted).toEqual([]);
    expect(t.notes).toEqual([]);
  });

  it('is not raised for the engine’s own reject of the other requests in a session', async () => {
    const t = setup();
    await t.attach();
    await t.send('permission.asked', ask('per_3', 'edit', { filepath: '/srv/ws/labs/thr_1/a.md' }));
    await t.send('permission.asked', ask('per_4', 'bash', { command: 'ls' }, ['ls']));
    await vi.waitFor(async () => expect(await t.perms.pendingApprovals()).toHaveLength(2));
    const approval = (await t.perms.pendingApprovals()).find(
      (a) => a.tool.includes('edit') || a.action === 'fs.write',
    );
    if (!approval) throw new Error('no edit approval');
    await t.mirror.resolved(approval, 'denied', 'not that file');
    // The engine tells us about the one we answered, and rejects the one still waiting along with it.
    await t.send('permission.replied', replied('per_3', 'reject'));
    await t.send('permission.replied', replied('per_4', 'reject'));
    await quiet();
    expect(foreign(t)).toEqual([]);
    expect(t.aborted).toEqual([]);
  });

  it('is not raised for a refusal Core did not send, such as the engine’s own when a run is stopped', async () => {
    const t = setup();
    await t.attach();
    t.mirror.markStarted('ses_1');
    await t.send('permission.asked', ask('per_8', 'bash', { command: 'npm test' }, ['npm test']));
    await pending(t);
    // Stop reaches the engine, which refuses what was still waiting: nothing got past the gate.
    await t.send('permission.replied', replied('per_8', 'reject'));
    await quiet();
    expect(foreign(t)).toEqual([]);
    expect(t.aborted).toEqual([]);
    expect(t.notes.filter((n) => n.type === 'notification')).toEqual([]);
  });

  it('is raised when the engine reports a different answer from the one Core sent', async () => {
    const t = setup();
    await t.attach();
    await t.send('permission.asked', ask('per_5', 'read', { filepath: '/srv/ws/labs/thr_1/src/a.ts' }));
    await vi.waitFor(() => expect(t.replies).toEqual([{ id: 'per_5', reply: 'once' }]));
    await t.send('permission.replied', replied('per_5', 'always'));
    await vi.waitFor(() => expect(foreign(t)).toHaveLength(1));
    expect(foreign(t)[0]?.label).toBe('always: read');
    expect(t.aborted).toContain('ses_1');
  });

  it('is raised when Core’s own answer is refused because another one got there first', async () => {
    const t = setup();
    t.state.answered.add('per_6');
    await t.attach();
    // Core would allow this read, but the engine already has an answer for it.
    await t.send('permission.asked', ask('per_6', 'read', { filepath: '/srv/ws/labs/thr_1/src/a.ts' }));
    await t.send('permission.replied', replied('per_6', 'once'));
    await vi.waitFor(() => expect(foreign(t)).toHaveLength(1));
    expect(t.aborted).toContain('ses_1');
  });

  it('is raised for a session Core did not start, which is stopped too', async () => {
    const t = setup();
    await t.send('permission.replied', replied('per_7', 'once', 'ses_other'));
    await vi.waitFor(() => expect(foreign(t)).toHaveLength(1));
    expect(t.aborted).toContain('ses_other');
    expect(t.notes.some((n) => n.type === 'notification')).toBe(true);
  });

  it('tells the person once for a burst, though each answer is recorded', async () => {
    const t = setup();
    await t.attach();
    for (const id of ['per_a', 'per_b', 'per_c']) await t.send('permission.replied', replied(id, 'once'));
    await vi.waitFor(() => expect(foreign(t)).toHaveLength(3));
    expect(t.notes.filter((n) => n.type === 'notification')).toHaveLength(1);
  });
});

describe('which sessions the lab’s key may spend for', () => {
  it('knows the session a run is following, and not another', async () => {
    const t = setup();
    expect(t.mirror.knowsSession('ses_1')).toBe(false);
    await t.attach();
    expect(t.mirror.knowsSession('ses_1')).toBe(true);
    expect(t.mirror.knowsSession('ses_other')).toBe(false);
    expect(t.mirror.knowsSession(undefined)).toBe(false);
    expect(t.mirror.knowsSession(undefined, undefined)).toBe(false);
  });

  it('knows a subagent’s session, however deep, once the engine says whose child it is', async () => {
    const t = setup();
    await t.attach();
    await t.send('session.created', { sessionID: 'ses_c', info: { id: 'ses_c', parentID: 'ses_1' } });
    await t.send('session.created', { sessionID: 'ses_g', info: { id: 'ses_g', parentID: 'ses_c' } });
    await t.send('session.created', { sessionID: 'ses_x', info: { id: 'ses_x', parentID: 'ses_nobody' } });
    expect(t.mirror.knowsSession('ses_c')).toBe(true);
    expect(t.mirror.knowsSession('ses_g')).toBe(true);
    expect(t.mirror.knowsSession('ses_x')).toBe(false);
    // A call may also name only its parent.
    expect(t.mirror.knowsSession('ses_unseen', 'ses_c')).toBe(true);
  });

  it('keeps knowing a session for a while after its run stops following it, for the engine’s last small calls', async () => {
    const t = setup();
    await t.attach();
    await t.mirror.detach('ses_1');
    expect(t.mirror.knowsSession('ses_1')).toBe(true);
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000);
    try {
      expect(t.mirror.knowsSession('ses_1')).toBe(false);
    } finally {
      later.mockRestore();
    }
  });
});

describe('lab event mirror', () => {
  it('streams assistant text and tool steps, skips the prompt, and finishes on idle', async () => {
    const t = setup();
    await t.attach();
    t.mirror.markStarted('ses_1');
    const done = t.mirror.wait('ses_1');
    await t.send('message.updated', { sessionID: 'ses_1', info: { id: 'm_user', role: 'user' } });
    await t.send('message.part.updated', {
      part: { id: 'p0', messageID: 'm_user', sessionID: 'ses_1', type: 'text', text: 'fix the bug' },
    });
    await t.send('message.updated', {
      sessionID: 'ses_1',
      info: { id: 'm_ai', role: 'assistant', tokens: { input: 50, output: 20 }, cost: 0.01 },
    });
    await t.send('message.part.delta', {
      sessionID: 'ses_1',
      messageID: 'm_ai',
      partID: 'p1',
      field: 'text',
      delta: 'Looking ',
    });
    await t.send('message.part.delta', {
      sessionID: 'ses_1',
      messageID: 'm_ai',
      partID: 'p1',
      field: 'text',
      delta: 'now.',
    });
    await t.send('message.part.updated', {
      part: {
        id: 'p2',
        messageID: 'm_ai',
        sessionID: 'ses_1',
        type: 'tool',
        tool: 'read',
        callID: 'c1',
        state: { status: 'running', input: { filePath: 'a.ts' } },
      },
    });
    await t.send('message.part.updated', {
      part: {
        id: 'p2',
        messageID: 'm_ai',
        sessionID: 'ses_1',
        type: 'tool',
        tool: 'read',
        callID: 'c1',
        state: { status: 'completed', input: { filePath: 'a.ts' }, output: 'const a = 1' },
      },
    });
    await t.send('session.idle', { sessionID: 'ses_1' });
    const out = await done;
    expect(out.status).toBe('complete');
    expect(out.promptMessageId).toBe('m_user');
    expect(out.usage).toEqual({ input: 50, output: 20, costUsd: 0.01 });
    expect(out.parts).toEqual([
      { type: 'text', text: 'Looking now.' },
      { type: 'tool_call', call_id: 'c1', tool: 'read', args: { filePath: 'a.ts' } },
      { type: 'tool_result', call_id: 'c1', ok: true, result: 'const a = 1' },
    ]);
    const types = (await t.events.since('run_1', 0)).map((e) => e.type);
    expect(types).toEqual(['text.delta', 'text.delta', 'tool.call', 'tool.result']);
  });

  it('reports an engine error in plain words', async () => {
    const t = setup();
    await t.attach();
    t.mirror.markStarted('ses_1');
    const done = t.mirror.wait('ses_1');
    await t.send('session.error', {
      sessionID: 'ses_1',
      error: { name: 'ProviderAuthError', data: { message: '401' } },
    });
    await t.send('session.idle', { sessionID: 'ses_1' });
    expect((await done).error?.title).toBe('The lab could not reach a model');
  });

  // PV6: the engine reports a call Core refused for a private notebook as "the model failed". The run says what it was.
  it('says a refused private-notebook call in its own words, not "try again"', async () => {
    const t = setup();
    await t.attach();
    t.mirror.markStarted('ses_1');
    const done = t.mirror.wait('ses_1');
    await t.send('session.error', {
      sessionID: 'ses_1',
      error: {
        name: 'APIError',
        data: {
          message: 'This notebook is private, so the lab needs a model on this computer',
          statusCode: 403,
          isRetryable: false,
          responseBody: '{"error":{"code":"lab.needs_local_model","type":"lab.needs_local_model"}}',
        },
      },
    });
    await t.send('session.idle', { sessionID: 'ses_1' });
    const error = (await done).error;
    expect(error).toMatchObject({
      code: 'lab.needs_local_model',
      title: 'This notebook is private, so the lab needs a model on this computer',
    });
    expect(error?.hint).toContain('Add a model on this computer');
    expect(error?.hint).not.toContain('Try again');
  });

  it('keeps the usual words for any other model failure', async () => {
    const t = setup();
    await t.attach();
    t.mirror.markStarted('ses_1');
    const done = t.mirror.wait('ses_1');
    await t.send('session.error', {
      sessionID: 'ses_1',
      error: {
        name: 'APIError',
        data: { message: 'boom', responseBody: '{"error":{"code":"upstream_failed"}}' },
      },
    });
    await t.send('session.idle', { sessionID: 'ses_1' });
    expect((await done).error).toEqual({
      title: 'The model behind the lab failed',
      hint: 'Try again; Ancile falls back where it can.',
    });
  });
});

describe('which run a model call belongs to (PV6)', () => {
  it('names the run and thread of a session a run follows, and of a subagent however deep', async () => {
    const t = setup();
    await t.attach();
    expect(t.mirror.turnFor('ses_1')).toEqual({ runId: 'run_1', threadId: 'thr_1' });
    await t.send('session.created', { sessionID: 'ses_c', info: { id: 'ses_c', parentID: 'ses_1' } });
    await t.send('session.created', { sessionID: 'ses_g', info: { id: 'ses_g', parentID: 'ses_c' } });
    expect(t.mirror.turnFor('ses_c')).toEqual({ runId: 'run_1', threadId: 'thr_1' });
    expect(t.mirror.turnFor('ses_g')).toEqual({ runId: 'run_1', threadId: 'thr_1' });
    // A call may name only its parent.
    expect(t.mirror.turnFor('ses_unseen', 'ses_g')).toEqual({ runId: 'run_1', threadId: 'thr_1' });
  });

  it('names nothing for a session no run follows', async () => {
    const t = setup();
    await t.attach();
    await t.send('session.created', { sessionID: 'ses_x', info: { id: 'ses_x', parentID: 'ses_nobody' } });
    expect(t.mirror.turnFor('ses_x')).toBeNull();
    expect(t.mirror.turnFor('ses_other')).toBeNull();
    expect(t.mirror.turnFor(undefined, undefined)).toBeNull();
  });

  it('keeps naming the run for a while after it stops following the session, for the engine’s last calls', async () => {
    const t = setup();
    await t.attach();
    await t.send('session.created', { sessionID: 'ses_c', info: { id: 'ses_c', parentID: 'ses_1' } });
    await t.mirror.detach('ses_1');
    expect(t.mirror.turnFor('ses_1')).toEqual({ runId: 'run_1', threadId: 'thr_1' });
    expect(t.mirror.turnFor('ses_c')).toEqual({ runId: 'run_1', threadId: 'thr_1' });
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000);
    try {
      expect(t.mirror.turnFor('ses_1')).toBeNull();
      // A subagent the gateway still accepts, whose run can no longer be named: the case lab/private-calls.ts answers.
      expect(t.mirror.knowsSession('ses_c')).toBe(true);
      expect(t.mirror.turnFor('ses_c')).toBeNull();
    } finally {
      later.mockRestore();
    }
  });
});

describe('lab runs that cannot hang', () => {
  it('ends the wait at once on Stop, even when the engine never answers', async () => {
    const t = setup();
    await t.attach();
    t.mirror.markStarted('ses_1');
    const stop = new AbortController();
    const done = t.mirror.wait('ses_1', { signal: stop.signal });
    stop.abort();
    expect((await done).status).toBe('stopped');
  });

  it('ends the wait with lab.timed_out at the deadline', async () => {
    const t = setup();
    await t.attach();
    t.mirror.markStarted('ses_1');
    await expect(t.mirror.wait('ses_1', { deadlineMs: 20 })).rejects.toMatchObject({ code: 'lab.timed_out' });
  });

  it('catches up on a session that finished while Core was not listening', async () => {
    const t = setup();
    await t.attach();
    t.mirror.markStarted('ses_1');
    const done = t.mirror.wait('ses_1');
    t.state.messages = [
      { info: { id: 'm_user', role: 'user' }, parts: [] },
      {
        info: {
          id: 'm_ai',
          role: 'assistant',
          time: { created: 1, completed: 2 },
          tokens: { input: 5, output: 3 },
        },
        parts: [{ id: 'p1', messageID: 'm_ai', type: 'text', text: 'Done while you were away.' }],
      },
    ];
    expect(await t.mirror.check('ses_1')).toBe(true);
    const out = await done;
    expect(out).toMatchObject({ status: 'complete', promptMessageId: 'm_user' });
    expect(out.parts).toEqual([{ type: 'text', text: 'Done while you were away.' }]);
  });

  it('does not mistake a busy or unfinished session for a finished one', async () => {
    const t = setup();
    await t.attach();
    t.mirror.markStarted('ses_1');
    t.state.statuses = { ses_1: { type: 'busy' } };
    expect(await t.mirror.check('ses_1')).toBe(false);
    t.state.statuses = {};
    t.state.messages = [
      { info: { id: 'm_user', role: 'user' }, parts: [] },
      { info: { id: 'm_ai', role: 'assistant', time: { created: 1 } }, parts: [] },
    ];
    expect(await t.mirror.check('ses_1')).toBe(false);
  });

  it('withdraws the questions of a run when it stops following its session', async () => {
    const t = setup();
    await t.attach();
    await t.send('permission.asked', ask('per_9', 'bash', { command: 'make' }, ['make']));
    await vi.waitFor(async () => expect(await t.perms.pendingApprovals()).toHaveLength(1));
    await t.mirror.detach('ses_1');
    expect(await t.perms.pendingApprovals()).toHaveLength(0);
  });
});
