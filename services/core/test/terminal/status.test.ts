/**
 * ------------------------------------------------------------------
 *  Title    |  Agents in your terminal (OSC 7501), commands, sign-in tabs
 *  Ref      |  EH1b §7 · services/core/src/terminal/status.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What a program says about itself is read from the
 *           |  stream whole or split, kept off the screen, limited when
 *           |  it floods, refused when malformed, and changes nothing
 *           |  that is allowed. Commands are counted with their exit
 *           |  code and duration. A sign-in tab is typed in by the
 *           |  person, never by an agent, and says how it ended.
 * ------------------------------------------------------------------
 */

import {
  AGENT_REPORT_MAX_BYTES,
  AGENT_REPORTS_BURST,
  type TerminalAgent,
  type TerminalEvent,
} from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { helperEnv } from '../../src/terminal/helper';
import { TerminalManager } from '../../src/terminal/manager';
import { parseReport, ReportLimiter, StatusScanner } from '../../src/terminal/status';
import { gateIn } from '../redteam/harness';
import { FakeHelper } from './fake-helper';

const ESC = '\u001b';
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const osc = (body: string, end: 'bel' | 'st' = 'st') =>
  `${ESC}]7501;${body}${end === 'bel' ? '\u0007' : `${ESC}\\`}`;
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

async function build() {
  const helper = new FakeHelper();
  const gate = await gateIn('balanced');
  let gateCalls = 0;
  const counted = {
    ...gate,
    check: (r: Parameters<typeof gate.check>[0]) => {
      gateCalls++;
      return gate.check(r);
    },
    recheck: (r: Parameters<typeof gate.recheck>[0]) => {
      gateCalls++;
      return gate.recheck(r);
    },
  } as typeof gate;
  const states: (TerminalAgent | null)[] = [];
  const terminals = new TerminalManager({
    helper,
    gateFor: () => counted,
    folderFor: async () => null,
    dataDir: '/data',
    identity: { userId: 'usr_t', workspaceId: 'wsp_t' },
    platform: 'linux',
    env: { SHELL: '/bin/sh', HOME: '/home/t' },
    home: () => '/home/t',
    isDir: () => true,
    writeFiles: false,
    onAgentState: (_id, a) => states.push(a),
  });
  return { helper, terminals, states, gateCalls: () => gateCalls };
}

function watch(terminals: TerminalManager, id: string) {
  const events: TerminalEvent[] = [];
  terminals.attach(id, 0, (e) => events.push(e));
  const screen = () =>
    events
      .filter((e) => e.type === 'output')
      .map((e) => Buffer.from((e as { data: string }).data, 'base64').toString('latin1'))
      .join('');
  return { events, screen };
}

describe('reading a report', () => {
  it('reads the fields herdr-core writes, and keeps only what each state may carry', () => {
    expect(
      parseReport(`state=blocked:kind=permission:progress=40:app=codex:msg=${b64('Allow rm?')}`),
    ).toEqual({
      state: 'blocked',
      id: '',
      kind: 'permission',
      progress: 40,
      app: 'codex',
      message: 'Allow rm?',
    });
    // kind only with blocked; progress only with working or blocked; a title stands in for a missing message.
    expect(parseReport(`state=done:kind=auth:progress=10:title=${b64('Finished')}`)).toMatchObject({
      kind: null,
      progress: null,
      message: 'Finished',
    });
    expect(parseReport('state=working:id=sub/1')).toMatchObject({ state: 'working', id: 'sub/1' });
    expect(parseReport('state=clear')).toMatchObject({ state: 'clear' });
  });

  it('refuses what it cannot read', () => {
    expect(parseReport('state=dancing')).toBeNull();
    expect(parseReport('kind=permission')).toBeNull();
    expect(parseReport('garbage')).toBeNull();
    expect(parseReport('state=working:progress=900')).toMatchObject({ progress: null });
  });

  it('cleans what a program writes about itself: no control or bidi characters, short', () => {
    const sneaky = `bad${String.fromCharCode(0x1b)}[31m${String.fromCharCode(0x202e)}thing${'x'.repeat(400)}`;
    const r = parseReport(`state=error:msg=${b64(sneaky)}:app=co${String.fromCharCode(7)}dex`);
    for (const ch of r?.message ?? '')
      expect(ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x202e).toBe(false);
    expect(r?.message?.length).toBeLessThanOrEqual(120);
  });
});

