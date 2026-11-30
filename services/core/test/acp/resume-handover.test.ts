/**
 * ------------------------------------------------------------------
 *  Title    |  EH1b: resume, and switching engine mid-thread
 *  Ref      |  EH1b §4, §5 · services/core/src/acp/handover.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A new engine process loads the thread's earlier session
 *           |  when the engine declared `loadSession` (and gets no
 *           |  digest), and a digest when it did not. A turn after
 *           |  another model answered is a hand-over: the engine is
 *           |  given the recent turns, the sources and a summary, the
 *           |  answer and the task state mark the seam, and every
 *           |  question is asked again. Fake agents and memory stores
 *           |  only: nothing runs for real and nothing is spent.
 * ------------------------------------------------------------------
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RunEvent } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATALOGUE } from '../../src/acp/catalog';
import { planStart } from '../../src/acp/handover';
import { AcpLive } from '../../src/acp/live';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import type { Located } from '../../src/claudecode/cli';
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
let located: Record<string, Located>;
let marked: { thread: string; to: string }[];

function build() {
  registry = new EngineRegistry({
    state: new MemoryEngineState(),
    dir: join(dir, 'engines'),
    env: { PATH: '' },
    overrides: located,
    spawn: async (_c, args) => {
      // Each stand-in carries its engine's name last (the fake agent ignores it), so each answers its own pin.
      const id = /as=([a-z]+)/.exec(args.join(' '))?.[1] ?? 'deepseek';
      return { code: 0, stdout: `${CATALOGUE.find((d) => d.id === id)?.pin}\n`, stderr: '', timedOut: false };
    },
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
    sourcesFor: async () => [
      { id: 'src_1', title: 'Quarterly plan' },
      { id: 'src_2', title: 'Release notes' },
    ],
    summaryFor: async () => ({ level: 'paragraph', text: 'They are planning a Friday release.' }),
    markHandover: async (thread, to) => {
      marked.push({ thread, to });
    },
  });
}

async function execute(runId: string): Promise<RunOutcome> {
  const run = (await runs.get(runId)) as NonNullable<Awaited<ReturnType<typeof runs.get>>>;
  const ctx: RunContext = {
    run,
    events,
    signal: new AbortController().signal,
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

async function answerNext(status: 'approved' | 'denied', seen: Set<string>): Promise<ApprovalRecord> {
  let a: ApprovalRecord | undefined;
  await until(async () => {
    a = (await perms.pendingApprovals()).find((x) => x.principal.startsWith('agent:acp:') && !seen.has(x.id));
    return !!a;
  });
  const approval = a as ApprovalRecord;
  seen.add(approval.id);
  await perms.resolveApproval(approval.id, { status });
  expect(await live.resolved(approval, status)).toBe(true);
  return approval;
}

const textOf = async (id: string) =>
  ((await threads.getMessage(id))?.parts ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');

const send = (engineId: string, text: string, key: string) =>
  live.send('thr_1', { engineId, text, idempotency_key: key });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-eh1b-'));
  notes = join(dir, 'notes.txt');
  await writeFile(notes, 'the plan is to ship on Friday\n');
  threads = new MemoryThreadRepo();
  runs = new MemoryRunStore();
  events = new MemoryRunEventLog();
  perms = new MemoryPermissionStore();
  marked = [];
  located = {
    deepseek: { path: FAKE, cmd: process.execPath, prefix: [FAKE, 'resume', '', 'as=deepseek'] },
    opencode: { path: FAKE, cmd: process.execPath, prefix: [FAKE, 'echo', '', 'as=opencode'] },
  };
  build();
  await threads.createThread({
    id: 'thr_1',
    workspace_id: WS,
    title: 'An engine thread',
    notebook_id: 'nb_1',
    settings: { model: 'acp/deepseek' },
  });
});

afterEach(async () => {
  live.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('resume', () => {
  it('loads the earlier session when the engine declared it can, and sends no digest', async () => {
    const first = await send('deepseek', 'first question', 'key-r0000001');
    expect(await execute(first.run_id)).toEqual({ kind: 'done' });
    // The session that wrote the answer is saved on the thread, with the answer it ends at.
    expect((await threads.getThread('thr_1'))?.settings.acp_session).toEqual({
      engine_id: 'deepseek',
      session_id: 'sess_fake_1',
      cwd: dir,
      last_message_id: first.assistant_message_id,
    });
    live.stop(); // NVX Ancile restarted, or the engine was idle and closed
    const second = await send('deepseek', 'second', 'key-r0000002');
    expect((await runs.get(second.run_id))?.checkpoint).toMatchObject({ load: 'sess_fake_1' });
    expect(await execute(second.run_id)).toEqual({ kind: 'done' });
    const said = await textOf(second.assistant_message_id);
    expect(said).toContain('loaded=true');
    expect(said).toContain('digest=false');
    expect(said).toContain(`len=${'second'.length}`);
    // What the engine replayed while it loaded never reached the new answer.
    expect(said).not.toContain('AN OLD ANSWER');
    const evs = (await events.since(second.run_id, 0)) as RunEvent[];
    expect(evs.some((e) => e.type === 'activity' && /earlier session/.test(String(e.detail)))).toBe(true);
  });

  it('gives a digest when the engine did not declare it can load', async () => {
    (located.deepseek as Located).prefix = [FAKE, 'echo', '', 'as=deepseek'];
    const first = await send('deepseek', 'first question', 'key-r0000003');
    await execute(first.run_id);
    live.stop();
    const second = await send('deepseek', 'second', 'key-r0000004');
    await execute(second.run_id);
    const said = await textOf(second.assistant_message_id);
    expect(said).toContain('loaded=false');
    expect(said).toContain('digest=true');
  });

  it('does not load a session the thread has moved on from (another branch, another folder)', () => {
    const binding = { engine_id: 'deepseek', session_id: 's', cwd: '/a', last_message_id: 'm_old' };
    const path = [
      { id: 'm_new', role: 'assistant', parts: [{ type: 'text', text: 'x' }], model_id: 'acp/deepseek' },
    ] as never;
    expect(planStart({ engineId: 'deepseek', path, open: false, binding, cwd: '/a' }).kind).toBe('fresh');
    expect(
      planStart({
        engineId: 'deepseek',
        path,
        open: false,
        binding: { ...binding, last_message_id: 'm_new', cwd: '/b' },
        cwd: '/a',
      }).kind,
    ).toBe('fresh');
    expect(
      planStart({
        engineId: 'deepseek',
        path,
        open: false,
        binding: { ...binding, last_message_id: 'm_new' },
        cwd: '/a',
      }),
    ).toMatchObject({ kind: 'load', load: 's' });
    // An open session that wrote another answer (the person edited or branched) is left for a fresh one.
    expect(planStart({ engineId: 'deepseek', path, open: true, binding, cwd: '/a' }).kind).toBe('fresh');
    expect(
      planStart({
        engineId: 'deepseek',
        path,
        open: true,
        binding: { ...binding, last_message_id: 'm_new' },
        cwd: '/a',
      }).kind,
    ).toBe('continue');
  });
});

describe('switching engine mid-thread', () => {
  it('hands over the recent turns, the sources and a summary, and marks the seam', async () => {
    // Another model answered first.
    await threads.insertMessage({
      id: 'msg_u1',
      thread_id: 'thr_1',
      parent_id: null,
      role: 'user',
      parts: [{ type: 'text', text: 'When do we ship?' }],
      status: 'complete',
      trace_id: 't',
    });
    await threads.insertMessage({
      id: 'msg_a1',
      thread_id: 'thr_1',
      parent_id: 'msg_u1',
      role: 'assistant',
      parts: [{ type: 'text', text: 'On Friday.' }],
      status: 'complete',
      model_id: 'openai/gpt-5',
      trace_id: 't',
      provenance: { model_name: 'GPT-5' },
    });
    await threads.patchThread('thr_1', { active_head_id: 'msg_a1' });
    const sent = await send('opencode', 'Carry on, please', 'key-h0000001');
    const cp = (await runs.get(sent.run_id))?.checkpoint as Record<string, unknown>;
    expect(cp.handover).toEqual({
      from: 'openai/gpt-5',
      from_name: 'GPT-5',
      turns: 1,
      sources: 2,
      summary: 'paragraph',
      asks_again: true,
    });
    expect(String(cp.prefix)).toContain('You are taking over this conversation in NVX Ancile from GPT-5');
    expect(String(cp.prefix)).toContain('- Quarterly plan');
    expect(String(cp.prefix)).toContain('They are planning a Friday release.');
    expect(String(cp.prefix)).toContain('Person: When do we ship?');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    const said = await textOf(sent.assistant_message_id);
    expect(said).toContain('handover=true');
    expect(said).toContain('sources=true');
    expect(said).toContain('summary=true');
    // The seam: on the answer (drawn by the thread), and on the task state, the way HO2 marks one.
    expect((await threads.getMessage(sent.assistant_message_id))?.provenance?.handover).toMatchObject({
      from_name: 'GPT-5',
      asks_again: true,
    });
    expect(marked).toEqual([{ thread: 'thr_1', to: 'acp/opencode' }]);
    const evs = (await events.since(sent.run_id, 0)) as RunEvent[];
    expect(evs.some((e) => e.type === 'activity' && /took over from GPT-5/.test(String(e.detail)))).toBe(
      true,
    );
  });

  it('asks every question again after the switch: nothing the first engine was allowed carries over', async () => {
    (located.deepseek as Located).prefix = [FAKE, 'tools', notes, 'as=deepseek'];
    (located.opencode as Located).prefix = [FAKE, 'tools', notes, 'as=opencode'];
    const seen = new Set<string>();
    const a = await send('deepseek', 'Work', 'key-h0000002');
    const doneA = execute(a.run_id);
    const readA = await answerNext('approved', seen);
    const writeA = await answerNext('approved', seen);
    expect(await doneA).toEqual({ kind: 'done' });
    expect(readA.principal).toBe('agent:acp:deepseek');
    expect(writeA.principal).toBe('agent:acp:deepseek');

    // Switch from the model chip to another engine: the same requests are asked again, as that engine.
    const b = await send('opencode', 'Work', 'key-h0000003');
    const cpB = (await runs.get(b.run_id))?.checkpoint as { handover?: unknown } | undefined;
    expect(cpB?.handover).toBeTruthy();
    const doneB = execute(b.run_id);
    const readB = await answerNext('approved', seen);
    const writeB = await answerNext('denied', seen);
    expect(await doneB).toEqual({ kind: 'done' });
    expect(readB).toMatchObject({ action: 'fs.read', principal: 'agent:acp:opencode' });
    expect(writeB).toMatchObject({ action: 'fs.write', principal: 'agent:acp:opencode' });
    expect(readB.id).not.toBe(readA.id);
    expect(await textOf(b.assistant_message_id)).toContain('fs-write:refused');
  });

  it('is not a hand-over when the same engine answered last, and it keeps its session', async () => {
    (located.deepseek as Located).prefix = [FAKE, 'echo', '', 'as=deepseek'];
    const first = await send('deepseek', 'one', 'key-h0000004');
    await execute(first.run_id);
    const second = await send('deepseek', 'two', 'key-h0000005');
    const cp = (await runs.get(second.run_id))?.checkpoint as Record<string, unknown>;
    expect(cp.handover ?? null).toBeNull();
    expect(cp.prefix).toBeNull();
    expect(marked).toEqual([]);
  });
});
