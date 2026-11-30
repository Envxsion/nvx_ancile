/**
 * Engine turns over the Agent Client Protocol against a fake agent (test/acp/fake-agent.mjs): a real child
 * process speaking the protocol on stdio, memory stores, and the real gate with the built-in policy. No
 * engine is installed, started or signed in, and nothing is spent.
 */
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RunEvent } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATALOGUE, DEEPSEEK, type EngineDefinition } from '../../src/acp/catalog';
import { AcpLive } from '../../src/acp/live';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import type { Located } from '../../src/claudecode/cli';
import { openSession } from '../../src/fleet/sessions';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { type ApprovalRecord, MemoryPermissionStore } from '../../src/permissions/store';
import type { RunContext, RunOutcome } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';

const FAKE = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));
const WS = 'wsp_01TESTWORKSPACE000000000000';

let dir: string;
let notes: string;
let threads: MemoryThreadRepo;
let runs: MemoryRunStore;
let events: MemoryRunEventLog;
let perms: MemoryPermissionStore;
let registry: EngineRegistry;
let live: AcpLive;
let located: Located;
let versionOut: string;
let catalogue: readonly EngineDefinition[];

const scenario = (name: string, ...rest: string[]) => {
  located.prefix = [FAKE, name, ...rest];
};

function build(extra: Partial<ConstructorParameters<typeof AcpLive>[0]> = {}) {
  registry = new EngineRegistry({
    state: new MemoryEngineState(),
    dir: join(dir, 'engines'),
    catalogue,
    overrides: { deepseek: located },
    spawn: async () => ({ code: 0, stdout: versionOut, stderr: '', timedOut: false }),
    ttlMs: 0,
  });
  live = new AcpLive({
    workspaceId: WS,
    userId: 'usr_1',
    registry,
    threads,
    runs,
    events,
    worker: { kick: () => undefined },
    permissions: perms,
    gateFor: (root) => createGate({ policy: new BuiltinPolicy(), store: perms, workspaceRoot: root }),
    folderFor: async () => dir,
    stopGraceMs: 150,
    idleCloseMs: 60_000,
    ...extra,
  });
}

async function execute(
  runId: string,
  signal: AbortSignal = new AbortController().signal,
): Promise<RunOutcome> {
  const run = (await runs.get(runId)) as NonNullable<Awaited<ReturnType<typeof runs.get>>>;
  const ctx: RunContext = {
    run,
    events,
    signal,
    checkpoint: async () => undefined,
    once: async (_seq, _kind, _input, effect) => effect(),
  };
  const out = await live.handler().execute(ctx);
  // The worker would move the run to its end; the store's one-run-per-thread rule needs that.
  const status = out.kind === 'done' ? 'succeeded' : out.kind === 'cancelled' ? 'cancelled' : 'failed';
  await runs.save({ ...run, status }, { status: run.status });
  return out;
}

const until = async (pred: () => boolean | Promise<boolean>, ms = 8_000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await pred()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('condition never held');
};

/** Answer the next pending approval the way a person would. */
async function answer(status: 'approved' | 'denied'): Promise<ApprovalRecord> {
  let a: ApprovalRecord | undefined;
  await until(async () => {
    a = (await perms.pendingApprovals()).find((x) => x.principal.startsWith('agent:acp:'));
    return !!a;
  });
  const approval = a as ApprovalRecord;
  await perms.resolveApproval(approval.id, { status });
  expect(await live.resolved(approval, status)).toBe(true);
  return approval;
}

const evs = (runId: string) => events.since(runId, 0) as Promise<RunEvent[]>;

async function thread(id = 'thr_1') {
  await threads.createThread({
    id,
    workspace_id: WS,
    title: 'An engine thread',
    notebook_id: null,
    settings: { model: 'acp/deepseek' },
  });
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-acp-'));
  notes = join(dir, 'notes.txt');
  await writeFile(notes, 'the plan is to ship on Friday\n');
  threads = new MemoryThreadRepo();
  runs = new MemoryRunStore();
  events = new MemoryRunEventLog();
  perms = new MemoryPermissionStore();
  located = { path: FAKE, cmd: process.execPath, prefix: [FAKE, 'chat'] };
  versionOut = 'dsh 0.2.2-rc.1\n';
  catalogue = CATALOGUE;
  build();
  await thread();
});

