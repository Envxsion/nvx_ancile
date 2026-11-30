/**
 * ------------------------------------------------------------------
 *  Title    |  A Codex thread against the fake app-server (EH1d)
 *  Ref      |  test/native/fake-codex.mjs · EH1c's codex.test.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The set-up EH1c's Codex tests use, shared: memory
 *           |  stores, the registry pointed at the fake, AcpLive with
 *           |  a gate of the test's choosing, and the helpers that run
 *           |  a turn and answer an approval.
 *  How      |  `codexHarness(opts)` builds it in a fresh folder; the
 *           |  scenario is the fake's first argument, then the target
 *           |  path and Codex's home folder.
 *  Note     |  No Codex is installed, started or signed in; nothing is
 *           |  fetched or spent.
 * ------------------------------------------------------------------
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RunEvent } from '@nvx/contracts';
import type { EngineKeySource } from '../../src/acp/engine-key';
import { AcpLive, type AcpLiveDeps } from '../../src/acp/live';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import type { Located } from '../../src/claudecode/cli';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate, type Gate } from '../../src/permissions/gate';
import { type ApprovalRecord, MemoryPermissionStore } from '../../src/permissions/store';
import type { RunContext, RunOutcome } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';

export const FAKE_CODEX = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url));
export const WS = 'wsp_01TESTWORKSPACE000000000000';

export interface CodexHarness {
  dir: string;
  home: string;
  threads: MemoryThreadRepo;
  runs: MemoryRunStore;
  events: MemoryRunEventLog;
  perms: MemoryPermissionStore;
  registry: EngineRegistry;
  live: AcpLive;
  located: Located;
  scenario(name: string, target?: string): void;
  send(text: string, key: string): ReturnType<AcpLive['send']>;
  execute(runId: string, signal?: AbortSignal): Promise<RunOutcome>;
  answer(status: 'approved' | 'denied'): Promise<ApprovalRecord>;
  evs(runId: string): Promise<RunEvent[]>;
  textOf(messageId: string): Promise<string>;
  close(): Promise<void>;
}

export const until = async (pred: () => boolean | Promise<boolean>, ms = 8_000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await pred()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('condition never held');
};

export async function codexHarness(
  opts: {
    gateFor?: (perms: MemoryPermissionStore, root: string) => Gate;
    live?: Partial<AcpLiveDeps>;
    /** More programs the registry finds by engine id (the codex-acp bridge). */
    overrides?: Record<string, Located>;
    /** GH1d: the saved keys "Use my stored key for this tool" can hand an engine. */
    keys?: EngineKeySource;
  } = {},
): Promise<CodexHarness> {
  const dir = await mkdtemp(join(tmpdir(), 'ancile-codex-'));
  const home = join(dir, '.codex-home');
  const threads = new MemoryThreadRepo();
  const runs = new MemoryRunStore();
  const events = new MemoryRunEventLog();
  const perms = new MemoryPermissionStore();
  const located: Located = {
    path: FAKE_CODEX,
    cmd: process.execPath,
    prefix: [FAKE_CODEX, 'chat', dir, home],
  };
  const registry = new EngineRegistry({
    state: new MemoryEngineState(),
    dir: join(dir, 'engines'),
    overrides: { codex: located, ...opts.overrides },
    spawn: async () => ({ code: 0, stdout: 'codex-cli 0.167.0\n', stderr: '', timedOut: false }),
    ttlMs: 0,
    ...(opts.keys && { keys: opts.keys }),
  });
  await registry.acceptTerms('codex');
  const live = new AcpLive({
    workspaceId: WS,
    userId: 'usr_1',
    registry,
    threads,
    runs,
    events,
    worker: { kick: () => undefined },
    permissions: perms,
    gateFor: (root) =>
      opts.gateFor?.(perms, root) ??
      createGate({ policy: new BuiltinPolicy(), store: perms, workspaceRoot: root }),
    folderFor: async () => dir,
    stopGraceMs: 1_500,
    idleCloseMs: 60_000,
    ...opts.live,
  });
  await threads.createThread({
    id: 'thr_1',
    workspace_id: WS,
    title: 'A Codex thread',
    notebook_id: null,
    settings: { model: 'acp/codex' },
  });
  const h: CodexHarness = {
    dir,
    home,
    threads,
    runs,
    events,
    perms,
    registry,
    live,
    located,
    scenario(name, target = dir) {
      located.prefix = [FAKE_CODEX, name, target, home];
    },
    send: (text, key) => live.send('thr_1', { engineId: 'codex', text, idempotency_key: key }),
    async execute(runId, signal = new AbortController().signal) {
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
    },
    async answer(status) {
      let a: ApprovalRecord | undefined;
      await until(async () => {
        a = (await perms.pendingApprovals()).find((x) => x.principal === 'agent:acp:codex');
        return !!a;
      });
      const approval = a as ApprovalRecord;
      await perms.resolveApproval(approval.id, { status });
      await live.resolved(approval, status);
      return approval;
    },
    evs: (runId) => events.since(runId, 0) as Promise<RunEvent[]>,
    async textOf(id) {
      return ((await threads.getMessage(id))?.parts ?? [])
        .flatMap((p) => (p.type === 'text' ? [p.text] : []))
        .join('');
    },
    async close() {
      live.stop();
      await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    },
  };
  return h;
}
