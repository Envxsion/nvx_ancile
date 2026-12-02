/**
 * ------------------------------------------------------------------
 *  Title    |  Claude Code's SendMessage is a send, through the gate
 *  Ref      |  GH1e item 3 · docs/claude-code.md (Approvals) · DESIGN §5.15
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  SendMessage delivers a message to another agent: a team
 *           |  mate, a subagent, or one of the person's other Claude Code
 *           |  sessions on this machine or beyond it (cloud and Remote
 *           |  Control sessions, through Anthropic's servers). It was in the
 *           |  bookkeeping (auto) set, so it never asked and a thread that
 *           |  had read a web page could send text away without a question.
 *           |  It is now a gated send: it asks in Balanced like any send, and
 *           |  once the thread has read outside text it is critical and asks
 *           |  every time, under any grant.
 *  How      |  The real map (mapTool, gateFields) into the real gate (the
 *           |  shipped Cedar files, real floors) in every preset, then once
 *           |  through ClaudeCodeLive's own permission path.
 * ------------------------------------------------------------------
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  LiveBridge,
  LiveControlOp,
  LiveEvent,
  LiveOpenParams,
  LivePermissionReply,
} from '../../src/claudecode/bridge-protocol';
import { ClaudeCodeLive, type LiveServiceView } from '../../src/claudecode/live';
import { MAPPER_VERSION } from '../../src/claudecode/map';
import {
  CLAUDE_CODE_PRINCIPAL,
  gateFields,
  type MapContext,
  mapTool,
  toolClass,
} from '../../src/claudecode/permission-map';
import { MemoryClaudeCodeStore } from '../../src/claudecode/store';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate, type GateRequest } from '../../src/permissions/gate';
import { configureSelfTargets } from '../../src/permissions/selfguard';
import { type ApprovalRecord, MemoryPermissionStore } from '../../src/permissions/store';
import { TaintLedger } from '../../src/permissions/taint';
import type { RunContext } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { gateIn, PRESETS, type RedGate } from '../redteam/harness';
import { testOwnerAction } from '../support/ownerAction';

beforeAll(() => configureSelfTargets({ ports: [7700, 7701], origins: [] }));

const WS = 'wsp_01TESTWORKSPACE000000000000';
const CWD = join(tmpdir(), 'ancile-cc-sendmessage', 'app');
const ctx: MapContext = { cwd: CWD, notebookId: null, workspaceId: WS, platform: 'linux' };

const message = { to: 'api-worker', message: 'The schema migration finished.', summary: 'Migration done' };

/** What the real map says for a Claude Code tool call, as a gate request for a run on a thread. */
function call(
  tool: string,
  input: Record<string, unknown>,
  at: { run: string; thread: string },
): GateRequest {
  return {
    userId: 'u',
    principal: CLAUDE_CODE_PRINCIPAL,
    ...gateFields(mapTool(tool, input, ctx)),
    scope: { threadId: at.thread, notebookId: null, workspaceId: WS },
    runId: at.run,
    traceId: 't',
    tool,
    args: input,
    callId: `${tool}-${at.run}`,
  };
}

const page = { url: 'https://news.example.test/story', prompt: 'summarise' };

/** Standing grants for what the person has allowed Claude Code to do (a page read, and a send). */
const grant = async (g: RedGate, action: string, resource: string) =>
  g.store.createGrant(
    {
      userId: 'u',
      principal: CLAUDE_CODE_PRINCIPAL,
      actionPattern: action,
      resourcePattern: resource,
      effect: 'allow',
      scope: 'always',
      scopeRef: null,
      expiresAt: null,
      fromApprovalId: null,
    },
    testOwnerAction(),
  );