afterEach(async () => {
  live.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('a prompt and a streamed answer', () => {
  it('writes the engine thought and answer into the thread, and records the run as an engine run', async () => {
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'Say hello',
      idempotency_key: 'key-00000001',
    });
    const run = await runs.get(sent.run_id);
    expect(run).toMatchObject({ kind: 'engine', threadId: 'thr_1' });
    expect(run?.checkpoint).toMatchObject({ engineId: 'deepseek', text: 'Say hello' });

    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    const answer = await threads.getMessage(sent.assistant_message_id);
    expect(answer?.status).toBe('complete');
    expect(answer?.parts).toEqual([
      { type: 'reasoning', text: 'Thinking.' },
      { type: 'text', text: 'Hello world (9)' },
    ]);
    expect(answer?.model_id).toBe('acp/deepseek');
    // The receipt names the engine, how it was paid for, and that the count is Ancile's own estimate.
    expect(answer?.provenance?.engine).toMatchObject({
      id: 'deepseek',
      transport: 'acp',
      ledger: 'acp:deepseek',
      billing: 'key',
    });
    expect(answer?.usage).toMatchObject({ estimated: true, billing: { kind: 'key', payer: 'deepseek' } });
    const kinds = (await evs(sent.run_id)).map((e) => e.type);
    expect(kinds).toEqual(expect.arrayContaining(['model', 'reasoning.delta', 'text.delta', 'usage']));
    expect((await threads.getThread('thr_1'))?.active_head_id).toBe(sent.assistant_message_id);
  });

  it('keeps one session for the thread, and gives a fresh session a digest of what was said before', async () => {
    const first = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'one',
      idempotency_key: 'key-00000002',
    });
    await execute(first.run_id);
    expect(live.openCount()).toBe(1);
    const second = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'two',
      idempotency_key: 'key-00000003',
    });
    expect((await runs.get(second.run_id))?.checkpoint).toMatchObject({ prefix: null });
    await execute(second.run_id);
    expect(live.openCount()).toBe(1);
    // After the engine is closed the next turn starts a new session and carries the thread as a digest.
    live.stop();
    const third = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'three',
      idempotency_key: 'key-00000004',
    });
    const checkpoint = (await runs.get(third.run_id))?.checkpoint as { prefix: string };
    const prefix = checkpoint.prefix;
    expect(prefix).toContain('Person: one');
    expect(prefix).toContain('Assistant: Hello world');
  });

  it('ignores lines that are not protocol messages', async () => {
    scenario('noise');
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'hi',
      idempotency_key: 'key-00000005',
    });
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    expect((await threads.getMessage(sent.assistant_message_id))?.parts.at(-1)).toMatchObject({
      type: 'text',
    });
  });

  it('sends the same message once when it is sent twice with one key', async () => {
    const a = await live.send('thr_1', { engineId: 'deepseek', text: 'x', idempotency_key: 'key-00000006' });
    const b = await live.send('thr_1', { engineId: 'deepseek', text: 'x', idempotency_key: 'key-00000006' });
    expect(b).toEqual(a);
  });
});

