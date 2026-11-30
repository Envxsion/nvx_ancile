/**
 * EH1c: Codex through its own app-server, against a fake one (test/native/fake-codex.mjs): a real child process
 * speaking the documented protocol on stdio, memory stores, and the real gate with the built-in policy. No Codex
 * is installed, started or signed in, nothing is fetched, and nothing is spent.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RunEvent } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CODEX } from '../../src/acp/catalog';
import { AcpLive } from '../../src/acp/live';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import { checkSignIn, denyHost, signIn } from '../../src/acp/signin';
import type { Located } from '../../src/claudecode/cli';
import { codexReadings, PlanReports } from '../../src/fabric/plan-readings';
import { CodexClient, versionOfUserAgent } from '../../src/native/codex';
import { allowanceOf } from '../../src/native/reporters';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { type ApprovalRecord, MemoryPermissionStore } from '../../src/permissions/store';
import type { RunContext, RunOutcome } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';

const FAKE = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url));
const WS = 'wsp_01TESTWORKSPACE000000000000';

let dir: string;
let outside: string;
let threads: MemoryThreadRepo;
let runs: MemoryRunStore;
let events: MemoryRunEventLog;
let perms: MemoryPermissionStore;
let registry: EngineRegistry;
let live: AcpLive;
let located: Located;
let reports: PlanReports;
let accounts: boolean[];

const scenario = (name: string, target = dir) => {
  located.prefix = [FAKE, name, target];
};

async function build() {
  registry = new EngineRegistry({
    state: new MemoryEngineState(),
    dir: join(dir, 'engines'),
    overrides: { codex: located },
    spawn: async () => ({ code: 0, stdout: 'codex-cli 0.167.0\n', stderr: '', timedOut: false }),
    ttlMs: 0,
  });
  await registry.acceptTerms('codex');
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
    stopGraceMs: 1_500,
    idleCloseMs: 60_000,
    nativeOptions: () => ({
      onRateLimits: (snaps) => reports.set('chatgpt', codexReadings(snaps, Date.now()), Date.now()),
      onAccount: (yes) => accounts.push(yes),
    }),
  });
}

async function execute(runId: string, signal = new AbortController().signal): Promise<RunOutcome> {
  const run = (await runs.get(runId)) as NonNullable<Awaited<ReturnType<typeof runs.get>>>;
  const ctx: RunContext = {
    run,
    events,
    signal,
    checkpoint: async () => undefined,
    once: async (_seq, _kind, _input, effect) => effect(),
  };
  const out = await live.handler().execute(ctx);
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

async function answer(status: 'approved' | 'denied'): Promise<ApprovalRecord> {
  let a: ApprovalRecord | undefined;
  await until(async () => {
    a = (await perms.pendingApprovals()).find((x) => x.principal === 'agent:acp:codex');
    return !!a;
  });
  const approval = a as ApprovalRecord;
  await perms.resolveApproval(approval.id, { status });
  expect(await live.resolved(approval, status)).toBe(true);
  return approval;
}

const evs = (runId: string) => events.since(runId, 0) as Promise<RunEvent[]>;
const send = (text: string, key: string) =>
  live.send('thr_1', { engineId: 'codex', text, idempotency_key: key });
const textOf = async (id: string) =>
  ((await threads.getMessage(id))?.parts ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-codex-'));
  outside = join(await mkdtemp(join(tmpdir(), 'ancile-codex-out-')), 'private.txt');
  await writeFile(outside, 'not for the engine\n');
  threads = new MemoryThreadRepo();
  runs = new MemoryRunStore();
  events = new MemoryRunEventLog();
  perms = new MemoryPermissionStore();
  reports = new PlanReports();
  accounts = [];
  located = { path: FAKE, cmd: process.execPath, prefix: [FAKE, 'chat', dir] };
  await build();
  await threads.createThread({
    id: 'thr_1',
    workspace_id: WS,
    title: 'A Codex thread',
    notebook_id: null,
    settings: { model: 'acp/codex' },
  });
});

afterEach(async () => {
  live.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('the catalogue entry', () => {
  it('is Codex’s own app-server, pinned with the hash npm published, signing in with its own command', () => {
    expect(CODEX).toMatchObject({
      native: 'codex',
      command: ['codex', 'app-server'],
      install: { method: 'npm', package: '@openai/codex', bin: 'codex' },
      pin: '0.167.0',
      signIn: { command: ['codex', 'login'] },
    });
    expect(CODEX.integrity).toMatch(/^sha512-/);
    expect(CODEX.capabilities).toMatchObject({ reports_usage: true, permissions: 'ancile_gate_and_engine' });
  });

  it('shows as a native engine on its card', async () => {
    const card = (await registry.cards()).find((c) => c.id === 'codex');
    expect(card).toMatchObject({ transport: 'native', version_pin: '0.167.0', state: 'ready' });
  });

  it('reads the version from the user agent', () => {
    expect(versionOfUserAgent('nvx-ancile/0.167.0 (Windows 10.0.26200; x86_64) vscode')).toBe('0.167.0');
    expect(versionOfUserAgent('')).toBeNull();
  });
});

describe('a turn', () => {
  it('streams Codex’s thought and answer into the thread, with its own token count, billed to the plan', async () => {
    const sent = await send('Say hello', 'key-c0000001');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    const msg = await threads.getMessage(sent.assistant_message_id);
    expect(msg?.status).toBe('complete');
    expect(msg?.parts).toEqual([
      { type: 'reasoning', text: 'Thinking.' },
      { type: 'text', text: 'Hello world (9)' },
    ]);
    expect(msg?.provenance?.engine).toMatchObject({ id: 'codex', transport: 'native', version: '0.167.0' });
    // Codex reports its tokens: no estimate.
    expect(msg?.usage).toMatchObject({
      input_tokens: 120,
      output_tokens: 35,
      cached_tokens: 20,
      estimated: false,
      billing: { kind: 'plan', payer: 'openai' },
    });
    expect((await registry.cards()).find((c) => c.id === 'codex')?.sign_in).toBe('signed_in');
  });

  it('a second turn counts only its own tokens', async () => {
    await execute((await send('one', 'key-c0000002')).run_id);
    const second = await send('two', 'key-c0000003');
    await execute(second.run_id);
    expect((await threads.getMessage(second.assistant_message_id))?.usage).toMatchObject({
      input_tokens: 120,
      output_tokens: 35,
    });
  });

  it('shows an answer that arrives whole once', async () => {
    scenario('whole');
    const sent = await send('hi', 'key-c0000004');
    await execute(sent.run_id);
    expect(await textOf(sent.assistant_message_id)).toBe('All at once');
  });

  it('Stop interrupts the turn and keeps the run’s record', async () => {
    scenario('hang');
    const sent = await send('wait', 'key-c0000005');
    const ctl = new AbortController();
    const done = execute(sent.run_id, ctl.signal);
    await until(async () => (await evs(sent.run_id)).some((e) => e.type === 'model'));
    await new Promise((r) => setTimeout(r, 200));
    ctl.abort();
    expect(await done).toEqual({ kind: 'cancelled' });
    expect((await threads.getMessage(sent.assistant_message_id))?.status).toBe('stopped');
  });

  it('a Codex that exits mid-turn ends the turn in a plain message and keeps what it wrote', async () => {
    scenario('crash');
    const sent = await send('go', 'key-c0000006');
    expect(await execute(sent.run_id)).toMatchObject({ kind: 'failed', error: { code: 'engine.crashed' } });
    expect(await textOf(sent.assistant_message_id)).toBe('Half ');
    // The card is not paused: a crash is not a changed protocol.
    expect((await registry.cards()).find((c) => c.id === 'codex')?.state).toBe('ready');
  });
});

describe('approvals go through the gate', () => {
  it('asks for a command and for each path of a file change; a yes runs, a no is a no', async () => {
    scenario('approve');
    const sent = await send('Work', 'key-c0000010');
    const done = execute(sent.run_id);
    const cmd = await answer('approved');
    expect(cmd).toMatchObject({ action: 'shell.exec', tool: 'Bash' });
    expect(cmd.args).toMatchObject({ command: 'node --version' });
    const first = await answer('approved');
    expect(first).toMatchObject({ action: 'fs.write' });
    expect(String(first.resource)).toContain('a.txt');
    const second = await answer('denied');
    expect(String(second.resource)).toContain('b.txt');
    expect(await done).toEqual({ kind: 'done' });
    // Codex was told accept for the command and decline for the change (one path refused refuses it).
    expect(await textOf(sent.assistant_message_id)).toBe('cmd:accept fc:decline');
    const all = await evs(sent.run_id);
    expect(all.filter((e) => e.type === 'approval.required')).toHaveLength(3);
    expect(all.some((e) => e.type === 'tool.call' && e.call_id === 'call_cmd')).toBe(true);
  });

  it('a command the person declines is declined to Codex', async () => {
    scenario('approve');
    const sent = await send('Work', 'key-c0000011');
    const done = execute(sent.run_id);
    await answer('denied');
    await answer('denied');
    expect(await done).toEqual({ kind: 'done' });
    expect(await textOf(sent.assistant_message_id)).toBe('cmd:decline fc:decline');
  });

  it('a kind of ask nobody knows yet asks the person, and the answer is once only', async () => {
    scenario('unknown');
    const sent = await send('Work', 'key-c0000012');
    const done = execute(sent.run_id);
    const a = await answer('approved');
    expect(a.action).toBe('engine.codex.other');
    await done;
    expect(await textOf(sent.assistant_message_id)).toBe('new:{"decision":"accept"}');
  });

  it('stops the turn when Codex reads outside the folder without asking', async () => {
    scenario('unasked', outside);
    const sent = await send('Look', 'key-c0000013');
    expect(await execute(sent.run_id)).toEqual({ kind: 'cancelled' });
    const all = await evs(sent.run_id);
    expect(all.some((e) => e.type === 'warning' && e.code === 'engine.ran_unasked')).toBe(true);
    expect(await textOf(sent.assistant_message_id)).not.toContain('not stopped');
    // Nothing was approved on the way: the check only asks the gate.
    expect(await perms.pendingApprovals()).toHaveLength(0);
  });

  it('lets a read inside the folder that Codex ran without asking go on', async () => {
    const inside = join(dir, 'notes.txt');
    await writeFile(inside, 'ours\n');
    scenario('unasked', inside);
    const sent = await send('Look', 'key-c0000014');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    expect(await textOf(sent.assistant_message_id)).toBe('not stopped');
  });
});

describe('the plan’s allowance is Codex’s own report', () => {
  it('reads account/rateLimits when a session opens, takes the sparse update, and feeds the card', async () => {
    const sent = await send('hi', 'key-c0000020');
    await execute(sent.run_id);
    await until(() =>
      (reports.get('chatgpt', Date.now()) ?? []).some((q) => Math.round((q.used ?? 0) * 100) === 33),
    );
    const readings = reports.get('chatgpt', Date.now()) ?? [];
    expect(readings.map((q) => [q.window, Math.round((q.used ?? 0) * 100), q.from])).toEqual([
      ['session', 33, 'vendor_report'],
      ['week', 12, 'vendor_report'],
    ]);
    // The engine card's allowance line: the maker's figures, not NVX Ancile's count.
    expect(allowanceOf(readings, Date.now())?.windows).toEqual([
      expect.objectContaining({ label: '5 hours', used_percent: 33 }),
      expect.objectContaining({ label: 'the week', used_percent: 12 }),
    ]);
  });

  it('a plan used up mid-turn ends the turn with what it wrote and says so', async () => {
    scenario('limit');
    const sent = await send('hi', 'key-c0000021');
    const out = await execute(sent.run_id);
    expect(out).toMatchObject({ kind: 'failed', error: { code: 'plans.allowance_out' } });
    expect(await textOf(sent.assistant_message_id)).toBe('Partly ');
  });
});

describe('signed in or out, from Codex’s own report', () => {
  it('a signed-out Codex refuses the turn and the card says so', async () => {
    scenario('signedout');
    const sent = await send('hi', 'key-c0000030');
    const out = await execute(sent.run_id);
    expect(out).toMatchObject({ kind: 'failed', error: { code: 'engine.signed_out' } });
    expect((await registry.cards()).find((c) => c.id === 'codex')?.state).toBe('signed_out');
  });

  it('Sign in says signed in when Codex is, and shows its own command when it is not', async () => {
    const cwd = dir;
    expect(await signIn(registry, 'codex', { cwd })).toMatchObject({ status: 'done' });
    // EH1d: an app-server without account/login/start falls back to Codex's own command.
    scenario('signedout-nologin');
    const r = await signIn(registry, 'codex', { cwd });
    expect(r).toMatchObject({ status: 'terminal', command: 'codex login' });
    await checkSignIn(registry, 'codex', { cwd });
    expect((await registry.cards()).find((c) => c.id === 'codex')?.sign_in).toBe('signed_out');
  });

  it('opens its own sign-in in a terminal tab where there is one', async () => {
    scenario('signedout-nologin');
    const opened: { cmd: string; args: string[] }[] = [];
    const r = await signIn(registry, 'codex', {
      cwd: dir,
      terminal: {
        openProgram: async (p) => {
          opened.push({ cmd: p.cmd, args: p.args });
          return { id: 'term_1' } as never;
        },
      },
    });
    expect(r).toMatchObject({ status: 'in_terminal', terminal_id: 'term_1' });
    // The engine's own program, with `login` in place of `app-server`.
    expect(opened[0]?.cmd).toBe(process.execPath);
    expect(opened[0]?.args.slice(-1)).toEqual(['login']);
  });

  it('keeps nothing of the account but its kind', async () => {
    const c = await CodexClient.start(
      { cmd: process.execPath, args: [FAKE, 'chat', dir] },
      denyHost,
      CODEX.capabilities,
      'Codex',
      { pin: '0.167.0' },
    );
    try {
      expect(c.signedIn).toBe(true);
      expect(c.accountType).toBe('chatgpt');
      expect(JSON.stringify({ ...c, peer: undefined, proc: undefined })).not.toContain('example.com');
    } finally {
      c.close();
    }
  });
});

describe('resume', () => {
  it('a new process carries on in Codex’s own earlier thread (thread/resume), with no digest', async () => {
    const first = await send('one', 'key-c0000050');
    await execute(first.run_id);
    expect((await threads.getThread('thr_1'))?.settings.acp_session).toMatchObject({
      engine_id: 'codex',
      session_id: 'thr_codex_1',
    });
    live.stop();
    const second = await send('two', 'key-c0000051');
    expect((await runs.get(second.run_id))?.checkpoint).toMatchObject({ load: 'thr_codex_1' });
    expect(await execute(second.run_id)).toEqual({ kind: 'done' });
    const all = await evs(second.run_id);
    expect(
      all.some((e) => e.type === 'activity' && /carried on from its earlier session/.test(e.detail ?? '')),
    ).toBe(true);
    // The prompt was the message alone: "two" is three characters.
    expect(await textOf(second.assistant_message_id)).toBe('Hello world (3)');
  });
});

describe('a version change under the adapter', () => {
  it('pauses Codex with a plain note instead of running it', async () => {
    scenario('version');
    const sent = await send('hi', 'key-c0000040');
    const out = await execute(sent.run_id);
    expect(out).toMatchObject({ kind: 'failed', error: { code: 'engine.version_changed' } });
    const card = (await registry.cards()).find((c) => c.id === 'codex');
    expect(card?.state).toBe('paused');
    expect(card?.reason).toContain('changed to 0.168.0');
    await expect(send('again', 'key-c0000041')).rejects.toMatchObject({ code: 'engine.protocol' });
  });
});
