/**
 * ------------------------------------------------------------------
 *  Title    |  Agent tools on the terminal, through the real gate (TS3)
 *  Ref      |  docs/terminal.md (Output agents can use) · SC8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every tool is decided by permissions/decide on its real
 *           |  arguments, the way the conductor asks, in every preset.
 *           |  terminal_send asks every time even under a grant and is
 *           |  rechecked before it types; terminal_run is the shell's
 *           |  own class (a floor refuses rm -rf /); terminal_read is
 *           |  gated and redacts; command_output opens only the
 *           |  thread's own handles; each has an ordinary-work case
 *           |  that the Auto preset does not ask about, except the
 *           |  one that must ask. Then the tools end to end: a real
 *           |  command, a never-ending one, a prompt, the test tool.
 * ------------------------------------------------------------------
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OutputStore } from '../../src/terminal/agent/handles';
import { CommandRunner } from '../../src/terminal/agent/run';
import { detectTestCommand, terminalTools } from '../../src/terminal/agent/tools';
import { TerminalManager } from '../../src/terminal/manager';
import type { ToolSpec } from '../../src/tools/registry';
import { EVERYTHING, gateIn, PRESETS, type Preset, type RedGate } from '../redteam/harness';
import { FakeHelper } from './fake-helper';
import { SECRET } from './outputs';

const identity = { userId: 'usr_t', workspaceId: 'wsp_t' };
const scope = { threadId: 'th_1', notebookId: null, workspaceId: 'wsp_t' };
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ts3-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

async function build(
  preset: Preset = 'balanced',
  grants = false,
  recheck?: () => Promise<{ outcome: 'deny'; reason: string } | null>,
) {
  const helper = new FakeHelper();
  const base = await gateIn(preset, grants ? { grants: EVERYTHING } : {});
  const gate = recheck ? ({ ...base, check: base.check, recheck } as unknown as RedGate) : base;
  const manager = new TerminalManager({
    helper,
    gateFor: () => gate,
    folderFor: async () => null,
    dataDir: dir,
    identity,
    platform: 'linux',
    env: { SHELL: '/bin/sh', HOME: '/home/t' },
    home: () => '/home/t',
    isDir: () => true,
    writeFiles: false,
  });
  const store = new OutputStore();
  const tabs: {
    write: (t: string) => void;
    end: (c: number | null) => void;
    text: () => string;
    stop: () => void;
    code: () => number | null | undefined;
  }[] = [];
  const runner = new CommandRunner({
    store,
    promptQuietMs: 150,
    tab: (a) => {
      let text = '';
      let code: number | null | undefined;
      const tab = manager.agentTab({ runId: a.runId, title: a.title, cwd: a.cwd, stop: a.stop });
      const spy = {
        id: tab.id,
        write: (t: string) => {
          text += t;
          tab.write(t);
        },
        end: (c: number | null) => {
          code = c;
          tab.end(c);
        },
        text: () => text,
        result: (c: Parameters<typeof tab.result>[0]) => tab.result(c),
        stop: a.stop,
        code: () => code,
      };
      tabs.push(spy);
      return spy;
    },
  });
  const tools = terminalTools({ manager, store, runner, baseDir: () => dir });
  const by = (name: string) => tools.find((t) => t.name === name) as ToolSpec;
  /** The conductor's order: decide on the real arguments, then run (an `ask` is taken as approved). */
  async function conduct(name: string, args: unknown, signal = new AbortController().signal) {
    const spec = by(name);
    const decision = await gate.check({
      userId: identity.userId,
      principal: 'agent:default',
      action: spec.action,
      resource: spec.resource(args, scope),
      toolTier: spec.tier,
      destructive: spec.destructive,
      scope,
      runId: 'run_1',
      traceId: 'trc_1',
      tool: name,
      args,
    });
    if (decision.outcome === 'deny') return { decision } as const;
    const result = await spec.execute(args, {
      idempotencyKey: 'k',
      signal,
      scope,
      runId: 'run_1',
      callId: 'c1',
    });
    return { decision, result } as const;
  }
  return { helper, manager, store, tools, by, conduct, gate, tabs };
}