describe('everything the engine asks goes through the gate', () => {
  it('lets a read through, asks for a write, refuses a wipe, and never picks "allow always"', async () => {
    scenario('tools', notes);
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'Work',
      idempotency_key: 'key-00000010',
    });
    const done = execute(sent.run_id);

    // 1. The engine asked to read a file Ancile would let through unasked. Its rule is stricter, so it still asks.
    const first = await answer('approved');
    expect(first).toMatchObject({ action: 'fs.read', principal: 'agent:acp:deepseek' });
    // 2. The wipe is refused by the gate; the person is not asked. 3. The read the engine asked Ancile to do is allowed.
    // 4. The write is asked about.
    const write = await answer('approved');
    expect(write).toMatchObject({ action: 'fs.write' });
    expect(await done).toEqual({ kind: 'done' });

    const text = (await threads.getMessage(sent.assistant_message_id))?.parts
      .flatMap((p) => (p.type === 'text' ? [p.text] : []))
      .join('');
    expect(text).toContain('perm-read:yes');
    expect(text).not.toContain('always');
    expect(text).toContain('perm-wipe:no');
    expect(text).toContain('fs-read:ok');
    expect(text).toContain('content:the plan is to ship on Friday');
    expect(text).toContain('fs-write:ok');
    expect(await readFile(`${notes}.out`, 'utf8')).toBe('written by the engine');

    const all = await evs(sent.run_id);
    expect(all.some((e) => e.type === 'warning' && e.code === 'engine.own_rule')).toBe(true);
    expect(all.filter((e) => e.type === 'approval.required')).toHaveLength(2);
    // The tool the engine ran by its own rule shows in the thread with its result.
    expect(all.some((e) => e.type === 'tool.call' && e.call_id === 'tc1')).toBe(true);
    expect(all.some((e) => e.type === 'tool.result' && e.call_id === 'tc1' && e.ok)).toBe(true);
  });

  it('tells the engine no when the person declines a write, and writes nothing', async () => {
    scenario('tools', notes);
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'Work',
      idempotency_key: 'key-00000011',
    });
    const done = execute(sent.run_id);
    await answer('approved'); // the engine's own read question
    await answer('denied'); // the write
    expect(await done).toEqual({ kind: 'done' });
    const text = (await threads.getMessage(sent.assistant_message_id))?.parts
      .flatMap((p) => (p.type === 'text' ? [p.text] : []))
      .join('');
    expect(text).toContain('fs-write:refused');
    expect(existsSync(`${notes}.out`)).toBe(false);
  });

  it('withdraws a question that is still open when the turn is stopped', async () => {
    scenario('tools', notes);
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'Work',
      idempotency_key: 'key-00000012',
    });
    const ac = new AbortController();
    const done = execute(sent.run_id, ac.signal);
    await until(async () => (await perms.pendingApprovals()).length > 0);
    ac.abort();
    expect(await done).toEqual({ kind: 'cancelled' });
    expect((await perms.pendingApprovals()).filter((a) => a.principal.startsWith('agent:acp:'))).toHaveLength(
      0,
    );
    expect(live.openCount()).toBe(0);
  });
});

describe('an engine that fails', () => {
  it('fails the turn in plain words when it crashes mid-turn, keeps what it wrote, and records the run', async () => {
    scenario('crash');
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'go',
      idempotency_key: 'key-00000020',
    });
    const out = await execute(sent.run_id);
    expect(out).toMatchObject({ kind: 'failed', error: { code: 'engine.crashed' } });
    const m = await threads.getMessage(sent.assistant_message_id);
    expect(m?.status).toBe('error');
    expect(m?.parts).toEqual([{ type: 'text', text: 'Starting' }]);
    expect(m?.provenance?.error).toMatchObject({ code: 'engine.crashed' });
    expect(JSON.stringify(m?.provenance?.error)).toContain('stopped while it was answering');
    expect((await runs.get(sent.run_id))?.kind).toBe('engine');
    expect((await evs(sent.run_id)).some((e) => e.type === 'error')).toBe(true);
    // The next message starts a new session and works.
    scenario('chat');
    const next = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'again',
      idempotency_key: 'key-00000021',
    });
    expect(await execute(next.run_id)).toEqual({ kind: 'done' });
  });

  it('says it is signed out when the engine asks for a sign-in, and shows that on the card', async () => {
    scenario('auth');
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'go',
      idempotency_key: 'key-00000022',
    });
    expect(await execute(sent.run_id)).toMatchObject({
      kind: 'failed',
      error: { code: 'engine.signed_out' },
    });
    const card = (await registry.cards()).find((c) => c.id === 'deepseek');
    expect(card).toMatchObject({ state: 'signed_out', sign_in: 'signed_out' });
    await expect(
      live.send('thr_1', { engineId: 'deepseek', text: 'go', idempotency_key: 'key-00000023' }),
    ).rejects.toMatchObject({ code: 'engine.signed_out' });
  });

  it('pauses an engine whose protocol does not match, instead of misbehaving', async () => {
    scenario('badshape');
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'go',
      idempotency_key: 'key-00000024',
    });
    expect(await execute(sent.run_id)).toMatchObject({ kind: 'failed', error: { code: 'engine.protocol' } });
    expect((await registry.cards()).find((c) => c.id === 'deepseek')?.state).toBe('paused');
    registry.resume('deepseek');
    expect((await registry.cards()).find((c) => c.id === 'deepseek')?.state).toBe('ready');
  });
});

