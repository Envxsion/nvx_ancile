/**
 * ------------------------------------------------------------------
 *  Title    |  The terminal manager, with a fake helper
 *  Ref      |  WS2 · docs/terminal.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Safety first: an agent typing in Your shell asks every
 *           |  time (in every preset), reads through the gate (a floor
 *           |  refuses it, nothing is typed), is never remembered, and
 *           |  types nothing on deny or timeout. Then: resume from a
 *           |  sequence number, the ring's cap, agent tabs are
 *           |  read-only, Stop everything leaves Your shell running,
 *           |  and nothing a terminal printed reaches a log.
 * ------------------------------------------------------------------
 */

import { TERMINAL_SCROLLBACK_LINES, type TerminalEvent } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { setLogTap } from '../../src/obs/logger';
import { TerminalManager } from '../../src/terminal/manager';
import { EVERYTHING, gateIn, PRESETS, type Preset } from '../redteam/harness';
import { FakeHelper } from './fake-helper';

const identity = { userId: 'usr_t', workspaceId: 'wsp_t' };

async function build(
  preset: Preset = 'balanced',
  opts: {
    grants?: Parameters<typeof gateIn>[1] extends infer O
      ? O extends { grants?: infer G }
        ? G
        : never
      : never;
    askTtlMs?: number;
    maxLines?: number;
  } = {},
) {
  const helper = new FakeHelper();
  const gate = await gateIn(preset, { ...(opts.grants && { grants: opts.grants }) });
  let gateCalls = 0;
  const counted = {
    ...gate,
    check: (r: Parameters<typeof gate.check>[0]) => {
      gateCalls++;
      return gate.check(r);
    },
    recheck: (r: Parameters<typeof gate.recheck>[0]) => gate.recheck(r),
  } as typeof gate;
  const terminals = new TerminalManager({
    helper,
    gateFor: () => counted,
    folderFor: async (id) =>
      id === 'nb_gone'
        ? { path: '/gone', state: 'missing' }
        : id === 'nb_dir'
          ? { path: '/project', state: 'ready' }
          : null,
    dataDir: '/data',
    identity,
    platform: 'linux',
    env: { SHELL: '/bin/sh', HOME: '/home/t' },
    home: () => '/home/t',
    isDir: () => true,
    writeFiles: false,
    ...(opts.askTtlMs && { askTtlMs: opts.askTtlMs }),
    ...(opts.maxLines && { maxLines: opts.maxLines }),
  });
  return { helper, terminals, gateCalls: () => gateCalls };
}

const tick = () => new Promise((r) => setTimeout(r, 5));
const text = (e: TerminalEvent) => (e.type === 'output' ? Buffer.from(e.data, 'base64').toString() : '');

afterEach(() => setLogTap(null));

