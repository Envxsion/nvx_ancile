/**
 * ------------------------------------------------------------------
 *  Title    |  GH1a (A1): what cmd.exe really runs, beside the gate's verdict
 *  Ref      |  spec GH1 · FB-review-16nov P1, T1, T2, T3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Runs on Windows only (skipped elsewhere). For each of the
 *           |  review's cases, the real runner (the same spawn the agent
 *           |  gets) runs harmless echo lines in a temp folder, proving
 *           |  cmd.exe ran a second command, and the real gate, told the
 *           |  runner's grammar, asks. For an ordinary command the output
 *           |  is exactly what the reader saw.
 *  Note     |  Only `echo` lines run. The second command in each case is
 *           |  an echo of SECOND-RAN, never a program.
 * ------------------------------------------------------------------
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runnerGrammar } from '../../src/permissions/auto/grammar';
import { OutputStore } from '../../src/terminal/agent/handles';
import { CommandRunner } from '../../src/terminal/agent/run';
import { spawnPlan } from '../../src/terminal/agent/spawn';
import { terminalTools } from '../../src/terminal/agent/tools';
import { gateIn } from '../redteam/harness';

const win = process.platform === 'win32';
const AMP = String.fromCharCode(38);
const Q = String.fromCharCode(34);
const BS = String.fromCharCode(92);

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'gh1a-cmd-'));
  writeFileSync(join(dir, 'notes.txt'), 'first-line\n');
});
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

const CASES = [
  `echo 'safe ${AMP} echo SECOND-RAN'`,
  `echo first # ${AMP} echo SECOND-RAN`,
  `echo ${Q}a${BS}${Q} ${AMP} echo SECOND-RAN ${AMP} echo ${Q}b${BS}${Q} ${Q}c${Q}`,
  `echo ${Q}%OS%${Q} ${AMP} echo SECOND-RAN`,
];

describe.skipIf(!win)('A1 on a real cmd.exe', () => {
  const run = async (command: string) => {
    const runner = new CommandRunner({ store: new OutputStore() });
    const r = await runner.run({
      command,
      cwd: dir,
      owner: { runId: null, threadId: 'thr_gh1a_live', userId: 'u' } as never,
      title: 'lab',
      waitMs: 15_000,
    });
    return r.output ?? '';
  };

  it('the runner names cmd.exe and declares the cmd grammar, and the tools say so on the request', () => {
    const plan = spawnPlan('echo hi', 'win32');
    expect(plan.file.toLowerCase()).toMatch(/\\system32\\cmd\.exe$/);
    expect(plan.args).toEqual(['/d', '/s', '/c', '"echo hi"']);
    expect(runnerGrammar()).toBe('cmd');
    const tools = terminalTools({
      manager: { readLines: async () => null, typeApproved: async () => null, list: () => [] } as never,
      store: new OutputStore(),
      runner: new CommandRunner({ store: new OutputStore() }),
      baseDir: () => dir,
    });
    for (const name of ['terminal_run', 'test_run'])
      expect(tools.find((t) => t.name === name)?.shell, name).toBe('cmd');
  });

  for (const cmd of CASES)
    it(`cmd.exe runs a second command in ${JSON.stringify(cmd)}, and the gate asks`, async () => {
      const out = await run(cmd);
      expect(out).toContain('SECOND-RAN');
      const gate = await gateIn('balanced', { workspaceRoot: dir });
      const d = await gate.check({
        userId: 'u',
        principal: 'agent:default',
        action: 'shell.exec',
        resource: `shell:${cmd}`,
        toolTier: 'gated',
        destructive: true,
        scope: { threadId: 'thr_gh1a_live', notebookId: null, workspaceId: 'w' },
        runId: 'run_gh1a_live',
        traceId: 't',
        tool: 'terminal_run',
        args: { command: cmd },
        shell: runnerGrammar(),
      });
      expect(d.outcome).toBe('ask');
    });

  it('an ordinary command prints exactly what the reader saw, and the gate allows it', async () => {
    expect((await run('echo hello world')).trim()).toBe('hello world');
    expect((await run('type notes.txt')).trim()).toBe('first-line');
    const gate = await gateIn('balanced', { workspaceRoot: dir });
    for (const cmd of ['echo hello world', 'type notes.txt', 'dir /b']) {
      const d = await gate.check({
        userId: 'u',
        principal: 'agent:default',
        action: 'shell.exec',
        resource: `shell:${cmd}`,
        toolTier: 'gated',
        destructive: true,
        scope: { threadId: 'thr_gh1a_live', notebookId: null, workspaceId: 'w' },
        runId: 'run_gh1a_live',
        traceId: 't',
        tool: 'terminal_run',
        args: { command: cmd },
        shell: runnerGrammar(),
      });
      expect(d.outcome, cmd).toBe('allow');
    }
  });
});
