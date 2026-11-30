/**
 * ------------------------------------------------------------------
 *  Title    |  Stop everything and the terminal
 *  Ref      |  WS2 (decided 8) · runs/stop-all.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Stop everything stops the agent tabs' processes, counts
 *           |  them, and leaves Your shell running: the result says so,
 *           |  and the shell still takes typing afterwards.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { StopAll } from '../../src/runs/stop-all';
import { TerminalManager } from '../../src/terminal/manager';
import { gateIn } from '../redteam/harness';
import { FakeHelper } from './fake-helper';

async function setup() {
  const helper = new FakeHelper();
  const gate = await gateIn('balanced');
  const terminals = new TerminalManager({
    helper,
    gateFor: () => gate,
    folderFor: async () => null,
    dataDir: '/d',
    identity: { userId: 'u', workspaceId: 'w' },
    platform: 'linux',
    env: { SHELL: '/bin/sh' },
    home: () => '/h',
    isDir: () => true,
    writeFiles: false,
  });
  const stopAll = new StopAll({
    runs: { allActive: async () => [], get: async () => undefined },
    worker: { cancel: async () => null },
    terminals,
    graceMs: 50,
    retryMs: 1_000_000,
  });
  return { helper, terminals, stopAll };
}

describe('Stop everything and the terminal', () => {
  it('counts agent tabs in the preview and stops them, and says Your shell kept running', async () => {
    const { helper, terminals, stopAll } = await setup();
    const shell = await terminals.openShell({});
    let killed = 0;
    terminals.agentTab({ runId: 'run_1', title: 'Haiku, run 0001', stop: () => killed++ });
    expect((await stopAll.preview()).items).toContainEqual({ kind: 'terminal', count: 1 });
    const r = await stopAll.stopAll({ via: 'browser' });
    expect(r.stopped).toContainEqual({ kind: 'terminal', count: 1 });
    expect(r.your_shell_kept_running).toBe(true);
    expect(killed).toBe(1);
    expect(helper.closed).toEqual([]);
    expect(terminals.get(shell.id)?.state).toBe('running');
    terminals.input(shell.id, 'echo alive\r');
    expect(helper.typed).toHaveLength(1);
  });

  it('does not claim a shell was kept when none was open', async () => {
    const { stopAll } = await setup();
    const r = await stopAll.stopAll({ via: 'browser' });
    expect(r.your_shell_kept_running).toBeUndefined();
  });
});
