/**
 * ------------------------------------------------------------------
 *  Title    |  The limited shell when ancile-pty is absent
 *  Ref      |  UX2 item 4 (spec UX2)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A browser dev run has no terminal helper until it is
 *           |  built. The terminal must still open a shell and say
 *           |  what is limited, not stop at a build command.
 *  How      |  ProcessHelper with no binary uses the pipe shell: the
 *           |  program under test is node itself (an echo script), so
 *           |  nothing depends on the machine's shells. With a binary
 *           |  present the limited shell is not used; with the
 *           |  fallback turned off the old "missing" answer stands.
 * ------------------------------------------------------------------
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
  HELPER_MISSING_HINT,
  type HelperEvent,
  type OpenRequest,
  ProcessHelper,
} from '../../src/terminal/helper';
import { LIMITED_HINT, PipeShellHelper } from '../../src/terminal/pipeShell';

const ECHO = ['-e', "process.stdin.on('data',d=>process.stdout.write('got:'+d))"];
const open = (id: string): OpenRequest => ({
  id,
  cwd: null,
  shell: process.execPath,
  args: ECHO,
  env: {},
  cols: 80,
  rows: 24,
});

const toText = (events: HelperEvent[], id: string) =>
  events
    .filter((e): e is Extract<HelperEvent, { type: 'output' }> => e.type === 'output' && e.id === id)
    .map((e) => Buffer.from(e.data, 'base64').toString('utf8'))
    .join('');

async function until(fn: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const helpers: ProcessHelper[] = [];
afterEach(() => {
  for (const h of helpers.splice(0)) h.stop();
});

describe('with no terminal helper built', () => {
  it('says ok with what is limited, instead of "missing"', () => {
    const h = new ProcessHelper(() => null);
    helpers.push(h);
    expect(h.status()).toEqual({ state: 'ok', limited: LIMITED_HINT });
    expect(LIMITED_HINT).toMatch(/one line at a time/);
    expect(LIMITED_HINT).toMatch(/no full-screen programs/);
  });

  it('opens a shell, says plainly what is limited in the tab, echoes typing and runs a line', async () => {
    const h = new ProcessHelper(() => null);
    helpers.push(h);
    const events: HelperEvent[] = [];
    h.onEvent((e) => events.push(e));
    await h.start();
    h.open(open('t1'));
    expect(events[0]).toEqual({ type: 'opened', id: 't1' });
    expect(toText(events, 't1')).toMatch(/Limited terminal: the terminal helper is not built here/);
    expect(toText(events, 't1')).toMatch(/cargo build -p ancile-pty/);
    h.input('t1', Buffer.from('hello'));
    expect(toText(events, 't1')).toContain('hello');
    h.input('t1', Buffer.from('\r'));
    await until(() => toText(events, 't1').includes('got:hello'));
  });

  it('edits the line (Backspace, Ctrl+U), drops arrow keys, and ends on Ctrl+D', async () => {
    const h = new ProcessHelper(() => null);
    helpers.push(h);
    const events: HelperEvent[] = [];
    h.onEvent((e) => events.push(e));
    h.open(open('t2'));
    h.input('t2', Buffer.from('abx\u007fc\u001b[A\r'));
    await until(() => toText(events, 't2').includes('got:abc'));
    h.input('t2', Buffer.from('zzz\u0015ok\r'));
    await until(() => toText(events, 't2').includes('got:ok'));
    h.input('t2', Buffer.from('\u0004'));
    await until(() => events.some((e) => e.type === 'exit' && e.id === 't2'));
  });

  it('Ctrl+C replaces the shell in the same tab and says so', async () => {
    const h = new ProcessHelper(() => null);
    helpers.push(h);
    const events: HelperEvent[] = [];
    h.onEvent((e) => events.push(e));
    h.open(open('t3'));
    h.input('t3', Buffer.from('\u0003'));
    expect(toText(events, 't3')).toMatch(/Interrupted\. Started a new shell/);
    h.input('t3', Buffer.from('again\r'));
    await until(() => toText(events, 't3').includes('got:again'));
    expect(events.some((e) => e.type === 'exit')).toBe(false);
  });

  it('close ends the shell without an exit event', async () => {
    const h = new ProcessHelper(() => null);
    helpers.push(h);
    const events: HelperEvent[] = [];
    h.onEvent((e) => events.push(e));
    h.open(open('t4'));
    h.close('t4');
    await new Promise((r) => setTimeout(r, 150));
    expect(events.some((e) => e.type === 'exit')).toBe(false);
  });

  it('a program that is not there is an error for that tab, not a silent one', async () => {
    const h = new PipeShellHelper();
    const events: HelperEvent[] = [];
    h.onEvent((e) => events.push(e));
    h.open({ ...open('t5'), shell: 'ancile-no-such-program', args: [] });
    await until(() => events.some((e) => e.type === 'error' && e.id === 't5'));
  });
});

describe('with the terminal helper built', () => {
  it('says plain ok and does not use the limited shell', () => {
    const calls: string[] = [];
    const spy = new PipeShellHelper();
    spy.open = (r) => void calls.push(r.id);
    const h = new ProcessHelper(() => process.execPath, { fallback: spy });
    helpers.push(h);
    expect(h.status()).toEqual({ state: 'ok' });
    h.open(open('t6'));
    expect(calls).toEqual([]);
  });
});

describe('with the fallback turned off', () => {
  it('keeps the old answer: missing, with the build hint', () => {
    const h = new ProcessHelper(() => null, { fallback: false });
    expect(h.status()).toEqual({ state: 'missing', hint: HELPER_MISSING_HINT });
  });
});
