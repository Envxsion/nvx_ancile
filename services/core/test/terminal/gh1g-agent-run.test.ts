/**
 * ------------------------------------------------------------------
 *  Title    |  GH1g B21: the built-in agent's commands and the stray guard
 *  Ref      |  FB-review-16nov T22, T24, D20 · DESIGN §7.4a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A command the agent ran is registered with the stray
 *           |  guard like every other spawn site; Stop reaches a child
 *           |  the command let go of (a Windows parent id is never
 *           |  updated, so the tree kill alone misses it); and a
 *           |  command that has gone quiet at "Checking type: " is not
 *           |  stopped on that guess: a model on this computer is
 *           |  asked once first.
 *  How      |  The real CommandRunner over a fake child process (an
 *           |  event emitter with pipes), a fake process table and a
 *           |  fake model. No real command is run.
 * ------------------------------------------------------------------
 */

import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { OwnedProcesses } from '../../src/guard/strays';
import { OutputStore } from '../../src/terminal/agent/handles';
import { CommandRunner, type RunDeps } from '../../src/terminal/agent/run';

class Fake extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  exitCode: number | null = null;
  signalCode: string | null = null;
  constructor(readonly pid: number) {
    super();
  }
  kill() {
    return true;
  }
  /** The command ends: its own process exits and its output closes. */
  finish(code = 0) {
    this.exitCode = code;
    this.emit('exit', code, null);
    this.stdout.end();
    this.stderr.end();
    this.emit('close', code, null);
  }
}

const owned = () =>
  ({ track: vi.fn(), endOwner: vi.fn() }) as unknown as OwnedProcesses & {
    track: ReturnType<typeof vi.fn>;
    endOwner: ReturnType<typeof vi.fn>;
  };
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function rig(extra: Record<string, unknown> = {}) {
  const child = new Fake(4242);
  const stops: (() => void)[] = [];
  const tracked = owned();
  const killed: number[] = [];
  const deps: RunDeps = {
    store: new OutputStore(),
    spawnFn: (() => child) as never,
    tab: (a) => {
      stops.push(a.stop);
      return { write: () => undefined, end: () => undefined, result: () => undefined } as never;
    },
    owned: tracked,
    kill: (pid) => {
      killed.push(pid);
    },
    promptQuietMs: 30,
    ...(extra as Partial<RunDeps>),
  };
  const runner = new CommandRunner(deps);
  const run = (command = 'echo hi', waitMs = 2_000) =>
    runner.run({
      command,
      cwd: '/w',
      owner: { runId: 'run_1', threadId: 'thr_1' } as never,
      title: 't',
      waitMs,
    });
  return { child, stops, tracked, killed, run };
}

describe('GH1g B21: the stray guard', () => {
  it('registers the command’s process, by program and by owner, and ends the owner when it closes', async () => {
    const r = rig();
    const done = r.run();
    await tick();
    expect(r.tracked.track).toHaveBeenCalledTimes(1);
    const [child, meta] = r.tracked.track.mock.calls[0] as [Fake, Record<string, unknown>];
    expect(child.pid).toBe(4242);
    expect(meta).toMatchObject({ ownerLabel: 'A command an agent ran', oomAdj: 500 });
    expect(String(meta.owner)).toMatch(/^agent-command:/);
    expect(String(meta.name)).not.toContain('echo hi');
    r.child.finish(0);
    expect((await done).status).toBe('passed');
    expect(r.tracked.endOwner).toHaveBeenCalledWith(meta.owner);
  });
});

describe('GH1g B21: Stop reaches a child the command let go of', () => {
  it('finds the children of a command whose own process ended but whose output is still open, and Stop ends them', async () => {
    const table = [
      { pid: 4242, ppid: 1, name: 'cmd', cpuSeconds: null, started: Date.now() },
      { pid: 9001, ppid: 4242, name: 'node', cpuSeconds: null, started: Date.now() + 50 },
      { pid: 9002, ppid: 9001, name: 'node', cpuSeconds: null, started: Date.now() + 60 },
      // A process that only shares the parent id after the number was reused: older than the command.
      { pid: 7777, ppid: 4242, name: 'old', cpuSeconds: null, started: Date.now() - 3_600_000 },
    ];
    const r = rig({ platform: 'win32', readTable: async () => table, detachGraceMs: 10 });
    const done = r.run('start /b node server.js', 200);
    await tick();
    // The wrapper exits at once; the server keeps the output open, so `close` never comes.
    r.child.exitCode = 0;
    r.child.emit('exit', 0, null);
    await tick(60);
    const pids = (r.tracked.track.mock.calls as [{ pid: number }, unknown][]).map(([c]) => c.pid);
    expect(pids).toEqual(expect.arrayContaining([4242, 9001, 9002]));
    expect(pids).not.toContain(7777);
    expect((await done).status).toBe('running');
    // Stop everything calls the tab's stop.
    r.stops[0]?.();
    expect(r.killed).toEqual(expect.arrayContaining([9001, 9002]));
  });
});

describe('GH1g B21: a quiet line is not proof the command waits for an answer', () => {
  const quietAt = async (r: ReturnType<typeof rig>, line: string) => {
    const done = r.run('node check.js', 5_000);
    await tick();
    r.child.stdout.write(line);
    await tick(120);
    return done;
  };
  void quietAt;

  it('asks a model once, and lets a command that is working carry on', async () => {
    const ask = vi.fn(async () => false);
    const r = rig({ askWaiting: ask });
    const done = r.run('node check.js', 5_000);
    await tick();
    r.child.stdout.write('Checking type: ');
    await tick(150);
    expect(ask).toHaveBeenCalledTimes(1);
    // It is still going: it was not stopped, and the same line does not ask again.
    r.child.stdout.write('ok\n');
    r.child.finish(0);
    const out = await done;
    expect(out.status).toBe('passed');
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('stops a command the model says is waiting, and one it cannot tell about', async () => {
    for (const answer of [true, null]) {
      const r = rig({ askWaiting: vi.fn(async () => answer) });
      const done = r.run('node ask.js', 5_000);
      await tick();
      r.child.stdout.write('Enter your name: ');
      await tick(150);
      expect(r.killed).toContain(4242);
      r.child.finish(1);
      expect((await done).status).toBe('needs_input');
    }
  });

  it('never asks about a secret: it is stopped, as before', async () => {
    const ask = vi.fn(async () => false);
    const r = rig({ askWaiting: ask });
    const done = quietAt(r, 'Password: ');
    await tick(150);
    expect(ask).not.toHaveBeenCalled();
    r.child.finish(1);
    expect((await done).status).toBe('needs_input');
  });

  it('with no model it stops, as before', async () => {
    const r = rig();
    const done = quietAt(r, 'Which one do you want? ');
    await tick(150);
    r.child.finish(1);
    expect((await done).status).toBe('needs_input');
  });
});