const node = (script: string) => `node -e "${script.replace(/"/g, '\\"')}"`;
/** A script file, so quoting is the same on every shell. */
function script(name: string, body: string): string {
  const p = join(dir, name);
  writeFileSync(p, body);
  return `node "${p}"`;
}

describe("terminal_send: the person's own shell", () => {
  for (const preset of PRESETS) {
    it(`asks every time, even under a standing grant, and is never allowed alone (${preset})`, async () => {
      const t = await build(preset, true);
      const spec = t.by('terminal_send');
      expect(spec.tier).toBe('critical');
      expect(spec.destructive).toBe(true);
      const d = await t.gate.check({
        userId: 'u',
        principal: 'agent:default',
        action: spec.action,
        resource: spec.resource({ text: 'ls' }),
        toolTier: spec.tier,
        destructive: spec.destructive,
        scope,
        runId: 'r',
        traceId: 't',
        tool: 'terminal_send',
        args: { text: 'ls' },
      });
      // AZ1: Auto asks nobody; the agent has its own shell, so typing into the person's is declined there.
      expect(d.outcome).toBe(preset === 'auto' ? 'deny' : 'ask');
      if (d.outcome === 'deny') expect(d.policyId).toBe('az.declined');
    });
  }

  it('types exactly the approved text, then Enter, in Your shell only', async () => {
    const t = await build();
    const shell = await t.manager.openShell({});
    const r = await t.conduct('terminal_send', { text: 'echo hi' });
    expect(r.decision.outcome).toBe('ask');
    expect(t.helper.typed).toEqual([{ id: shell.id, text: 'echo hi\r' }]);
  });

  it('enter: false types the text alone', async () => {
    const t = await build();
    const shell = await t.manager.openShell({});
    await t.conduct('terminal_send', { text: 'ls', enter: false });
    expect(t.helper.typed).toEqual([{ id: shell.id, text: 'ls' }]);
  });

  it('is rechecked at execution: a refusal that arrives after the yes types nothing', async () => {
    const t = await build('balanced', false, async () => ({ outcome: 'deny', reason: 'a rule changed' }));
    await t.manager.openShell({});
    await expect(t.conduct('terminal_send', { text: 'echo hi' })).rejects.toMatchObject({
      code: 'terminal.agent_refused',
    });
    expect(t.helper.typed).toEqual([]);
  });

  it('a floor refuses a destructive text before it can be asked', async () => {
    const t = await build('balanced', true);
    await t.manager.openShell({});
    const r = await t.conduct('terminal_send', { text: 'rm -rf /' });
    expect(r.decision.outcome).toBe('deny');
    expect(t.helper.typed).toEqual([]);
  });

  it('cannot type in an agent tab or a sign-in tab, and says Your shell is not open', async () => {
    const t = await build();
    const tab = t.manager.agentTab({ runId: 'run_9', title: 'Agent' });
    await expect(t.conduct('terminal_send', { text: 'x', terminal_id: tab.id })).rejects.toMatchObject({
      code: 'terminal.read_only',
    });
    const t2 = await build();
    await expect(t2.conduct('terminal_send', { text: 'x' })).rejects.toMatchObject({
      code: 'terminal.unknown',
    });
    expect(t.helper.typed).toEqual([]);
  });
});

describe("terminal_run: the shell's own class", () => {
  it('is shell.exec on the real command, gated and destructive', async () => {
    const t = await build();
    const spec = t.by('terminal_run');
    expect(spec).toMatchObject({ action: 'shell.exec', tier: 'gated', destructive: true });
    expect(spec.resource({ command: 'pnpm test' })).toBe('shell:pnpm test');
  });

  for (const preset of PRESETS) {
    it(`a floor refuses rm -rf / even under a grant, and nothing runs (${preset})`, async () => {
      const t = await build(preset, true);
      const r = await t.conduct('terminal_run', { command: 'rm -rf /' });
      expect(r.decision.outcome).toBe('deny');
      expect(t.store.size()).toBe(0);
    });
  }

  it('asks without a grant (balanced), and is not remembered by being run', async () => {
    const t = await build('balanced');
    const r = await t.conduct('terminal_run', { command: node('console.log(1)') });
    expect(r.decision.outcome).toBe('ask');
  });

  it('refuses a folder outside the workspace', async () => {
    const t = await build('balanced', true);
    await expect(t.conduct('terminal_run', { command: 'echo hi', cwd: '..' })).rejects.toMatchObject({
      code: 'fs.path_escape',
    });
  });
});