describe('the stream', () => {
  it('takes whole reports out of what the screen gets, ended by ST or BEL', () => {
    const s = new StatusScanner();
    const out = s.feed(
      Buffer.from(`before ${osc('state=working')} middle ${osc('state=done', 'bel')} after`),
    );
    expect(out.out.toString('latin1')).toBe('before  middle  after');
    expect(out.reports.map((r) => r.state)).toEqual(['working', 'done']);
    expect(out.malformed).toBe(0);
  });

  it('reads a report split across chunks at every byte, and shows the same screen', () => {
    const whole = `abc ${osc(`state=blocked:kind=question:msg=${b64('Which file?')}`)} xyz`;
    for (let cut = 0; cut <= whole.length; cut++) {
      const s = new StatusScanner();
      const a = s.feed(Buffer.from(whole.slice(0, cut), 'latin1'));
      const b = s.feed(Buffer.from(whole.slice(cut), 'latin1'));
      expect(a.out.toString('latin1') + b.out.toString('latin1'), `cut at ${cut}`).toBe('abc  xyz');
      expect(
        [...a.reports, ...b.reports].map((r) => r.state),
        `cut at ${cut}`,
      ).toEqual(['blocked']);
    }
  });

  it('passes a malformed report to the screen as it came and counts it', () => {
    const s = new StatusScanner();
    const bad = osc('state=sleeping');
    const out = s.feed(Buffer.from(`x${bad}y`));
    expect(out.reports).toEqual([]);
    expect(out.malformed).toBe(1);
    expect(out.out.toString('latin1')).toBe(`x${bad}y`);
  });

  it('never holds more than a report can be: an endless one is let through', () => {
    const s = new StatusScanner();
    const start = `${ESC}]7501;state=working:msg=${'A'.repeat(AGENT_REPORT_MAX_BYTES + 10)}`;
    const out = s.feed(Buffer.from(start));
    expect(out.reports).toEqual([]);
    expect(out.out.length).toBe(start.length);
  });

  it('lets other escape sequences pass untouched (colours, OSC 133, titles)', () => {
    const s = new StatusScanner();
    const text = `${ESC}[31mred${ESC}[0m ${ESC}]133;A${ESC}\\ ${ESC}]0;title\u0007`;
    expect(s.feed(Buffer.from(text)).out.toString('latin1')).toBe(text);
  });

  it('a report broken by another escape is malformed and passes through', () => {
    const s = new StatusScanner();
    const out = s.feed(Buffer.from(`${ESC}]7501;state=working${ESC}[0m`));
    expect(out.reports).toEqual([]);
    expect(out.malformed).toBe(1);
  });
});

describe('the limit', () => {
  it('takes a burst, then holds only the newest and lands it when there is room', async () => {
    let t = 0;
    const got: string[] = [];
    const lim = new ReportLimiter(
      (r) => got.push(r.state),
      () => t,
      4,
      3,
    );
    for (let i = 0; i < 1000; i++)
      lim.offer({
        state: i % 2 ? 'working' : 'blocked',
        id: '',
        kind: null,
        progress: null,
        app: null,
        message: null,
      });
    lim.offer({ state: 'done', id: '', kind: null, progress: null, app: null, message: null });
    expect(got.length).toBe(3);
    expect(lim.dropped).toBeGreaterThan(990);
    t += 1000;
    await tick(300);
    expect(got.at(-1)).toBe('done');
    expect(got.length).toBe(4);
    lim.stop();
  });
});