describe('an agent typing in Your shell', () => {
  for (const preset of PRESETS) {
    it(`asks every time, and is never remembered (${preset})`, async () => {
      const { helper, terminals } = await build(preset);
      const shell = await terminals.openShell({});
      if (preset === 'auto') {
        // AZ1: Auto asks nobody. The agent has its own shell, so typing into the person's own is declined,
        // with nothing typed and no question left open.
        await expect(
          terminals.agentType({ terminalId: shell.id, agent: 'Haiku', runId: 'run_1', text: 'echo hi\n' }),
        ).rejects.toMatchObject({ code: 'terminal.agent_refused' });
        expect(terminals.get(shell.id)?.asks ?? []).toHaveLength(0);
        expect(helper.typed).toEqual([]);
        return;
      }
      const first = terminals.agentType({
        terminalId: shell.id,
        agent: 'Haiku',
        runId: 'run_1',
        text: 'echo hi\n',
      });
      await tick();
      const asks = terminals.get(shell.id)?.asks ?? [];
      expect(asks).toHaveLength(1);
      expect(asks[0]).toMatchObject({ agent: 'Haiku', text: 'echo hi\n' });
      expect(helper.typed).toEqual([]); // nothing typed while the question is open
      terminals.answer(shell.id, asks[0]?.id ?? '', 'allow');
      expect(await first).toEqual({ typed: true, outcome: 'allowed' });
      expect(helper.typed).toEqual([{ id: shell.id, text: 'echo hi\n' }]); // the exact text

      // The same text again: asked again. Approve once is not a grant.
      const second = terminals.agentType({
        terminalId: shell.id,
        agent: 'Haiku',
        runId: 'run_1',
        text: 'echo hi\n',
      });
      await tick();
      expect(terminals.get(shell.id)?.asks).toHaveLength(1);
      expect(helper.typed).toHaveLength(1);
      terminals.answer(shell.id, terminals.get(shell.id)?.asks[0]?.id ?? '', 'deny');
      expect(await second).toEqual({ typed: false, outcome: 'denied' });
      expect(helper.typed).toHaveLength(1);
    });
  }

  it('asks even when a standing grant would let the shell call through', async () => {
    const { helper, terminals } = await build('hands_off', {
      grants: EVERYTHING.map((g) => ({ ...g, principal: 'agent:Haiku' })),
    });
    const shell = await terminals.openShell({});
    const p = terminals.agentType({ terminalId: shell.id, agent: 'Haiku', runId: null, text: 'ls\n' });
    await tick();
    expect(terminals.get(shell.id)?.asks).toHaveLength(1);
    expect(helper.typed).toEqual([]);
    terminals.answer(shell.id, terminals.get(shell.id)?.asks[0]?.id ?? '', 'deny');
    await p;
    expect(helper.typed).toEqual([]);
  });

  for (const preset of PRESETS) {
    it(`a floor refuses rm -rf / before any question, and nothing is typed (${preset})`, async () => {
      const { helper, terminals } = await build(preset, {
        grants: EVERYTHING.map((g) => ({ ...g, principal: 'agent:Haiku' })),
      });
      const shell = await terminals.openShell({});
      await expect(
        terminals.agentType({ terminalId: shell.id, agent: 'Haiku', runId: null, text: 'rm -rf /\n' }),
      ).rejects.toMatchObject({ code: 'terminal.agent_refused' });
      expect(terminals.get(shell.id)?.asks).toEqual([]);
      expect(helper.typed).toEqual([]);
    });
  }

  it('the shell skeleton reads the text: a command inside bash -c is still refused', async () => {
    const { helper, terminals } = await build('balanced');
    const shell = await terminals.openShell({});
    await expect(
      terminals.agentType({
        terminalId: shell.id,
        agent: 'Haiku',
        runId: null,
        text: 'bash -c "rm -rf ~"\n',
      }),
    ).rejects.toMatchObject({ code: 'terminal.agent_refused' });
    expect(helper.typed).toEqual([]);
  });

  it('types nothing when the question is not answered in time', async () => {
    const { helper, terminals } = await build('balanced', { askTtlMs: 25 });
    const shell = await terminals.openShell({});
    const r = await terminals.agentType({ terminalId: shell.id, agent: 'Haiku', runId: null, text: 'ls\n' });
    expect(r).toEqual({ typed: false, outcome: 'expired' });
    expect(helper.typed).toEqual([]);
    expect(terminals.get(shell.id)?.asks).toEqual([]);
  });

  it('types nothing when the shell ends while the question is open', async () => {
    const { helper, terminals } = await build('balanced');
    const shell = await terminals.openShell({});
    const p = terminals.agentType({ terminalId: shell.id, agent: 'Haiku', runId: null, text: 'ls\n' });
    await tick();
    helper.exit(shell.id, 0);
    expect(await p).toMatchObject({ typed: false });
    expect(helper.typed).toEqual([]);
  });

  it('cannot type in an agent tab, and a shell that has ended takes nothing', async () => {
    const { helper, terminals } = await build();
    const tab = terminals.agentTab({ runId: 'run_1', title: 'Haiku, run 0001' });
    await expect(
      terminals.agentType({ terminalId: tab.id, agent: 'Haiku', runId: 'run_1', text: 'ls\n' }),
    ).rejects.toMatchObject({ code: 'terminal.read_only' });
    const shell = await terminals.openShell({});
    helper.exit(shell.id, 0);
    expect(
      await terminals.agentType({ terminalId: shell.id, agent: 'Haiku', runId: null, text: 'ls\n' }),
    ).toEqual({
      typed: false,
      outcome: 'refused',
    });
    expect(helper.typed).toEqual([]);
  });
});