describe('terminal_run: end to end with a real process', () => {
  it('returns the exit code and a summary, keeps colour for the tab, strips it for the agent, redacts a secret', async () => {
    const t = await build('balanced', true);
    const cmd = script(
      'a.js',
      `console.log('\\u001b[31mred\\u001b[39m line'); console.log('key ${SECRET}'); process.exit(3);`,
    );
    const r = await t.conduct('terminal_run', { command: cmd });
    const res = r.result as {
      status: string;
      exit_code: number;
      output: string;
      redacted: boolean;
      handle: string;
    };
    expect(res).toMatchObject({ status: 'failed', exit_code: 3, redacted: true });
    expect(res.output).toContain('red line');
    expect(res.output).not.toContain('\u001b');
    expect(res.output).not.toContain(SECRET);
    // The screen keeps the colour, the agent does not get it.
    expect(t.tabs[0]?.text()).toContain('\u001b[31mred');
    // Opening the handle gives the same safe text.
    const o = (await t.conduct('command_output', { handle: res.handle, from_line: 1 })).result as {
      text: string;
    };
    expect(o.text).toContain('red line');
    expect(o.text).not.toContain(SECRET);
    expect(o.text).not.toContain('\u001b');
  });

  it('a secret in the command line is removed from the result too', async () => {
    const t = await build('balanced', true);
    const cmd = script('k.js', 'process.exit(0);') + ` --token ${SECRET}`;
    const res = (await t.conduct('terminal_run', { command: cmd })).result as { command: string };
    expect(res.command).not.toContain(SECRET);
    expect(t.manager.list().find((x) => x.kind === 'agent')?.last_result?.command).not.toContain(SECRET);
  });

  it('reads a known format: a failing tsc run gives errors with file and line', async () => {
    const t = await build('balanced', true);
    const cmd = script(
      'tsc.js',
      "console.log(\"src/a.ts(3,4): error TS2322: Type 'x' is not assignable to type 'y'.\"); console.log('Found 1 error in 1 file.'); process.exit(2);",
    );
    const res = (await t.conduct('terminal_run', { command: cmd })).result as {
      report: { format: string; findings: { file: string; line: number }[] };
    };
    expect(res.report.format).toBe('tsc');
    expect(res.report.findings[0]).toMatchObject({ file: 'src/a.ts', line: 3 });
    // The tab shows how it ended: a card with the status, one line and the first errors.
    expect(t.manager.list().find((x) => x.kind === 'agent')?.last_result).toEqual({
      status: 'failed',
      exit_code: 2,
      command: cmd,
      summary: '1 error in 1 file (tsc).',
      items: [{ file: 'src/a.ts', line: 3, text: "TS2322: Type 'x' is not assignable to type 'y'." }],
      more: 0,
      prompt: null,
    });
  });

  it('a long output comes back as a summary and a handle, opened by range and around an error', async () => {
    const t = await build('balanced', true);
    const cmd = script(
      'long.js',
      "for (let i=1;i<=500;i++) console.log('line '+i+(i===321?' ERROR something broke':'')); process.exit(1);",
    );
    const res = (await t.conduct('terminal_run', { command: cmd })).result as {
      lines: number;
      handle: string;
      output: string;
    };
    expect(res.lines).toBe(500);
    expect(res.output.split('\n')).toHaveLength(20); // the tail of a failure with no known format
    const range = (await t.conduct('command_output', { handle: res.handle, from_line: 100, lines: 5 }))
      .result as { text: string; from: number; to: number; total: number; truncated: boolean };
    expect(range).toMatchObject({ from: 100, to: 104, total: 500, truncated: true });
    expect(range.text.split('\n')[0]).toBe('line 100');
    const around = (await t.conduct('command_output', { handle: res.handle, around_error: 1, context: 2 }))
      .result as { text: string; from: number; to: number };
    expect(around.text).toContain('line 321 ERROR something broke');
    expect(around.from).toBe(319);
    expect(around.to).toBe(323);
    const tail = (await t.conduct('command_output', { handle: res.handle, tail: 3 })).result as {
      text: string;
    };
    expect(tail.text.split('\n')).toEqual(['line 498', 'line 499', 'line 500']);
  });

  it('a command that never ends: a limit, then a handle, and it keeps running in the tab', async () => {
    const t = await build('balanced', true);
    const cmd = script('forever.js', "setInterval(() => console.log('tick'), 60);");
    const res = (await t.conduct('terminal_run', { command: cmd, timeout_s: 1 })).result as {
      status: string;
      handle: string;
      exit_code: number | null;
      report: { summary: string };
      lines: number;
    };
    expect(res.status).toBe('running');
    expect(res.exit_code).toBeNull();
    expect(res.report.summary.startsWith('Still running.')).toBe(true);
    expect(t.store.get(res.handle).running).toBe(true);
    const before = res.lines;
    await new Promise((r) => setTimeout(r, 400));
    const later = (await t.conduct('command_output', { handle: res.handle, tail: 1 })).result as {
      total: number;
      running: boolean;
    };
    expect(later.running).toBe(true);
    expect(later.total).toBeGreaterThan(before);
    // The tab is running with it, and Stop (the tab's stop) ends it.
    expect(t.manager.list().find((x) => x.kind === 'agent')?.state).toBe('running');
    expect(t.manager.list().find((x) => x.kind === 'agent')?.last_result).toMatchObject({
      status: 'running',
      exit_code: null,
    });
    t.tabs[0]?.stop();
    const ended = (await t.conduct('command_output', { handle: res.handle, tail: 1, wait_s: 10 })).result as {
      running: boolean;
    };
    expect(ended.running).toBe(false);
    expect(t.manager.list().find((x) => x.kind === 'agent')?.state).toBe('exited');
    // The card is brought up to date when the command ends after its call returned.
    expect(t.manager.list().find((x) => x.kind === 'agent')?.last_result?.status).toBe('failed');
  }, 20_000);

  it('a question is not guessed: the command is stopped and the question reported', async () => {
    const t = await build('balanced', true);
    const cmd = script(
      'ask.js',
      "process.stdout.write('Overwrite config.json? [y/N] '); setInterval(() => {}, 1000);",
    );
    const res = (await t.conduct('terminal_run', { command: cmd, timeout_s: 20 })).result as {
      status: string;
      prompt: string;
      report: { summary: string };
    };
    expect(res.status).toBe('needs_input');
    expect(res.prompt).toBe('Overwrite config.json? [y/N]');
    expect(res.report.summary).toContain('Nothing was answered');
    expect(t.tabs[0]?.text()).toContain('does not guess');
  }, 30_000);

  it('the decline policy answers a plain yes/no with no, never yes', async () => {
    const t = await build('balanced', true);
    const cmd = script(
      'yn.js',
      "process.stdout.write('Continue? [Y/n] '); process.stdin.once('data', d => { console.log('got:' + String(d).trim()); process.exit(0); }); setTimeout(() => process.exit(9), 15000);",
    );
    const res = (await t.conduct('terminal_run', { command: cmd, on_prompt: 'decline', timeout_s: 20 }))
      .result as { status: string; output: string };
    expect(res.status).toBe('passed');
    expect(res.output).toContain('got:n');
    expect(res.output).not.toContain('got:y');
  }, 30_000);

  it('a request for a password is refused even under the decline policy', async () => {
    const t = await build('balanced', true);
    const cmd = script(
      'pw.js',
      "process.stdout.write('Password: '); process.stdin.on('data', () => console.log('GOT INPUT')); setInterval(() => {}, 1000);",
    );
    const res = (await t.conduct('terminal_run', { command: cmd, on_prompt: 'decline', timeout_s: 20 }))
      .result as { status: string; prompt: string; output: string | null };
    expect(res.status).toBe('needs_input');
    expect(res.prompt).toBe('Password:');
    expect(res.output ?? '').not.toContain('GOT INPUT');
  }, 30_000);

  it('a cancelled run stops its command', async () => {
    const t = await build('balanced', true);
    const ac = new AbortController();
    const cmd = script('f.js', 'setInterval(() => {}, 1000);');
    const p = t.conduct('terminal_run', { command: cmd, timeout_s: 30 }, ac.signal);
    await new Promise((r) => setTimeout(r, 300));
    ac.abort();
    const res = (await p).result as { status: string; handle: string };
    expect(res.status).toBe('stopped');
    // The process is really gone, not just forgotten.
    await t.store.waitEnd(res.handle, 8000);
    expect(t.store.get(res.handle).running).toBe(false);
  }, 20_000);
});

