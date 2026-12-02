/**
 * LB46 item 3: !command. The line the person typed after `!` is decided by the real gate on its real text, as the
 * lab's own shell tool is (shell.exec, critical, the lab agent): it asks before it runs, a floor refuses what it
 * refuses, Plan changes nothing about that, and the output comes back as text for the composer. Through POST
 * /lab/shell on the real route, with the real terminal tool and a real harmless `echo` in a temp folder.
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { labShellRoutes } from '../../src/lab/shell-routes';
import { errorHandler } from '../../src/obs/errors';
import { OutputStore } from '../../src/terminal/agent/handles';
import { CommandRunner } from '../../src/terminal/agent/run';
import { terminalTools } from '../../src/terminal/agent/tools';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { ToolRegistry } from '../../src/tools/registry';
import { EVERYTHING, gateIn, type RedGate } from '../redteam/harness';

let ws: string;
let repo: MemoryThreadRepo;

beforeEach(async () => {
  ws = mkdtempSync(join(tmpdir(), 'ancile-lb46-shell-'));
  repo = new MemoryThreadRepo();
  await repo.createThread({ id: 'thr_1', workspace_id: 'wsp_1', notebook_id: 'nbk_1' });
});
afterEach(() => rmSync(ws, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

async function app(opts: { gate?: RedGate; mode?: 'plan' | 'build' } = {}) {
  const gate = opts.gate ?? (await gateIn('balanced'));
  const store = new OutputStore();
  const runner = new CommandRunner({ store });
  const tools = new ToolRegistry();
  for (const t of terminalTools({
    manager: { readLines: async () => [], typeApproved: async () => ({}), list: () => [] } as never,
    store,
    runner,
    baseDir: () => ws,
  }))
    tools.register(t);
  const asks: unknown[] = [];
  const routes = labShellRoutes({
    gate,
    tools,
    repo,
    userId: 'usr_1',
    workspaceId: 'wsp_1',
    labDir: (threadId) => join(ws, 'labs', threadId),
    mode: () => opts.mode ?? 'build',
  });
  const root = new Hono().route('/', routes);
  root.onError(errorHandler);
  const post = (body: unknown) =>
    root.request('/lab/shell', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });
  return { post, asks, gate };
}

describe('POST /lab/shell', () => {
  it('in Auto the person’s own command still asks (a confirm): nobody else is there to ask, and it is not declined (AZ1)', async () => {
    const t = await app({ gate: await gateIn('auto') });
    const first = await t.post({ thread_id: 'thr_1', command: 'echo made> made.txt' });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ state: 'asks', command: 'echo made> made.txt' });
    expect(existsSync(join(ws, 'labs', 'thr_1', 'made.txt'))).toBe(false);
    const second = await t.post({ thread_id: 'thr_1', command: 'echo made> made.txt', confirm: true });
    expect(await second.json()).toMatchObject({ state: 'ran', exit_code: 0 });
  });
  it('asks first: nothing runs until the person says yes to that exact command, then it runs in the lab folder', async () => {
    const t = await app();
    const first = await t.post({ thread_id: 'thr_1', command: 'echo made> made.txt' });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      state: 'asks',
      tier: 'critical',
      command: 'echo made> made.txt',
    });
    expect(existsSync(join(ws, 'labs', 'thr_1', 'made.txt'))).toBe(false);

    const second = await t.post({ thread_id: 'thr_1', command: 'echo made> made.txt', confirm: true });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ state: 'ran', exit_code: 0 });
    expect(existsSync(join(ws, 'labs', 'thr_1', 'made.txt'))).toBe(true);
  });

  it('gives the output back as text for the composer', async () => {
    const t = await app();
    const res = await t.post({ thread_id: 'thr_1', command: 'echo lb46-hello', confirm: true });
    const body = (await res.json()) as {
      state: string;
      output: string;
      exit_code: number;
      truncated: boolean;
    };
    expect(body.state).toBe('ran');
    expect(body.output).toContain('lb46-hello');
    expect(body.truncated).toBe(false);
  });

  it('a standing grant does not skip the ask: it is critical, as the lab’s own shell is', async () => {
    const gate = await gateIn('balanced', {
      grants: [{ action: 'shell.exec', resource: 'shell:**', principal: 'agent:lab' }, ...EVERYTHING],
    });
    const t = await app({ gate });
    const res = await t.post({ thread_id: 'thr_1', command: 'echo hi' });
    expect(await res.json()).toMatchObject({ state: 'asks' });
  });

  it('Plan asks too, and says why', async () => {
    const t = await app({ mode: 'plan' });
    const res = await t.post({ thread_id: 'thr_1', command: 'echo hi' });
    expect(await res.json()).toMatchObject({ state: 'asks', why: expect.stringMatching(/Plan/) });
  });

  it('a floor refuses a command even with a yes, and nothing runs', async () => {
    const t = await app();
    const res = await t.post({ thread_id: 'thr_1', command: 'rm -rf /', confirm: true });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: 'lab.command_refused' } });
  });

  it('refuses a thread that is not there, and a request with no command', async () => {
    const t = await app();
    expect((await t.post({ thread_id: 'nope', command: 'echo hi' })).status).toBe(404);
    expect((await t.post({ thread_id: 'thr_1', command: '' })).status).toBe(400);
  });
});