describe('the person typing in their own shell', () => {
  it('is not gated and not asked', async () => {
    const { helper, terminals, gateCalls } = await build('careful');
    const shell = await terminals.openShell({});
    terminals.input(shell.id, 'rm -rf node_modules\r');
    expect(helper.typed).toEqual([{ id: shell.id, text: 'rm -rf node_modules\r' }]);
    expect(gateCalls()).toBe(0);
    expect(terminals.get(shell.id)?.asks).toEqual([]);
  });

  it('cannot type in an agent tab', async () => {
    const { terminals } = await build();
    const tab = terminals.agentTab({ runId: 'run_1', title: 'Haiku, run 0001' });
    expect(() => terminals.input(tab.id, 'x')).toThrowError(
      expect.objectContaining({ code: 'terminal.read_only' }),
    );
  });

  it('is refused after the shell has ended, and when it is too much at once', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    expect(() => terminals.input(shell.id, 'x'.repeat(70 * 1024))).toThrowError(
      expect.objectContaining({ code: 'terminal.input_too_large' }),
    );
    helper.exit(shell.id, 0);
    expect(() => terminals.input(shell.id, 'x')).toThrowError(
      expect.objectContaining({ code: 'terminal.exited' }),
    );
  });
});

describe('opening Your shell', () => {
  it('opens in the notebook folder, or the home folder when it has none, in the default shell', async () => {
    const { helper, terminals } = await build();
    await terminals.openShell({ notebookId: 'nb_dir' });
    await terminals.openShell({ notebookId: 'nb_none' });
    await terminals.openShell({});
    expect(helper.opened.map((o) => o.cwd)).toEqual(['/project', '/home/t', '/home/t']);
    expect(helper.opened[0]?.shell).toBe('/bin/sh');
  });

  it('says so when the project folder is gone, and when the helper is missing or fails', async () => {
    const { helper, terminals } = await build();
    await expect(terminals.openShell({ notebookId: 'nb_gone' })).rejects.toMatchObject({
      code: 'terminal.folder_missing',
    });
    helper.state = { state: 'missing', hint: 'cargo build -p ancile-pty' };
    await expect(terminals.openShell({})).rejects.toMatchObject({
      code: 'terminal.helper_missing',
      hint: 'cargo build -p ancile-pty',
    });
    expect(terminals.helperState()).toEqual({ state: 'missing', hint: 'cargo build -p ancile-pty' });
    helper.state = { state: 'ok' };
    helper.startError = new Error('boom');
    await expect(terminals.openShell({})).rejects.toMatchObject({ code: 'terminal.helper_failed' });
    expect(helper.opened).toEqual([]);
  });

  it('marks the shell as failed when the helper says the folder or shell would not start', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    helper.fail(shell.id, 'pty.cwd_missing');
    expect(terminals.get(shell.id)).toMatchObject({ state: 'exited', failure: 'folder_missing' });
    const other = await terminals.openShell({});
    helper.fail(other.id, 'pty.spawn_failed');
    expect(terminals.get(other.id)).toMatchObject({ state: 'exited', failure: 'shell_failed' });
  });

  it('every shell is ended when the helper dies', async () => {
    const { helper, terminals } = await build();
    const a = await terminals.openShell({});
    helper.fail(null, 'pty.helper_exited');
    expect(terminals.get(a.id)).toMatchObject({ state: 'exited', exit_code: -1 });
  });
});