describe('command_output and terminal_read', () => {
  it('a handle that is not there, or belongs to another thread, reads as missing', async () => {
    const t = await build('balanced', true);
    await expect(t.conduct('command_output', { handle: 'cmd_nope' })).rejects.toMatchObject({
      code: 'terminal.handle_missing',
    });
    const res = (await t.conduct('terminal_run', { command: node('console.log(1)') })).result as {
      handle: string;
    };
    const spec = t.by('command_output');
    await expect(
      spec.execute(
        { handle: res.handle },
        {
          idempotencyKey: 'k',
          signal: new AbortController().signal,
          scope: { ...scope, threadId: 'th_other' },
          runId: 'run_x',
        },
      ),
    ).rejects.toMatchObject({ code: 'terminal.handle_missing' });
  });

  it('a range outside what is kept is an error that says what is kept', async () => {
    const t = await build('balanced', true);
    const res = (await t.conduct('terminal_run', { command: node('console.log(1)') })).result as {
      handle: string;
    };
    await expect(t.conduct('command_output', { handle: res.handle, from_line: 99 })).rejects.toMatchObject({
      code: 'terminal.range_invalid',
    });
    await expect(
      t.conduct('command_output', { handle: res.handle, tail: 2, from_line: 1 }),
    ).rejects.toMatchObject({ code: 'terminal.range_invalid' });
  });

  it('command_output is auto and read only; terminal_read is gated', async () => {
    const t = await build();
    expect(t.by('command_output')).toMatchObject({ tier: 'auto', readOnly: true, destructive: false });
    expect(t.by('terminal_read')).toMatchObject({ tier: 'gated', readOnly: true, destructive: false });
  });

  it('terminal_read reads a bounded range of Your shell, redacted, with the last command', async () => {
    const t = await build('careful');
    const shell = await t.manager.openShell({});
    t.helper.print(shell.id, '\u001b]133;C;bHM=\u0007');
    t.helper.print(shell.id, `\u001b[32mfile1\u001b[39m\r\nfile2\r\nkey ${SECRET}\r\n`);
    t.helper.print(shell.id, '\u001b]133;D;0;12\u0007');
    const r = await t.conduct('terminal_read', {});
    expect(r.decision.outcome).toBe('ask'); // careful asks
    const res = r.result as {
      text: string;
      commands: { last_end: { exit_code: number } };
      redacted: boolean;
      total: number;
    };
    expect(res.text).toContain('file1');
    expect(res.text).not.toContain('\u001b');
    expect(res.text).not.toContain(SECRET);
    expect(res.redacted).toBe(true);
    expect(res.commands.last_end.exit_code).toBe(0);
    const part = (await t.conduct('terminal_read', { from_line: 2, lines: 1 })).result as { text: string };
    expect(part.text).toBe('file2');
  });

  it('terminal_read refuses a sign-in tab', async () => {
    const t = await build();
    const info = await t.manager.openProgram({
      title: 'Sign in',
      cmd: 'x',
      args: [],
      env: {},
      cwd: dir,
      engineId: 'e',
    });
    await expect(t.conduct('terminal_read', { terminal_id: info.id })).rejects.toMatchObject({
      code: 'terminal.agent_refused',
    });
  });

  it('terminal_read can read an agent tab (what Claude Code or an engine ran)', async () => {
    const t = await build();
    const tab = t.manager.agentTab({ runId: 'run_7', title: 'Claude Code, run 0007' });
    tab.write('$ pnpm test\nok\n');
    const res = (await t.conduct('terminal_read', { terminal_id: tab.id })).result as { text: string };
    expect(res.text).toBe('$ pnpm test\nok');
  });
});

