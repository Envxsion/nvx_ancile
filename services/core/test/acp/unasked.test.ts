/**
 * EH1d: Gemini CLI (and every engine over ACP) decides first by its own rules and asks only when they say ask, so a
 * read or a command its rules allow never reaches session/request_permission. Ancile checks each such call from the
 * engine's own tool_call updates, in every tier: one the gate would allow is recorded and settled; one it would not
 * stops the turn. And every ACP engine is answered "allow once" or a reject, never "allow always". Against the fake
 * agent (fake-agent.mjs); no engine runs.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RunEvent } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GEMINI } from '../../src/acp/catalog';
import { AcpLive } from '../../src/acp/live';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import type { Located } from '../../src/claudecode/cli';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import type { RunContext, RunOutcome } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';

const FAKE = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));
const WS = 'wsp_01TESTWORKSPACE000000000000';

let dir: string;
let outside: string;
let threads: MemoryThreadRepo;
let runs: MemoryRunStore;
let events: MemoryRunEventLog;
let perms: MemoryPermissionStore;
let live: AcpLive;
let located: Located;
let preset = 'balanced';

function build() {
  const registry = new EngineRegistry({
    state: new MemoryEngineState(),
    dir: join(dir, 'engines'),
    overrides: { gemini: located },
    spawn: async () => ({ code: 0, stdout: `${GEMINI.pin}\n`, stderr: '', timedOut: false }),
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
    gateFor: (root) =>
      createGate({
        policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax(preset), true),
        store: perms,
        workspaceRoot: root,
      }),
    folderFor: async () => dir,
    stopGraceMs: 300,
    idleCloseMs: 60_000,
    unaskedStartGraceMs: 150,
  });
  return registry;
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
  return live.handler().execute(ctx);
}

/** A path with forward slashes, so `cat <path>` reads as the path it is (a backslash is a shell escape). */
const fwd = (p: string) => p.split('\\').join('/');

const evs = (runId: string) => events.since(runId, 0) as Promise<RunEvent[]>;
const textOf = async (id: string) =>
  ((await threads.getMessage(id))?.parts ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-unasked-'));
  outside = join(await mkdtemp(join(tmpdir(), 'ancile-unasked-out-')), 'private.txt');
  await writeFile(outside, 'not for the engine\n');
  await writeFile(join(dir, 'notes.txt'), 'ours\n');
  threads = new MemoryThreadRepo();
  runs = new MemoryRunStore();
  events = new MemoryRunEventLog();
  perms = new MemoryPermissionStore();
  // A path that climbs out of the folder. (An absolute Windows path is not used: on Windows SC5's read-only list
  // takes `C:/…` for a path inside the project, a fault in permissions/, not this row's.)
  located = {
    path: FAKE,
    cmd: process.execPath,
    prefix: [FAKE, 'unasked', fwd(relative(dir, outside))],
  };
  await threads.createThread({
    id: 'thr_1',
    workspace_id: WS,
    title: 'A Gemini thread',
    notebook_id: null,
    settings: { model: 'acp/gemini' },
  });
});

