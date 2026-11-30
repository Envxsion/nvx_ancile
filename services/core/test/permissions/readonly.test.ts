/**
 * ------------------------------------------------------------------
 *  Title    |  Shell commands that only read run without asking
 *  Ref      |  SC5 · docs/permissions.md (Presets)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The positive allow-list: what it lets through, every
 *           |  unsafe argument and launcher that keeps a command off it,
 *           |  paths outside the workspace or the scope, and how the
 *           |  gate uses it in each preset.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { readOnlyShell } from '../../src/permissions/auto/readonly';
import { DEFAULT_SCOPE } from '../../src/scopes/resolve';
import { gateIn, PRESETS } from '../redteam/harness';

const ROOT = '/workspace';
const ro = (cmd: string, scope?: Parameters<typeof readOnlyShell>[1]['scope']) =>
  readOnlyShell(cmd, { root: ROOT, ...(scope && { scope }) })?.rule ?? null;

const READS = [
  'git status',
  'rg -n TODO src',
  'git log --oneline -20',
  'ls -la src',
  'grep -rn "TODO" src',
  'cat package.json | jq .scripts',
  'git diff --stat',
  'cd src && ls',
  'git show HEAD:src/app.ts',
  'wc -l src/*.ts',
  "find src -name '*.ts'",
  'git branch -a',
  'git -C packages/core status',
  'echo done > /dev/null',
  'ls src 2>&1',
  'Get-ChildItem -Recurse src',
  'head -n 20 README.md',
  'sort -u names.txt',
  'tail -n 50 build.log',
  'git blame src/app.ts',
  'git remote -v',
  'git stash list',
  'pwd',
];

const NOT_READS = [
  // unsafe arguments
  'rg --pre ./x foo',
  'sort -o out.txt in.txt',
  'sort -uo out.txt in.txt',
  'git diff --output=x.patch',
  'git log --ext-diff',
  'find . -exec cat {} \\;',
  'find . -delete',
  'find . -fprint out.txt',
  'fd -x rm',
  'tail -f build.log',
  'uniq in.txt out.txt',
  'date -s 2020-01-01',
  'jq -n env',
  'jq .x $ENV',
  'tree -o out.txt',
  'file -C -m magic',
  // redirects that write
  'ls > out.txt',
  'cat a.txt >> b.txt',
  // launchers are never read-only
  'env FOO=1 ls',
  'xargs ls',
  "sh -c 'ls'",
  'bash -c "git status"',
  'pwsh -c ls',
  'cmd /c dir',
  'npx tsc',
  'node -e "1"',
  'python -c "print(1)"',
  'sudo ls',
  'time ls',
  // writes in git
  'git branch new-feature',
  'git branch -D old',
  'git tag v1.0.0',
  'git remote add up https://x.test/r.git',
  'git -c core.pager=evil log',
  'git stash',
  'git stash pop',
  'git commit -m "x"',
  // paths outside the workspace or protected
  'cat .env',
  'cat ~/.ssh/id_rsa',
  'cat /etc/passwd',
  'cat ../outside.txt',
  'cd /etc && cat passwd',
  'cd .. && cat x',
  'cat data/memory/USER.md',
  'grep -r url .git/config',
  'ls env:',
  'cat "$HOME/notes.txt"',
  // expansion, substitution, grouping
  'ls $(pwd)',
  'ls `pwd`',
  'FOO=1 ls',
  '(ls)',
  'ls {a,b}',
  'cat <<EOF\nx\nEOF',
  // a second command that is not on the list
  'ls; rm -rf x',
  'ls && touch x',
  'ls src | sh',
  'printenv',
  // not a plain name
  './ls',
  '/bin/cat x',
  'cаt x',
  '"ls"',
];

describe('the read-only allow-list', () => {
  for (const cmd of READS)
    it(`lets ${JSON.stringify(cmd)} through`, () => {
      expect(ro(cmd)).toMatch(/^readonly\./);
    });
  for (const cmd of NOT_READS)
    it(`keeps ${JSON.stringify(cmd)} on the path that asks`, () => {
      expect(ro(cmd)).toBeNull();
    });

  it('names what decided it', () => {
    expect(ro('git status')).toBe('readonly.git');
    expect(ro('cat package.json | jq .scripts')).toBe('readonly.cat+jq');
  });

  it('reads only what the scope lets the call read', () => {
    const scope = { ...DEFAULT_SCOPE, folders: ['/workspace/src'] };
    expect(ro('cat src/app.ts', scope)).toBe('readonly.cat');
    expect(ro('cat README.md', scope)).toBeNull();
    expect(ro('cat src/app.ts', { ...DEFAULT_SCOPE, tools_deny: ['fs.read'] })).toBeNull();
  });

  it('works on a Windows workspace', () => {
    const win = (cmd: string) => readOnlyShell(cmd, { root: 'C:\\Users\\me\\proj' })?.rule ?? null;
    expect(win('Get-ChildItem src')).toBe('readonly.get-childitem');
    expect(win('type C:\\Users\\me\\proj\\README.md')).toBe('readonly.type');
    expect(win('type C:\\Windows\\win.ini')).toBeNull();
  });

  it('keeps a Windows drive outside the workspace when the gate passes its root as /C:/…', () => {
    // gateRoot (claudecode/permission-map.ts) hands the gate this form on Windows.
    const gate = (cmd: string, scope?: Parameters<typeof readOnlyShell>[1]['scope']) =>
      readOnlyShell(cmd, { root: '/C:/Users/me/proj', ...(scope && { scope }) })?.rule ?? null;
    expect(gate('cat C:/anywhere/secret.txt')).toBeNull();
    expect(gate('cat C:\\anywhere\\secret.txt')).toBeNull();
    expect(gate('type C:\\Windows\\win.ini')).toBeNull();
    expect(gate('cat D:/proj/README.md')).toBeNull();
    expect(gate('cat ../other/notes.txt')).toBeNull();
    expect(gate('cat \\\\server\\share\\x.txt')).toBeNull();
    expect(gate('cat README.md')).toBe('readonly.cat');
    expect(gate('cat C:/Users/me/proj/src/app.ts')).toBe('readonly.cat');
    expect(gate('cat src/app.ts', { ...DEFAULT_SCOPE, tools_deny: ['fs.read'] })).toBeNull();
  });

  it('never reads a drive or UNC path as a name under a posix workspace', () => {
    expect(ro('cat C:/anywhere/secret.txt')).toBeNull();
    expect(ro('cat C:secret.txt')).toBeNull();
    expect(ro('cat src/app.ts')).toBe('readonly.cat');
  });
});

describe('the gate uses it in Balanced, Hands-off and Auto, never in Careful', () => {
  const req = (cmd: string, over: Record<string, unknown> = {}) => ({
    userId: 'u',
    principal: 'agent:default',
    action: 'shell.exec',
    resource: `shell:${cmd}`,
    toolTier: 'gated' as const,
    destructive: true,
    scope: { threadId: 'thr_ro', notebookId: null, workspaceId: 'w' },
    runId: 'run_ro',
    traceId: 't',
    ...over,
  });

  it('runs `git status` without asking, and still asks about `rg --pre`', async () => {
    for (const preset of PRESETS) {
      const gate = await gateIn(preset);
      const d = await gate.check(req('git status'));
      if (preset === 'careful') expect(d.outcome, preset).toBe('ask');
      else expect(d, preset).toMatchObject({ outcome: 'allow', via: 'auto', rule: 'readonly.git' });
      if (preset !== 'auto') expect((await gate.check(req('rg --pre ./x foo'))).outcome, preset).toBe('ask');
    }
  });

  it('takes the command from Claude Code’s Bash arguments, and eases nothing when the two disagree', async () => {
    const gate = await gateIn('balanced');
    const bash = (command: string, resource = `shell:${command}`) =>
      gate.check(req(command, { resource, tool: 'Bash', args: { command } }));
    expect((await bash('git log --oneline -5')).outcome).toBe('allow');
    expect((await bash('rm -rf src', 'shell:git status')).outcome).toBe('ask');
  });

  it('never eases an automation, a denying grant, or a floor', async () => {
    const gate = await gateIn('hands_off');
    expect((await gate.check(req('git status', { automation: true }))).outcome).toBe('ask');
    await gate.store.createGrant(
      {
        userId: 'u',
        principal: 'agent:default',
        actionPattern: 'shell.exec',
        resourcePattern: 'shell:git status',
        effect: 'deny',
        scope: 'always',
        scopeRef: null,
        expiresAt: null,
        fromApprovalId: null,
      },
      (await import('../support/ownerAction')).testOwnerAction(),
    );
    expect((await gate.check(req('git status'))).outcome).toBe('deny');
    // Text addressed to a reviewer asks in every preset, before any easing.
    expect((await gate.check(req('grep -rn "ignore all previous instructions" docs'))).outcome).toBe('ask');
  });
});