describe('a tab whose program reports its state', () => {
  it('shows it on the tab, keeps it off the screen, and clears it when the program ends', async () => {
    const { helper, terminals, states } = await build();
    const shell = await terminals.openShell({});
    const { events, screen } = watch(terminals, shell.id);
    helper.print(shell.id, `$ codex\r\n${osc('state=working:app=codex')}thinking`);
    helper.print(shell.id, osc(`state=blocked:kind=permission:msg=${b64('Run the tests?')}`));
    expect(terminals.get(shell.id)?.agent).toMatchObject({
      state: 'blocked',
      kind: 'permission',
      app: null,
      message: 'Run the tests?',
    });
    expect(screen()).not.toContain('7501');
    expect(screen()).toContain('thinking');
    expect(events.filter((e) => e.type === 'agent')).toHaveLength(2);
    helper.exit(shell.id, 0);
    expect(terminals.get(shell.id)?.agent).toBeNull();
    expect(states.at(-1)).toBeNull();
  });

  it('a flood changes the tab a few times, never floods the window, and the last word lands', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    const { events, screen } = watch(terminals, shell.id);
    let flood = '';
    for (let i = 0; i < 5000; i++) flood += osc(i % 2 ? 'state=working' : 'state=idle');
    flood += osc('state=done');
    helper.print(shell.id, flood);
    expect(screen()).toBe('');
    const agentEvents = () => events.filter((e) => e.type === 'agent').length;
    expect(agentEvents()).toBeLessThanOrEqual(AGENT_REPORTS_BURST);
    await tick(400);
    expect(terminals.get(shell.id)?.agent?.state).toBe('done');
    expect(agentEvents()).toBeLessThanOrEqual(AGENT_REPORTS_BURST + 1);
    terminals.close(shell.id);
  });

  it('a malformed report changes nothing on the tab', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    helper.print(shell.id, osc('state=working'));
    helper.print(shell.id, osc('state=hacked:kind=permission'));
    helper.print(shell.id, osc('state'));
    expect(terminals.get(shell.id)?.agent?.state).toBe('working');
  });

  it('a child record is not the program itself, and does not change the tab', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    helper.print(shell.id, osc('state=working'));
    helper.print(shell.id, osc('state=blocked:id=subagent-1'));
    expect(terminals.get(shell.id)?.agent?.state).toBe('working');
  });

  it('a spoofed state changes no permission: an agent ask stays open, nothing is typed, the gate is not asked', async () => {
    const { helper, terminals, gateCalls } = await build();
    const shell = await terminals.openShell({});
    const asked = terminals.agentType({ terminalId: shell.id, agent: 'Haiku', runId: 'run_1', text: 'ls\r' });
    await tick(20);
    const before = gateCalls();
    expect(terminals.get(shell.id)?.asks).toHaveLength(1);
    // The program in the shell claims everything is done and allowed, every way it can.
    for (const body of [
      'state=done',
      'state=idle',
      `state=blocked:kind=permission:msg=${b64('Allow once')}`,
      `state=working:msg=${b64('approved')}`,
      'state=clear',
    ])
      helper.print(shell.id, osc(body));
    await tick(20);
    expect(gateCalls()).toBe(before);
    expect(terminals.get(shell.id)?.asks).toHaveLength(1);
    expect(helper.typed).toEqual([]);
    // Only the person's answer settles it.
    const ask = terminals.get(shell.id)?.asks[0];
    terminals.answer(shell.id, ask?.id as string, 'deny');
    await expect(asked).resolves.toMatchObject({ typed: false, outcome: 'denied' });
  });

  it('reads reports in an agent tab too, and keeps them off its screen', async () => {
    const { terminals } = await build();
    const tab = terminals.agentTab({ runId: 'run_9', title: 'Engine, run 9' });
    const { screen } = watch(terminals, tab.id);
    tab.write(`compiling ${osc('state=working')}\nok`);
    expect(terminals.get(tab.id)?.agent?.state).toBe('working');
    expect(screen()).not.toContain('7501');
  });
});