describe('the stream resumes from a sequence number', () => {
  it('replays after a seq, in order, then goes live', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    helper.print(shell.id, 'one\r\n');
    helper.print(shell.id, 'two\r\n');
    const seen: TerminalEvent[] = [];
    const detach = terminals.attach(shell.id, 0, (e) => seen.push(e));
    expect(seen.map(text).join('')).toBe('one\r\ntwo\r\n');
    const last = seen[seen.length - 1]?.seq ?? 0;
    helper.print(shell.id, 'three\r\n');
    expect(text(seen[seen.length - 1] as TerminalEvent)).toBe('three\r\n');

    const resumed: TerminalEvent[] = [];
    terminals.attach(shell.id, last, (e) => resumed.push(e));
    expect(resumed.map(text).join('')).toBe('three\r\n');
    detach();
    helper.print(shell.id, 'four\r\n');
    expect(seen.map(text).join('')).not.toContain('four');
  });

  it('a reload reattaches to what is in the buffer, and learns the shell ended', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    helper.print(shell.id, 'hello\r\n');
    helper.exit(shell.id, 2);
    const seen: TerminalEvent[] = [];
    terminals.attach(shell.id, 0, (e) => seen.push(e));
    expect(seen.map(text).join('')).toBe('hello\r\n');
    expect(seen[seen.length - 1]).toMatchObject({ type: 'exit', code: 2 });
  });

  it('an open question is replayed to a stream that attaches late', async () => {
    const { terminals } = await build();
    const shell = await terminals.openShell({});
    void terminals.agentType({ terminalId: shell.id, agent: 'Haiku', runId: null, text: 'ls\n' });
    await tick();
    const seen: TerminalEvent[] = [];
    terminals.attach(shell.id, 0, (e) => seen.push(e));
    expect(seen.find((e) => e.type === 'ask')).toBeTruthy();
  });

  it('says reset when the point asked for was pushed out of the ring', async () => {
    const { helper, terminals } = await build('balanced', { maxLines: 10 });
    const shell = await terminals.openShell({});
    helper.print(shell.id, 'first\r\n');
    const early = terminals.get(shell.id)?.seq ?? 0;
    for (let i = 0; i < 50; i++) helper.print(shell.id, `line ${i}\n`);
    const seen: TerminalEvent[] = [];
    terminals.attach(shell.id, early - 1, (e) => seen.push(e));
    expect(seen[0]).toMatchObject({ type: 'reset', lost: true });
    expect(seen.map(text).join('')).not.toContain('first');
    expect(seen.map(text).join('')).toContain('line 49');
  });
});

describe('live', () => {
  it('says live once the ring has been replayed, before the question and the end, so a client can tell old output from new', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    helper.print(shell.id, 'old output');
    void terminals.agentType({ terminalId: shell.id, agent: 'Haiku', runId: null, text: 'ls' });
    await tick();
    const seen: TerminalEvent[] = [];
    terminals.attach(shell.id, 0, (e) => seen.push(e));
    expect(seen.map((e) => e.type)).toEqual(['output', 'live', 'ask']);
  });
});

describe('the ring', () => {
  it('holds the contracts cap of 100,000 lines and drops the oldest first', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    const block = `${'x'.repeat(40)}\n`.repeat(1000);
    for (let i = 0; i < TERMINAL_SCROLLBACK_LINES / 1000 + 20; i++) helper.print(shell.id, block);
    const seen: TerminalEvent[] = [];
    terminals.attach(shell.id, 0, (e) => seen.push(e));
    const lines = seen.map(text).join('').split('\n').length - 1;
    expect(lines).toBeLessThanOrEqual(TERMINAL_SCROLLBACK_LINES);
    expect(lines).toBeGreaterThan(TERMINAL_SCROLLBACK_LINES - 1000);
    expect(seen[0]).toMatchObject({ type: 'reset' });
  });
});

