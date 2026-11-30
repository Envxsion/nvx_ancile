/**
 * ------------------------------------------------------------------
 *  Title    |  CC5 item 4: an engine that cannot take the history
 *  Ref      |  CC5 · services/core/src/acp/live.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A thread moves from another model to an engine that
 *           |  starts a fresh session. It continues from a handoff
 *           |  pack built from Ancile's own thread, and the answer's
 *           |  seam says which pack. With nothing to write a pack
 *           |  from, it gets the summary it always did.
 *  How      |  The real AcpLive.send over a fake agent and memory
 *           |  stores (as test/acp/resume-handover.test.ts), with the
 *           |  real handoff service behind its summary hook.
 * ------------------------------------------------------------------
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TaskStateRow } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATALOGUE } from '../../src/acp/catalog';
import { AcpLive } from '../../src/acp/live';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import type { Located } from '../../src/claudecode/cli';
import { engineSummary } from '../../src/handoff/engine';
import { type HandoffDeps, HandoffService } from '../../src/handoff/service';
import { MemoryHandoffStore } from '../../src/handoff/store';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { emptyState } from '../../src/taskstate/fold';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { NO_REPO } from './support';

const FAKE = fileURLToPath(new URL('../acp/fake-agent.mjs', import.meta.url));
const WS = 'wsp_01TESTWORKSPACE000000000000';

let dir: string;
let threads: MemoryThreadRepo;
let runs: MemoryRunStore;
let live: AcpLive;
let store: MemoryHandoffStore;
let state: TaskStateRow | null;
let service: HandoffService;

const richState = (): TaskStateRow => ({
  run_id: 'run_1',
  thread_id: 'thr_1',
  notebook_id: 'nb_1',
  private: false,
  base_run_id: null,
  last_seq: 3,
  v: 1,
  rev: 3,
  updated_at: '2026-11-22T03:00:00.000Z',
  state: {
    ...emptyState(),
    goal: { text: 'Ship the release on Friday', source: 'person', trust: 'person' },
    decisions: [{ seq: 1, what: 'Cut the beta first', why: 'Nobody has run it' }],
    next: 'Tag the release candidate',
  },
});

async function seedGptAnswer() {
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
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-cc5-'));
  threads = new MemoryThreadRepo();
  runs = new MemoryRunStore();
  store = new MemoryHandoffStore();
  state = richState();
  let n = 0;
  const deps: HandoffDeps = {
    workspaceId: WS,
    store,
    taskRow: async () => state,
    thread: async (id) => {
      const t = await threads.getThread(id);
      return t ? { id: t.id, notebook_id: t.notebook_id ?? null, title: t.title } : null;
    },
    summarise: async () => null,
    keepsLocal: async () => false,
    repo: NO_REPO,
    now: () => new Date('2026-11-22T04:30:00.000Z'),
    newId: (p) => `${p}_e${++n}`,
    threads,
  };
  service = new HandoffService(deps);
  const registry = new EngineRegistry({
    state: new MemoryEngineState(),
    dir: join(dir, 'engines'),
    env: { PATH: '' },
    overrides: {
      opencode: {
        path: FAKE,
        cmd: process.execPath,
        prefix: [FAKE, 'echo', '', 'as=opencode'],
      } as Located,
    },
    spawn: async () => ({
      code: 0,
      stdout: `${CATALOGUE.find((d) => d.id === 'opencode')?.pin}\n`,
      stderr: '',
      timedOut: false,
    }),
    ttlMs: 0,
  });
  const events = new MemoryRunEventLog();
  const perms = new MemoryPermissionStore();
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
    sourcesFor: async () => [{ id: 'src_1', title: 'Quarterly plan' }],
    // The summary hook as main.ts wires it: a pack when there is one to write, else the thread's own summary.
    summaryFor: engineSummary(service, async () => ({
      level: 'paragraph',
      text: 'They plan a Friday release.',
    })),
  });
  await threads.createThread({
    id: 'thr_1',
    workspace_id: WS,
    title: 'Release work',
    notebook_id: 'nb_1',
    settings: { model: 'acp/opencode' },
  });
});

afterEach(async () => {
  live.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

/** The id of the pack a turn's seam names. */
const packIdOf = async (runId: string): Promise<string | undefined> =>
  ((await checkpointOf(runId)).handover?.pack as { id: string } | undefined)?.id;

/** The turn is over (as the worker would settle it), so the thread can take the next one. */
async function finish(runId: string) {
  const run = await runs.get(runId);
  if (run) await runs.save({ ...run, status: 'succeeded' }, { status: run.status });
}