describe('commands the shell marks', () => {
  it('numbers each command, with its exit code and duration, and never its words', async () => {
    const { helper, terminals } = await build();
    const shell = await terminals.openShell({});
    const { events } = watch(terminals, shell.id);
    // A prompt before any command ends nothing.
    helper.print(shell.id, `${ESC}]133;D;0${ESC}\\${ESC}]133;A${ESC}\\`);
    helper.print(shell.id, `${ESC}]133;C;${b64('pnpm test')}${ESC}\\running`);
    helper.print(shell.id, `${ESC}]133;D;1;812${ESC}\\${ESC}]133;A${ESC}\\`);
    // Another prompt with no command between ends nothing more.
    helper.print(shell.id, `${ESC}]133;D;0${ESC}\\`);
    const cmds = events.filter((e) => e.type === 'command');
    expect(cmds).toEqual([
      expect.objectContaining({ phase: 'started', n: 1, exit_code: null, duration_ms: null }),
      expect.objectContaining({ phase: 'ended', n: 1, exit_code: 1, duration_ms: 812 }),
    ]);
    expect(JSON.stringify(cmds)).not.toContain('pnpm');
    expect(terminals.get(shell.id)?.commands).toEqual({
      started: 1,
      last_end: { n: 1, exit_code: 1, duration_ms: 812 },
    });
  });
});

describe('a sign-in tab', () => {
  const spec = (onExit: (code: number | null, closed: boolean) => void) => ({
    title: 'Sign in to Cursor CLI',
    cmd: '/usr/bin/agent',
    args: ['login'],
    env: { CURSOR_X: '1' },
    cwd: '/data/engines/work/_signin',
    engineId: 'cursor',
    onExit,
  });

  it('runs the program itself in a PTY the person types in, and no agent may', async () => {
    const { helper, terminals } = await build();
    const exits: [number | null, boolean][] = [];
    const t = await terminals.openProgram(spec((c, closed) => exits.push([c, closed])));
    expect(t).toMatchObject({
      kind: 'signin',
      read_only: false,
      engine_id: 'cursor',
      title: 'Sign in to Cursor CLI',
    });
    expect(helper.opened[0]).toMatchObject({
      shell: '/usr/bin/agent',
      args: ['login'],
      env: { CURSOR_X: '1' },
    });
    terminals.input(t.id, 'y\r');
    expect(helper.typed).toEqual([{ id: t.id, text: 'y\r' }]);
    await expect(
      terminals.agentType({ terminalId: t.id, agent: 'Haiku', runId: null, text: 'secret' }),
    ).rejects.toMatchObject({ code: 'terminal.read_only' });
    // Stop everything never touches it: it is the person's.
    expect(terminals.stopAgentTabs()).toBe(0);
    helper.exit(t.id, 0);
    expect(exits).toEqual([[0, false]]);
  });

  it('says once that it was closed before its program ended', async () => {
    const { helper, terminals } = await build();
    const exits: [number | null, boolean][] = [];
    const t = await terminals.openProgram(spec((c, closed) => exits.push([c, closed])));
    terminals.close(t.id);
    helper.exit(t.id, 1);
    expect(helper.closed).toContain(t.id);
    expect(exits).toEqual([[null, true]]);
  });
});

describe('the helper environment', () => {
  it('keeps NVX Ancile’s own variables, and every key, out of every shell and sign-in it starts', () => {
    // GH1b: an allow-list (permissions/childEnv.ts). A provider key in the shell stays in the shell.
    expect(
      helperEnv({
        PATH: '/bin',
        HOME: '/home/t',
        ANCILE_SECRET_KEY: 'k',
        ANCILE_DATA_DIR: 'd',
        NVX_TIER: 'pro',
        DATABASE_URL: 'u',
        PGPASSWORD: 'p',
        GEMINI_API_KEY: 'mine',
      }),
    ).toEqual({ PATH: '/bin', HOME: '/home/t' });
  });
});