describe('SendMessage is mapped as a gated send, not bookkeeping', () => {
  it('is a gated claude_code.SendMessage on the recipient, with its message as the args', () => {
    expect(mapTool('SendMessage', message, ctx)).toEqual({
      action: 'claude_code.SendMessage',
      resource: 'claude_code:SendMessage/api-worker',
      tier: 'gated',
      destructive: false,
    });
    expect(toolClass('SendMessage')).not.toBe('auto');
  });

  it('names the recipient only when there is one, and never reads a message as a path or command', () => {
    expect(mapTool('SendMessage', {}, ctx)).toMatchObject({
      tier: 'gated',
      resource: 'claude_code:SendMessage',
    });
    expect(mapTool('SendMessage', { to: '*', message: 'x' }, ctx)).toMatchObject({
      resource: 'claude_code:SendMessage/*',
      tier: 'gated',
    });
    expect(mapTool('SendMessage', { to: { not: 'a string' } }, ctx).resource).toBe('claude_code:SendMessage');
  });
});

describe('through the real gate, in every preset', () => {
  it('asks in Careful and Balanced where it used to run, with no grant', async () => {
    for (const preset of ['careful', 'balanced'] as const) {
      const g = await gateIn(preset);
      const d = await g.check(call('SendMessage', message, { run: 'r1', thread: 't1' }));
      expect(d, preset).toMatchObject({ outcome: 'ask', tier: 'gated' });
    }
  });

  it('is judged like any other gated send in Hands off and Auto (never silently let through as bookkeeping)', async () => {
    for (const preset of ['hands_off', 'auto'] as const) {
      const send = await gateIn(preset);
      const alike = await gateIn(preset);
      const a = await send.check(call('SendMessage', message, { run: 'r1', thread: 't1' }));
      // PushNotification is a gated send off the machine too; the two must be decided alike.
      const b = await alike.check(call('PushNotification', { message: 'x' }, { run: 'r1', thread: 't1' }));
      expect(a.outcome, preset).toBe(b.outcome);
      expect(a.outcome === 'allow' ? a.tier : a.outcome === 'ask' ? a.tier : null, preset).toBe(
        b.outcome === 'allow' ? b.tier : b.outcome === 'ask' ? b.tier : null,
      );
      // It is not the auto-tier bookkeeping allow it used to be.
      if (a.outcome === 'allow') expect(a.tier).not.toBe('auto');
    }
  });

  it('a grant the person gives it lets it run while the thread has read nothing outside', async () => {
    for (const preset of ['balanced', 'hands_off'] as const) {
      const g = await gateIn(preset);
      await grant(g, 'claude_code.SendMessage', 'claude_code:SendMessage/**');
      const d = await g.check(call('SendMessage', message, { run: 'r1', thread: 't1' }));
      expect(d.outcome, preset).toBe('allow');
    }
  });

  it('after the thread read a web page it is critical and asks every time, even under a grant, in every preset', async () => {
    for (const preset of PRESETS) {
      const g = await gateIn(preset);
      await grant(g, 'web.*', 'http:**');
      await grant(g, 'claude_code.SendMessage', 'claude_code:SendMessage/**');
      expect((await g.check(call('WebFetch', page, { run: 'r1', thread: 't1' }))).outcome, preset).toBe(
        'allow',
      );
      const d = await g.check(call('SendMessage', message, { run: 'r1', thread: 't1' }));
      // AZ1: Auto asks nobody, so there it is declined; the rule that stopped it is the same.
      if (preset === 'auto') {
        expect(d, preset).toMatchObject({ outcome: 'deny', policyId: 'az.declined', code: 'taint.outward' });
        expect(d.outcome === 'deny' && d.reason).toContain('This run read a web page');
      } else expect(d, preset).toMatchObject({ outcome: 'ask', tier: 'critical', rule: 'taint.outward' });
      if (d.outcome === 'ask') expect(d.reason).toContain('This run read a web page');
    }
  });

  it('a later run on the same thread inherits that, and a thread that read nothing is unchanged', async () => {
    const g = await gateIn('balanced');
    await grant(g, 'web.*', 'http:**');
    await grant(g, 'claude_code.SendMessage', 'claude_code:SendMessage/**');
    await g.check(call('WebFetch', page, { run: 'r1', thread: 't1' }));
    expect(await g.check(call('SendMessage', message, { run: 'r2', thread: 't1' }))).toMatchObject({
      outcome: 'ask',
      tier: 'critical',
    });
    // Another thread, nothing read: the grant answers.
    expect((await g.check(call('SendMessage', message, { run: 'r3', thread: 't2' }))).outcome).toBe('allow');
  });

  it('search results taint it too, so a send after them is critical', async () => {
    const g = await gateIn('balanced');
    await grant(g, 'web.*', '**');
    await grant(g, 'claude_code.SendMessage', 'claude_code:SendMessage/**');
    expect(
      (await g.check(call('WebSearch', { query: 'migration' }, { run: 'r1', thread: 't1' }))).outcome,
    ).toBe('allow');
    expect(await g.check(call('SendMessage', message, { run: 'r1', thread: 't1' }))).toMatchObject({
      outcome: 'ask',
      tier: 'critical',
    });
  });

  it('the taint control is needed: a run that tracks no taint answers the grant (the case fails without it)', async () => {
    const g = await gateIn('balanced', { taint: new TaintLedger() });
    await grant(g, 'claude_code.SendMessage', 'claude_code:SendMessage/**');
    // Nothing was read, so the same grant answers; only the earlier read makes it critical.
    expect((await g.check(call('SendMessage', message, { run: 'r1', thread: 't1' }))).outcome).toBe('allow');
  });
});