describe('an engine that may not start', () => {
  it('is not installed', async () => {
    registry = new EngineRegistry({
      state: new MemoryEngineState(),
      dir: join(dir, 'none'),
      catalogue,
      env: { PATH: '' },
      spawn: async () => ({ code: 127, stdout: '', stderr: '', timedOut: false }),
      ttlMs: 0,
    });
    live.stop();
    live = new AcpLive({
      workspaceId: WS,
      userId: 'u',
      registry,
      threads,
      runs,
      events,
      worker: { kick: () => undefined },
      permissions: perms,
      gateFor: (root) => createGate({ policy: new BuiltinPolicy(), store: perms, workspaceRoot: root }),
      folderFor: async () => dir,
    });
    await expect(
      live.send('thr_1', { engineId: 'deepseek', text: 'go', idempotency_key: 'key-00000030' }),
    ).rejects.toMatchObject({ code: 'engine.not_installed' });
    expect((await registry.cards()).find((c) => c.id === 'deepseek')).toMatchObject({
      state: 'not_installed',
      installed: false,
    });
    // Nothing was written to the thread by the refused send.
    expect(await threads.messages('thr_1')).toHaveLength(0);
  });

  it('is at a version Ancile has not tested', async () => {
    versionOut = 'dsh 0.3.0\n';
    await expect(
      live.send('thr_1', { engineId: 'deepseek', text: 'go', idempotency_key: 'key-00000031' }),
    ).rejects.toMatchObject({ code: 'engine.wrong_version' });
    expect((await registry.cards()).find((c) => c.id === 'deepseek')).toMatchObject({
      state: 'wrong_version',
      installed_version: '0.3.0',
      version_pin: '0.2.2-rc.1',
    });
  });

  it('has no pinned version', async () => {
    catalogue = [{ ...DEEPSEEK, pin: null }];
    live.stop();
    build();
    await expect(
      live.send('thr_1', { engineId: 'deepseek', text: 'go', idempotency_key: 'key-00000032' }),
    ).rejects.toMatchObject({ code: 'engine.version_not_pinned' });
  });

  it('is against its maker terms until the person chooses Use anyway', async () => {
    const against: EngineDefinition = {
      ...DEEPSEEK,
      terms: { ...DEEPSEEK.terms, verdict: 'against', words: 'No other apps.' },
    };
    catalogue = [against];
    live.stop();
    build();
    let card = (await registry.cards())[0];
    expect(card).toMatchObject({ state: 'against_terms', terms: { verdict: 'against', accepted: false } });
    await expect(
      live.send('thr_1', { engineId: 'deepseek', text: 'go', idempotency_key: 'key-00000033' }),
    ).rejects.toMatchObject({ code: 'engine.against_terms' });
    await registry.acceptTerms('deepseek');
    card = (await registry.cards())[0];
    expect(card).toMatchObject({ state: 'ready', terms: { accepted: true } });
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'go',
      idempotency_key: 'key-00000034',
    });
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
  });

  it('asks to confirm once when the terms are unclear', async () => {
    catalogue = [{ ...DEEPSEEK, terms: { ...DEEPSEEK.terms, verdict: 'unclear' } }];
    live.stop();
    build();
    await expect(
      live.send('thr_1', { engineId: 'deepseek', text: 'go', idempotency_key: 'key-00000035' }),
    ).rejects.toMatchObject({ code: 'engine.needs_confirmation' });
  });

  it('does not offer an engine that is not in the catalogue', async () => {
    await expect(
      live.send('thr_1', { engineId: 'nope', text: 'go', idempotency_key: 'key-00000036' }),
    ).rejects.toMatchObject({ code: 'engine.unknown' });
  });
});