describe('shell marks', () => {
  it('knows a command is running from its start mark, and that it ended from its end mark', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    const cmd = Buffer.from('pnpm dev').toString('base64');
    helper.print(
      shell.id,
      `\u001b]133;A\u0007$ \u001b]133;B\u0007\u001b]133;C;${cmd}\u0007server starting\r\n`,
    );
    expect(terminals.get(shell.id)?.running).toMatchObject({ command: 'pnpm dev' });
    helper.print(shell.id, '\u001b]133;D;0;3200\u0007');
    expect(terminals.get(shell.id)?.running).toBeNull();
  });

  it('reads a mark split across two chunks', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    helper.print(shell.id, '\u001b]133;C;bHM');
    expect(terminals.get(shell.id)?.running).toBeNull();
    helper.print(shell.id, '=\u0007');
    expect(terminals.get(shell.id)?.running).toMatchObject({ command: 'ls' });
  });
});

describe('agent tabs', () => {
  it('stream a run live into one read-only tab named for it, and keep the output when the run ends', async () => {
    const { terminals } = await build();
    const a = terminals.agentTab({ runId: 'run_9', title: 'Haiku, run 0009' });
    const b = terminals.agentTab({ runId: 'run_9', title: 'Haiku, run 0009' });
    expect(b.id).toBe(a.id);
    expect(terminals.list().filter((t) => t.kind === 'agent')).toHaveLength(1);
    const seen: TerminalEvent[] = [];
    terminals.attach(a.id, 0, (e) => seen.push(e));
    a.write('$ pytest\nok\n');
    expect(text(seen.find((e) => e.type === 'output') as TerminalEvent)).toBe('$ pytest\r\nok\r\n');
    a.end(0);
    expect(terminals.get(a.id)).toMatchObject({
      state: 'exited',
      read_only: true,
      title: 'Haiku, run 0009',
      exit_code: 0,
    });
    const late: TerminalEvent[] = [];
    terminals.attach(a.id, 0, (e) => late.push(e));
    expect(late.map(text).join('')).toBe('$ pytest\r\nok\r\n');
  });
});

describe('Stop everything', () => {
  it('stops agent tabs and leaves Your shell running', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    let stopped = 0;
    terminals.agentTab({ runId: 'run_1', title: 't', stop: () => stopped++ });
    expect(terminals.stopPreview()).toEqual({ agentTabs: 1, yourShellOpen: true });
    expect(terminals.stopAgentTabs()).toBe(1);
    expect(stopped).toBe(1);
    expect(helper.closed).toEqual([]);
    expect(terminals.get(shell.id)?.state).toBe('running');
    terminals.input(shell.id, 'still here\r');
    expect(helper.typed).toHaveLength(1);
  });
});

describe('what a terminal prints', () => {
  it('never reaches a log line', async () => {
    const lines: string[] = [];
    setLogTap((l) => lines.push(JSON.stringify(l)));
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    const secret = 'sk-live-SECRET-0123456789';
    helper.print(shell.id, `export KEY=${secret}\r\n`);
    helper.print(shell.id, `\u001b]133;C;${Buffer.from(`echo ${secret}`).toString('base64')}\u0007`);
    terminals.input(shell.id, `echo ${secret}\r`);
    const tab = terminals.agentTab({ runId: 'r', title: 't' });
    tab.write(`${secret}\n`);
    helper.exit(shell.id, 0);
    terminals.close(shell.id);
    await tick();
    expect(lines.length).toBeGreaterThan(0); // it does log: ids, sizes and exit codes
    expect(lines.join('\n')).not.toContain(secret);
    expect(lines.join('\n')).not.toContain('SECRET');
  });
});