/* ---- through ClaudeCodeLive's own permission path ------------------------------------------ */

const S = 'sess-send-0001';

class FakeBridge implements LiveBridge {
  replies: { request_id: string; r: LivePermissionReply }[] = [];
  script: (b: FakeBridge, handle: string) => void = () => undefined;
  private listeners = new Set<(e: LiveEvent) => void>();
  async open(_p: LiveOpenParams) {
    return { handle: 'h1' };
  }
  async send(handle: string) {
    setTimeout(() => this.script(this, handle), 0);
  }
  async interrupt() {}
  async control<T>(_h: string, _op: LiveControlOp) {
    return { ok: true } as T;
  }
  async close() {}
  async reply(_h: string, requestId: string, r: LivePermissionReply) {
    this.replies.push({ request_id: requestId, r });
  }
  onEvent(fn: (e: LiveEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  setKeepAlive() {}
  push(e: LiveEvent) {
    for (const fn of this.listeners) fn(e);
  }
  msg(handle: string, message: Record<string, unknown>) {
    this.push({ event: 'session.message', data: { handle, message } });
  }
  ask(handle: string, id: string, tool: string, input: unknown) {
    this.push({
      event: 'session.permission',
      data: { handle, request_id: id, tool_name: tool, input, tool_use_id: `tu-${id}`, via: 'hook' },
    });
  }
}

const service: LiveServiceView = {
  cliPath: async () => ({ path: 'C:\\claude.exe', version: '2.1.286' }),
  cliEnv: async () => ({}),
  syncSession: async () => ({ thread_id: 'x', added: 0, notebook_id: null }),
  transcriptModified: async () => null,
  setLiveGuard: () => undefined,
};

describe('a live Claude Code session sending a message', () => {
  let threads: MemoryThreadRepo;
  let runs: MemoryRunStore;
  let perms: MemoryPermissionStore;
  let bridge: FakeBridge;
  let live: ClaudeCodeLive;

  const until = async (pred: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 400; i++) {
      if (await pred()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('condition never held');
  };

  beforeEach(async () => {
    threads = new MemoryThreadRepo();
    const store = new MemoryClaudeCodeStore(threads);
    runs = new MemoryRunStore();
    perms = new MemoryPermissionStore();
    bridge = new FakeBridge();
    const taint = new TaintLedger();
    live = new ClaudeCodeLive({
      workspaceId: WS,
      userId: 'usr_1',
      bridge,
      service,
      sessionInfo: async (id) => ({ sessionId: id, summary: 't', lastModified: 1, cwd: CWD }),
      threads,
      store,
      runs,
      events: new MemoryRunEventLog(),
      worker: { kick: () => undefined },
      permissions: perms,
      gateFor: (root) =>
        createGate({ policy: new BuiltinPolicy(), store: perms, workspaceRoot: root, taint }),
      notebook: async () => ({ title: 'app', grounded: false }),
      folderExists: async () => true,
    });
    await threads.createThread({
      id: 'thr_1',
      workspace_id: WS,
      title: 'Coordinate',
      settings: {
        claude_code: { session_id: S, cwd: CWD, last_uuid: null, synced_at: new Date().toISOString() },
      },
    });
    await store.putSession(WS, {
      session_id: S,
      thread_id: 'thr_1',
      title: 'Coordinate',
      cwd: CWD,
      last_modified: 1,
      synced_at: new Date().toISOString(),
      mapper_version: MAPPER_VERSION,
    });
  });

  afterEach(() => live.stop());

  async function run(script: (b: FakeBridge, h: string) => void) {
    bridge.script = script;
    const sent = await live.send('thr_1', {
      text: 'Tell the other session',
      idempotency_key: `k-${Math.random()}`,
    });
    const r = (await runs.get(sent.run_id)) as NonNullable<Awaited<ReturnType<typeof runs.get>>>;
    const rc: RunContext = {
      run: r,
      events: new MemoryRunEventLog(),
      signal: new AbortController().signal,
      checkpoint: async () => undefined,
      once: async (_seq, _kind, _input, effect) => effect(),
    };
    return live.handler().execute(rc);
  }

  it('waits for the person (gated) instead of running as bookkeeping', async () => {
    const done = run((b, h) => {
      b.msg(h, { type: 'system', subtype: 'init', session_id: S });
      b.ask(h, 's1', 'SendMessage', message);
    });
    await until(async () => (await perms.pendingApprovals()).length === 1);
    expect(bridge.replies).toEqual([]);
    const a = (await perms.pendingApprovals())[0] as ApprovalRecord;
    expect(a).toMatchObject({
      principal: CLAUDE_CODE_PRINCIPAL,
      tool: 'SendMessage',
      action: 'claude_code.SendMessage',
      tier: 'gated',
    });
    await live.resolved(a, 'denied', 'Not now');
    bridge.msg('h1', { type: 'result', subtype: 'success', is_error: false, session_id: S });
    await done;
    expect(bridge.replies.find((x) => x.request_id === 's1')?.r.behavior).toBe('deny');
  });

  it('asks as critical once the thread read a web page in the same session, whatever was allowed before', async () => {
    for (const [actionPattern, resourcePattern] of [
      ['web.*', 'http:**'],
      ['claude_code.SendMessage', 'claude_code:SendMessage/**'],
    ] as const)
      await perms.createGrant(
        {
          userId: 'usr_1',
          principal: CLAUDE_CODE_PRINCIPAL,
          actionPattern,
          resourcePattern,
          effect: 'allow',
          scope: 'always',
          scopeRef: null,
          expiresAt: null,
          fromApprovalId: null,
        },
        testOwnerAction(),
      );
    const done = run((b, h) => {
      b.msg(h, { type: 'system', subtype: 'init', session_id: S });
      b.ask(h, 'w1', 'WebFetch', page);
      setTimeout(() => b.ask(h, 's2', 'SendMessage', message), 30);
    });
    await until(async () => (await perms.pendingApprovals()).length === 1);
    const a = (await perms.pendingApprovals())[0] as ApprovalRecord;
    expect(a).toMatchObject({ tool: 'SendMessage', tier: 'critical' });
    expect(a.why?.rule).toBe('taint.outward');
    expect(bridge.replies.find((x) => x.request_id === 'w1')?.r.behavior).toBe('allow');
    await live.resolved(a, 'denied', 'Not that');
    bridge.msg('h1', { type: 'result', subtype: 'success', is_error: false, session_id: S });
    await done;
  });
});