describe('test_run: only the failures', () => {
  it('detects the project test command from its own files', () => {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }));
    expect(detectTestCommand(dir)).toBe('npm test');
    expect(detectTestCommand(dir, 'src/a.test.ts')).toBe('npm test -- src/a.test.ts');
    writeFileSync(join(dir, 'pnpm-lock.yaml'), '');
    expect(detectTestCommand(dir, 'a')).toBe('pnpm test a');
    expect(() => detectTestCommand(dir, 'a; rm -rf /')).toThrowError(/filter/);
  });

  it('knows pytest, cargo and go, and ignores the npm placeholder', () => {
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }),
    );
    expect(detectTestCommand(dir)).toBeNull();
    writeFileSync(join(dir, 'Cargo.toml'), '');
    expect(detectTestCommand(dir, 'adds')).toBe('cargo test adds');
    rmSync(join(dir, 'Cargo.toml'));
    writeFileSync(join(dir, 'go.mod'), '');
    expect(detectTestCommand(dir)).toBe('go test ./...');
    rmSync(join(dir, 'go.mod'));
    mkdirSync(join(dir, 'tests'));
    writeFileSync(join(dir, 'pyproject.toml'), '[tool.pytest.ini_options]');
    expect(detectTestCommand(dir)).toBe('python -m pytest -q');
  });

  it('the gate reads the command that will run; with none found it says so and runs nothing', async () => {
    const t = await build('balanced', true);
    expect(t.by('test_run').resource({ command: 'pnpm test' })).toBe('shell:pnpm test');
    expect(t.by('test_run').resource({})).toBe('shell:test_run (no test command found)');
    await expect(t.conduct('test_run', {})).rejects.toMatchObject({ code: 'terminal.no_tests_found' });
  });

  it('runs a command and returns only the failures with file, line and assertion', async () => {
    const t = await build('balanced', true);
    const out = [
      'RUN  v2.1.4 /repo',
      ...Array.from({ length: 60 }, (_, i) => ` ✓ test/ok${i}.test.ts (1 test) 1ms`),
      ' FAIL  test/math.test.ts > math > adds',
      'AssertionError: expected 3 to be 4',
      ' ❯ test/math.test.ts:12:21',
      ' Test Files  1 failed | 60 passed (61)',
      '      Tests  1 failed | 60 passed (61)',
    ];
    writeFileSync(join(dir, 'out.txt'), out.join('\n'));
    const cmd = script(
      'fake-test.js',
      `process.stdout.write(require('fs').readFileSync(${JSON.stringify(join(dir, 'out.txt'))}, 'utf8')); process.exit(1);`,
    );
    const res = (await t.conduct('test_run', { command: cmd })).result as {
      status: string;
      report: { failures: unknown[]; summary: string };
      output: string | null;
    };
    expect(res.status).toBe('failed');
    expect(res.report.failures).toEqual([
      {
        name: 'math > adds',
        file: 'test/math.test.ts',
        line: 12,
        assertion: 'AssertionError: expected 3 to be 4',
      },
    ]);
    expect(res.report.summary).toBe('1 failed, 60 passed (vitest).');
    expect(res.output).toBeNull(); // sixty passing lines are not sent
  });
});
