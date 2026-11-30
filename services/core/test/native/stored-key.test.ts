/**
 * GH1d: "Use my stored key for this tool" for the native engines. Codex's own app-server process gets the OpenAI key
 * the person chose, under the name its catalogue entry declares, and nothing when none is chosen; Copilot's SDK gets a
 * chosen GitHub token through the SDK's own option, never a variable, and its own login when none is chosen. Made-up
 * keys only; no Codex, Copilot or SDK runs against anything real.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COPILOT } from '../../src/acp/catalog';
import { engineEnv, type SpawnSpec, spawnEngine } from '../../src/acp/client';
import type { EngineKeySource } from '../../src/acp/engine-key';
import { AcpLive } from '../../src/acp/live';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import type { Located } from '../../src/claudecode/cli';
import { CopilotSdkConnection, type CopilotSdkFactory, realCopilotSdk } from '../../src/native/copilot-sdk';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import type { RunContext } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { codexHarness } from './harness';

const OPENAI = 'sk-made-up-openai-key-for-the-test';
const GITHUB = 'github_pat_made_up_for_the_test';
const FAKE_AGENT = fileURLToPath(new URL('../acp/fake-agent.mjs', import.meta.url));
const WS = 'wsp_01TESTWORKSPACE000000000000';

const keys: EngineKeySource = {
  saved: async () => [
    { id: 'openai', name: 'OpenAI' },
    { id: 'github', name: 'GitHub' },
  ],
  nameOf: (id) => (id === 'openai' ? 'OpenAI' : id === 'github' ? 'GitHub' : id),
  value: async (id) => (id === 'openai' ? OPENAI : id === 'github' ? GITHUB : undefined),
};

describe('Codex', () => {
  const shell = process.env.OPENAI_API_KEY;
  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'shell-openai-made-up';
  });
  afterEach(() => {
    if (shell === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = shell;
  });

  async function run(choose: boolean) {
    const spawned: SpawnSpec[] = [];
    const h = await codexHarness({
      keys,
      live: {
        clientOptions: {
          spawn: (spec) => {
            spawned.push(spec);
            return spawnEngine(spec);
          },
        },
      },
    });
    try {
      if (choose) await h.registry.setStoredKey('codex', 'openai');
      const sent = await h.send('hello', 'key-stored01');
      await h.execute(sent.run_id);
    } finally {
      await h.close();
    }
    return spawned;
  }

  it('starts its app-server with no key by default, even with OPENAI_API_KEY in Core’s own shell', async () => {
    const spawned = await run(false);
    expect(spawned.length).toBeGreaterThan(0);
    for (const s of spawned) {
      expect(Object.keys(s.env ?? {})).not.toContain('OPENAI_API_KEY');
      expect(Object.keys(engineEnv(process.env, s.env)).filter((n) => /KEY|TOKEN/i.test(n))).toEqual([]);
    }
  });

  it('starts its app-server with exactly the chosen key, under the name its catalogue entry declares', async () => {
    const spawned = await run(true);
    expect(spawned.length).toBeGreaterThan(0);
    for (const s of spawned) {
      expect(s.env).toEqual({ OPENAI_API_KEY: OPENAI });
      expect(Object.keys(engineEnv(process.env, s.env)).filter((n) => /KEY|TOKEN/i.test(n))).toEqual([
        'OPENAI_API_KEY',
      ]);
    }
  });
});

describe('Copilot through the SDK', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ancile-copilot-key-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });

  async function start(choose: boolean) {
    const options: Parameters<CopilotSdkFactory>[0][] = [];
    const factory: CopilotSdkFactory = async (o) => {
      options.push(o);
      return {
        start: async () => undefined,
        stop: async () => [],
        listModels: async () => [],
        getQuota: async () => ({}),
        // The turn stops here: this test reads only what the SDK's client was started with.
        createSession: async () => {
          throw new Error('no session in this test');
        },
        resumeSession: async () => {
          throw new Error('no session in this test');
        },
      };
    };
    const located: Located = { path: FAKE_AGENT, cmd: process.execPath, prefix: [FAKE_AGENT, 'chat'] };
    const registry = new EngineRegistry({
      state: new MemoryEngineState(),
      dir: join(dir, 'engines'),
      overrides: { copilot: located },
      spawn: async () => ({ code: 0, stdout: `${COPILOT.pin}\n`, stderr: '', timedOut: false }),
      ttlMs: 0,
      keys,
    });
    if (choose) await registry.setStoredKey('copilot', 'github');
    const threads = new MemoryThreadRepo();
    const runs = new MemoryRunStore();
    const events = new MemoryRunEventLog();
    const perms = new MemoryPermissionStore();
    const live = new AcpLive({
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
      stopGraceMs: 200,
      idleCloseMs: 60_000,
      copilotSdk: factory,
    });
    await threads.createThread({
      id: 'thr_1',
      workspace_id: WS,
      title: 'A Copilot thread',
      notebook_id: null,
      settings: { model: 'acp/copilot' },
    });
    const sent = await live.send('thr_1', {
      engineId: 'copilot',
      text: 'hi',
      idempotency_key: 'key-stored02',
    });
    const run = (await runs.get(sent.run_id)) as NonNullable<Awaited<ReturnType<typeof runs.get>>>;
    const ctx: RunContext = {
      run,
      events,
      signal: new AbortController().signal,
      checkpoint: async () => undefined,
      once: async (_seq, _kind, _input, effect) => effect(),
    };
    await live.handler().execute(ctx);
    live.stop();
    return options;
  }

  it('is given no token by default: the SDK uses the login Copilot already holds', async () => {
    const options = await start(false);
    expect(options).toHaveLength(1);
    expect(options[0]).not.toHaveProperty('gitHubToken');
    expect(JSON.stringify(options)).not.toContain(GITHUB);
  });

  it('is given the chosen GitHub token through the SDK’s own option, and no variable carries it', async () => {
    const options = await start(true);
    expect(options).toHaveLength(1);
    expect(options[0]?.gitHubToken).toBe(GITHUB);
    expect(JSON.stringify(options[0]?.env ?? {})).not.toContain(GITHUB);
  });

  it('the connection passes a token to the factory only when it was given one', async () => {
    const seen: Parameters<CopilotSdkFactory>[0][] = [];
    const factory: CopilotSdkFactory = async (o) => {
      seen.push(o);
      return {
        start: async () => undefined,
        stop: async () => [],
        listModels: async () => [],
        getQuota: async () => ({}),
        createSession: async () => {
          throw new Error('unused');
        },
        resumeSession: async () => {
          throw new Error('unused');
        },
      };
    };
    const host = {} as never;
    const caps = COPILOT.capabilities;
    await CopilotSdkConnection.start({ cwd: dir }, host, caps, 'Copilot', { factory });
    await CopilotSdkConnection.start({ cwd: dir, gitHubToken: GITHUB }, host, caps, 'Copilot', { factory });
    expect(seen[0]).not.toHaveProperty('gitHubToken');
    expect(seen[1]?.gitHubToken).toBe(GITHUB);
  });
});

describe('the real SDK client', () => {
  // The SDK's client is replaced by one that records how it was made; nothing starts.
  const made: Record<string, unknown>[] = [];
  beforeEach(() => {
    made.length = 0;
    vi.doMock('@github/copilot-sdk', () => ({
      CopilotClient: class {
        constructor(o: Record<string, unknown>) {
          made.push(o);
        }
        start() {}
        stop() {}
      },
    }));
  });
  afterEach(() => {
    vi.doUnmock('@github/copilot-sdk');
  });

  it('uses the stored login by default, and only the chosen token (not the login) when one is chosen', async () => {
    await realCopilotSdk({ cwd: '/w', env: {} });
    await realCopilotSdk({ cwd: '/w', env: {}, gitHubToken: GITHUB });
    expect(made[0]).toMatchObject({ useLoggedInUser: true });
    expect(made[0]).not.toHaveProperty('gitHubToken');
    expect(made[1]).toMatchObject({ gitHubToken: GITHUB, useLoggedInUser: false });
  });
});