describe('Stop', () => {
  it('stops a turn the engine answers a cancel for', async () => {
    scenario('hang');
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'long',
      idempotency_key: 'key-00000040',
    });
    const ac = new AbortController();
    const done = execute(sent.run_id, ac.signal);
    await until(async () => (await evs(sent.run_id)).some((e) => e.type === 'text.delta'));
    ac.abort();
    expect(await done).toEqual({ kind: 'cancelled' });
    expect((await threads.getMessage(sent.assistant_message_id))?.status).toBe('stopped');
  });

  it('closes an engine that ignores the cancel', async () => {
    scenario('deaf');
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'long',
      idempotency_key: 'key-00000041',
    });
    const ac = new AbortController();
    const done = execute(sent.run_id, ac.signal);
    await until(async () => (await evs(sent.run_id)).some((e) => e.type === 'text.delta'));
    ac.abort();
    expect(await done).toEqual({ kind: 'cancelled' });
    expect(live.openCount()).toBe(0);
  });

  it('Stop everything reaches engine turns: it counts them and asks each to stop', async () => {
    scenario('hang');
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'long',
      idempotency_key: 'key-00000042',
    });
    const done = execute(sent.run_id);
    await until(async () => (await evs(sent.run_id)).some((e) => e.type === 'text.delta'));
    expect(await live.interruptAll()).toBe(1);
    expect(await done).toEqual({ kind: 'cancelled' });
    expect(await live.interruptAll()).toBe(0);
  });

  it('gives up on a turn that runs past its deadline, keeps what was written, and says so', async () => {
    live.stop();
    build({ turnDeadlineMs: 150 });
    scenario('deaf');
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'long',
      idempotency_key: 'key-00000043',
    });
    const out = await execute(sent.run_id);
    expect(out).toMatchObject({ kind: 'failed', error: { code: 'engine.crashed' } });
    const m = await threads.getMessage(sent.assistant_message_id);
    expect(m?.status).toBe('error');
    expect(m?.parts).toEqual([{ type: 'text', text: 'Working' }]);
  });
});

describe('a restart in the middle of a turn', () => {
  it('does not send the prompt a second time', async () => {
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'go',
      idempotency_key: 'key-00000050',
    });
    const run = (await runs.get(sent.run_id)) as NonNullable<Awaited<ReturnType<typeof runs.get>>>;
    const ctx: RunContext = {
      run: { ...run, attempt: 1 },
      events,
      signal: new AbortController().signal,
      checkpoint: async () => undefined,
      once: async (_s, _k, _i, effect) => effect(),
    };
    expect(await live.handler().execute(ctx)).toMatchObject({
      kind: 'failed',
      error: { code: 'engine.crashed' },
    });
    expect(live.openCount()).toBe(0);
  });
});

describe('this computer is short of memory or disk (C2)', () => {
  it('asks the guard before a turn starts, and a refusal starts nothing', async () => {
    const asked: unknown[] = [];
    build({
      guard: {
        admitTurn: async (q) => {
          asked.push(q);
          throw new Error('Memory is very low. Start anyway?');
        },
        stepGate: async () => undefined,
      },
    });
    await expect(
      live.send('thr_1', { engineId: 'deepseek', text: 'hello', idempotency_key: 'key-0000c201' }),
    ).rejects.toThrow('Memory is very low');
    expect(asked).toEqual([{ engineId: 'deepseek', threadId: 'thr_1', origin: 'you' }]);
    // nothing was started or written: no run, no session
    expect(live.openCount()).toBe(0);
    expect((await threads.messages('thr_1')).length).toBe(0);
  });

  it('says whether a turn is yours or not watched, and lists only idle sessions for early close', async () => {
    const origins: unknown[] = [];
    build({
      guard: {
        admitTurn: async (q) => void origins.push(q.origin),
        stepGate: async () => undefined,
      },
    });
    const sent = await live.send(
      'thr_1',
      { engineId: 'deepseek', text: 'one', idempotency_key: 'key-0000c202' },
      { origin: 'background' },
    );
    expect(origins).toEqual(['background']);
    // a turn is running: its session is never offered for early close
    expect(live.idleSessions()).toEqual([]);
    await execute(sent.run_id);
    await until(() => live.idleSessions().length === 1);
    const [idle] = live.idleSessions();
    expect(idle?.label).toContain('thr_1');
    idle?.close();
    expect(live.openCount()).toBe(0);
  });

  it('tells the agents board a session is open and waiting once its turn ends, and when it closes (AB1b)', async () => {
    build();
    const seen: unknown[] = [];
    const off = openSession.listen((m) => seen.push(m));
    const open = () => openSession.list().filter((s) => s.thread_id === 'thr_1');
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'one',
      idempotency_key: 'key-0000ab1b',
    });
    // A turn is running: the session is not waiting for a message.
    expect(open()).toEqual([]);
    await execute(sent.run_id);
    await until(() => open().length === 1);
    expect(open()[0]).toMatchObject({ engine: 'acp:deepseek', thread_id: 'thr_1' });
    expect(open()[0]?.since).toBeGreaterThan(0);
    expect(seen).toContainEqual({ thread: 'thr_1', open: true });
    // The idle close ends it, and says so.
    live.idleSessions()[0]?.close();
    expect(open()).toEqual([]);
    expect(seen).toContainEqual({ thread: 'thr_1', open: false });
    off();
  });
});