const checkpointOf = async (runId: string) =>
  (await runs.get(runId))?.checkpoint as { prefix: string; handover: Record<string, unknown> | null };

describe('an engine that takes over from another model', () => {
  it('continues from a pack written from the thread, and the seam names it', async () => {
    await seedGptAnswer();
    const sent = await live.send('thr_1', {
      engineId: 'opencode',
      text: 'Carry on',
      idempotency_key: 'key-cc5-0001',
    });
    const cp = await checkpointOf(sent.run_id);
    const packs = await store.forThread('thr_1', WS);
    expect(packs).toHaveLength(1);
    expect(packs[0]?.trigger).toBe('engine_change');
    expect(packs[0]?.body.goal).toBe('Ship the release on Friday');
    // What the engine is given: the pack, the turns and the sources, as data.
    expect(cp.prefix).toContain('You are taking over this conversation in NVX Ancile from GPT-5');
    expect(cp.prefix).toContain('handoff pack');
    expect(cp.prefix).toContain('Goal: Ship the release on Friday');
    expect(cp.prefix).toContain('Cut the beta first (because Nobody has run it)');
    expect(cp.prefix).toContain('Next step: Tag the release candidate');
    expect(cp.prefix).toContain('Person: When do we ship?');
    expect(cp.prefix).toContain('- Quarterly plan');
    // It stands in the summary's place, not beside it.
    expect(cp.prefix).not.toContain('They plan a Friday release.');
    // The seam on the answer names the pack and when it was written.
    expect(cp.handover).toMatchObject({
      from_name: 'GPT-5',
      summary: 'pack',
      asks_again: true,
      pack: { id: packs[0]?.id, written_at: '2026-11-22T04:30:00.000Z' },
    });
    expect((await threads.getMessage(sent.assistant_message_id))?.provenance?.handover).toMatchObject({
      pack: { id: packs[0]?.id },
    });
  });

  it('uses the same pack again when nothing changed, and a new one when the work moved', async () => {
    await seedGptAnswer();
    const a = await live.send('thr_1', {
      engineId: 'opencode',
      text: 'one',
      idempotency_key: 'key-cc5-0002',
    });
    const first = (await checkpointOf(a.run_id)).handover?.pack as { id: string };
    await finish(a.run_id);
    // Back to another model, then to the engine again with the same state.
    await threads.insertMessage({
      id: 'msg_a2',
      thread_id: 'thr_1',
      parent_id: a.assistant_message_id,
      role: 'assistant',
      parts: [{ type: 'text', text: 'Still Friday.' }],
      status: 'complete',
      model_id: 'openai/gpt-5',
      trace_id: 't',
      provenance: { model_name: 'GPT-5' },
    });
    await threads.patchThread('thr_1', { active_head_id: 'msg_a2' });
    const b = await live.send('thr_1', {
      engineId: 'opencode',
      text: 'two',
      idempotency_key: 'key-cc5-0003',
    });
    expect(await packIdOf(b.run_id)).toBe(first.id);
    await finish(b.run_id);
    expect(await store.forThread('thr_1', WS)).toHaveLength(1);
    // The state moves: a new pack.
    state = { ...richState(), state: { ...richState().state, next: 'Write the release notes' } };
    await threads.insertMessage({
      id: 'msg_a3',
      thread_id: 'thr_1',
      parent_id: b.assistant_message_id,
      role: 'assistant',
      parts: [{ type: 'text', text: 'Notes next.' }],
      status: 'complete',
      model_id: 'openai/gpt-5',
      trace_id: 't',
      provenance: { model_name: 'GPT-5' },
    });
    await threads.patchThread('thr_1', { active_head_id: 'msg_a3' });
    const c = await live.send('thr_1', {
      engineId: 'opencode',
      text: 'three',
      idempotency_key: 'key-cc5-0004',
    });
    expect(await packIdOf(c.run_id)).not.toBe(first.id);
    expect(await store.forThread('thr_1', WS)).toHaveLength(2);
  });

  it('gets the summary it always did when there is nothing to write a pack from', async () => {
    state = null;
    await seedGptAnswer();
    const sent = await live.send('thr_1', {
      engineId: 'opencode',
      text: 'Carry on',
      idempotency_key: 'key-cc5-0005',
    });
    const cp = await checkpointOf(sent.run_id);
    expect(cp.handover).toEqual({
      from: 'openai/gpt-5',
      from_name: 'GPT-5',
      turns: 1,
      sources: 1,
      summary: 'paragraph',
      asks_again: true,
    });
    expect(cp.prefix).toContain('They plan a Friday release.');
    expect(await store.forThread('thr_1', WS)).toHaveLength(0);
  });
});
