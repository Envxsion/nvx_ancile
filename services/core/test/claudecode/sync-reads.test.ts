/**
 * What a sync reads of a thread (MEM1, 24 Nov): a long chat is synced on every background pass, so a pass must not
 * load every message of the thread (tool results and all) unless it has to. Against a fake bridge and the memory
 * stores; no Claude Code, no network.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BridgeClient } from '../../src/claudecode/bridge';
import { ClaudeCli } from '../../src/claudecode/cli';
import { ClaudeInstaller } from '../../src/claudecode/install';
import { ClaudeCodeService } from '../../src/claudecode/service';
import { MemoryClaudeCodeStore } from '../../src/claudecode/store';
import { ClaudeVerifier } from '../../src/claudecode/verify';
import type { EventBus } from '../../src/events/bus';
import { MemoryNotebookRepo } from '../../src/notebooks/repo';
import { MemorySettings } from '../../src/settings';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { assistant, type FakeWorld, fakeLauncher, info, toolResult, user, world } from './fake-bridge';

const WS = 'wsp_01TESTWORKSPACE000000000000';

class Bus implements EventBus {
  async publish() {}
  subscribe() {
    return () => undefined;
  }
}

let w: FakeWorld;
let launcher: ReturnType<typeof fakeLauncher>;
let bridge: BridgeClient;
let threads: MemoryThreadRepo;
let svc: ClaudeCodeService;
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-cc-'));
  w = world();
  launcher = fakeLauncher(w);
  bridge = new BridgeClient({ launch: launcher, idleMs: 60_000 });
  threads = new MemoryThreadRepo();
  svc = new ClaudeCodeService({
    workspaceId: WS,
    settings: new MemorySettings(),
    bus: new Bus(),
    threads,
    notebooks: new MemoryNotebookRepo(),
    store: new MemoryClaudeCodeStore(threads, 'win32'),
    source: bridge,
    cli: new ClaudeCli({
      locate: () => ({ path: 'claude', cmd: 'claude', prefix: [] }),
      spawn: async (_c, args) =>
        args[0] === '--version'
          ? { code: 0, stdout: '2.1.286 (Claude Code)', stderr: '', timedOut: false }
          : {
              code: 0,
              stdout: JSON.stringify({ loggedIn: true, projectsDirectory: dir }),
              stderr: '',
              timedOut: false,
            },
    }),
    installer: new ClaudeInstaller({ found: () => true }),
    verifier: new ClaudeVerifier({ manifest: async () => ({}) }),
    platform: 'win32',
    pathExists: (p) => !p.includes('gone'),
    auto: { startDelayMs: 0, debounceMs: 50, pauseMs: 0 },
  });
});

afterEach(async () => {
  svc.stop();
  bridge.stop();
  await launcher.close();
  await rm(dir, { recursive: true, force: true });
});

/** Counts reads of a whole thread (the memory store's own mirror reads it once per sync). */
function countLoads() {
  const whole = threads.messages.bind(threads);
  const seen = { loads: 0 };
  threads.messages = async (threadId: string) => {
    seen.loads++;
    return whole(threadId);
  };
  return { seen, restore: () => (threads.messages = whole) };
}

describe('what a sync reads of a thread', () => {
  it('does not load every message of a long thread to take in a new prompt', async () => {
    // Each sync that met a new prompt read the thread whole to look for a live turn's answer.
    const chain = [user('u1', 'Fix the login bug'), assistant('a1', [{ type: 'text', text: 'Fixed.' }])];
    w.sessions.set('s1', { info: info('s1'), chain });
    const r = await svc.importSessions({ session_ids: ['s1'] });
    const id = r.imported[0]?.thread_id as string;
    chain.push(user('u2', 'Now add a test'), assistant('a2', [{ type: 'text', text: 'Added.' }]));
    const { seen } = countLoads();
    const again = await svc.importSessions({ session_ids: ['s1'] });
    expect(seen.loads).toBeLessThanOrEqual(1);
    expect(again.imported[0]).toMatchObject({ thread_id: id, added: 2 });
  });

  it('does not load every message of the thread again while its subagents have not changed', async () => {
    // Each sync of a session with subagents read the thread whole to see what was attached.
    const chain = [
      user('u1', 'Research it'),
      assistant('a1', [
        { type: 'tool_use', id: 'task1', name: 'Task', input: { description: 'Find the docs' } },
      ]),
      toolResult('r1', 'task1', 'Found them'),
    ];
    const sub = [
      { ...user('su1', 'Look'), parent_tool_use_id: 'task1' },
      { ...assistant('sa1', [{ type: 'text', text: 'Reading docs' }]), parent_tool_use_id: 'task1' },
    ];
    w.sessions.set('s1', { info: info('s1'), chain, subagents: { ag1: sub } });
    const first = await svc.importSessions({ session_ids: ['s1'] });
    const id = first.imported[0]?.thread_id as string;
    const { seen, restore } = countLoads();
    await svc.importSessions({ session_ids: ['s1'] });
    // The memory store's own mirror reads the thread once; nothing else may.
    expect(seen.loads).toBeLessThanOrEqual(1);
    // A subagent that grew is still attached.
    sub.push({ ...assistant('sa2', [{ type: 'text', text: 'More' }]), parent_tool_use_id: 'task1' });
    await svc.importSessions({ session_ids: ['s1'] });
    restore();
    const host = (await threads.messages(id))[1];
    const digests = (host?.provenance.claude_code as { subagent: { count: number }[] } | undefined)?.subagent;
    expect(digests?.[0]?.count).toBe(3);
  });
});