afterEach(async () => {
  live.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

async function sendGemini(key: string) {
  const registry = build();
  // Use anyway (its Google login is against Google's terms): the fake has no key either way.
  await registry.acceptTerms('gemini');
  return live.send('thr_1', { engineId: 'gemini', text: 'Look around', idempotency_key: key });
}

describe('what Gemini runs by its own rules, unasked', () => {
  for (const tier of ['careful', 'balanced', 'auto'])
    it(`is checked by the gate in the ${tier} preset: the read it allows is recorded, the command outside stops the turn`, async () => {
      preset = tier;
      const sent = await sendGemini(`key-un-${tier}`);
      expect(await execute(sent.run_id)).toEqual({ kind: 'cancelled' });
      const all = await evs(sent.run_id);
      expect(all.some((e) => e.type === 'warning' && e.code === 'engine.ran_unasked')).toBe(true);
      expect(await textOf(sent.assistant_message_id)).not.toContain('not stopped');
      // The read its own rules allowed was recorded by the gate and settled (allowed), as Gemini's.
      const decided = await perms.listDecisions();
      expect(
        decided.some(
          (d) => d.principal === 'agent:acp:gemini' && d.action === 'fs.read' && d.outcome !== 'denied',
        ),
      ).toBe(true);
      // Nothing was approved on the way: the check only asks the gate.
      expect(await perms.pendingApprovals()).toHaveLength(0);
    });

  it('a read inside the folder alone goes on', async () => {
    located.prefix = [FAKE, 'unasked', 'notes.txt'];
    preset = 'balanced';
    const sent = await sendGemini('key-un-inside');
    // `cat <inside>` is a command: in Balanced a read-only command inside the project needs nobody (SC5).
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    expect(await textOf(sent.assistant_message_id)).toBe('not stopped');
  });
});

describe('what it runs unasked is acted on as the call starts (EH1f)', () => {
  const seen = () => readFile(join(dir, 'seen.txt'), 'utf8').catch(() => '');

  it('stops an engine’s own command before it finishes, not after', async () => {
    preset = 'balanced';
    located.prefix = [FAKE, 'start:execute:2500', fwd(relative(dir, outside))];
    const sent = await sendGemini('key-start-run');
    const began = Date.now();
    expect(await execute(sent.run_id)).toEqual({ kind: 'cancelled' });
    // The engine was cancelled while its command was still running (it would have run 2.5 s).
    expect(await seen()).toBe('stopped');
    expect(Date.now() - began).toBeLessThan(2400);
    expect(
      (await evs(sent.run_id)).some((e) => e.type === 'warning' && e.code === 'engine.ran_unasked'),
    ).toBe(true);
  });

  it('stops a call that is not a file or a command at once (a fetch the gate would ask about)', async () => {
    preset = 'balanced';
    located.prefix = [FAKE, 'start:fetch:2500', 'https://unlisted-host.example/secret'];
    const sent = await sendGemini('key-start-fetch');
    expect(await execute(sent.run_id)).toEqual({ kind: 'cancelled' });
    expect(await seen()).toBe('stopped');
    expect(
      (await evs(sent.run_id)).some((e) => e.type === 'warning' && e.code === 'engine.ran_unasked'),
    ).toBe(true);
  });

  it('a command the gate allows unasked is left to run', async () => {
    preset = 'balanced';
    located.prefix = [FAKE, 'start:execute:400', 'notes.txt'];
    const sent = await sendGemini('key-start-ok');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    expect(await seen()).toBe('finished');
  });

  it('a read the engine takes through NVX Ancile keeps the finish timing: it runs to its end, then the turn stops', async () => {
    preset = 'balanced';
    located.prefix = [FAKE, 'start:read:700', outside];
    const sent = await sendGemini('key-start-read');
    expect(await execute(sent.run_id)).toEqual({ kind: 'cancelled' });
    // Not stopped while the read ran; stopped when it finished and the gate would not have let it through.
    expect(await seen()).toBe('finished');
    expect(
      (await evs(sent.run_id)).some((e) => e.type === 'warning' && e.code === 'engine.ran_unasked'),
    ).toBe(true);
    expect(await textOf(sent.assistant_message_id)).not.toContain('not stopped');
  });
});

describe('the only allow an ACP engine is ever told', () => {
  it('is "allow once": offered only "allow always", NVX Ancile rejects even after a yes', async () => {
    located.prefix = [FAKE, 'always', join(dir, 'notes.txt')];
    const sent = await sendGemini('key-un-always');
    const done = execute(sent.run_id);
    // Gemini's ask is its own stricter rule: the person is asked, and says yes.
    let a: Awaited<ReturnType<typeof perms.pendingApprovals>>[number] | undefined;
    for (let i = 0; i < 400 && !a; i++) {
      a = (await perms.pendingApprovals())[0];
      if (!a) await new Promise((r) => setTimeout(r, 10));
    }
    expect(a).toBeTruthy();
    await perms.resolveApproval((a as { id: string }).id, { status: 'approved' });
    await live.resolved(a as never, 'approved');
    expect(await done).toEqual({ kind: 'done' });
    expect(await textOf(sent.assistant_message_id)).toBe('answer:no');
  });
});
