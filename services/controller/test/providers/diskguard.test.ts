/**
 * ------------------------------------------------------------------
 *  Title    |  The node disk guard
 *  Ref      |  RC2 · infra/node/diskguard.sh
 *  ID       |  controller/test
 * ------------------------------------------------------------------
 *  Purpose  |  Warn at 5 GB free, pause writers under 2 GB and resume
 *           |  above 2.5 GB, stop the one process group that wrote the
 *           |  most if space is still short after 30 seconds, and never
 *           |  touch the node's own agent. Every input (free space, who
 *           |  wrote what, which pids are the agent, the signals) is a
 *           |  fake here, so nothing real is frozen or killed.
 * ------------------------------------------------------------------
 */

import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const NODE_DIR = join(__dirname, '..', '..', '..', '..', 'infra', 'node');
const script = join(NODE_DIR, 'diskguard.sh').replace(/\\/g, '/');

function hasBash(): boolean {
  try {
    execFileSync('bash', ['-c', 'true']);
    return true;
  } catch {
    return false;
  }
}

/** Run a snippet with the guard sourced and its inputs faked. */
const run = (body: string): string =>
  execFileSync('bash', ['-c', `source "$0"\nDG_KILL_WAIT_S=0\n${body}`, script], {
    encoding: 'utf8',
  }).trim();

/** dg_step over (free MB, second) pairs; one line of events per step ("-" for none). */
const steps = (pairs: [number, number][]): string[] =>
  run(pairs.map(([mb, s]) => `dg_step ${mb} ${s}; echo "\${DG_EVENTS:--}"`).join('\n')).split('\n');

const GB = 1024;

describe.runIf(hasBash())('the disk guard: the decision', () => {
  it('warns once at 5 GB free, and again only after space came back', () => {
    expect(
      steps([
        [6 * GB, 0],
        [4 * GB, 5],
        [4 * GB, 10],
        [6 * GB, 15],
        [4 * GB, 20],
      ]),
    ).toEqual(['-', 'warn', '-', '-', 'warn']);
  });

  it('pauses under 2 GB and resumes only above 2.5 GB', () => {
    expect(
      steps([
        [3 * GB, 0], // warns
        [Math.round(1.9 * GB), 5], // pauses
        [Math.round(2.2 * GB), 10], // not clear yet: stays paused, nothing happens
        [Math.round(2.4 * GB), 15], // still not clear
        [Math.round(2.5 * GB), 20], // 2.5 GB exactly is clear
        [Math.round(1.9 * GB), 25], // pauses again
      ]).map((s) => s.trim()),
    ).toEqual(['warn', 'pause', '-', '-', 'resume', 'pause']);
  });

  it('stops a writer only after 30 seconds still under 2 GB, then 30 more for the next', () => {
    expect(
      steps([
        [1 * GB, 0], // warn pause
        [1 * GB, 29],
        [1 * GB, 30], // 30 s
        [1 * GB, 59],
        [1 * GB, 60], // 30 s after the stop
      ]),
    ).toEqual(['warn pause', '-', 'stop', '-', 'stop']);
  });

  it('starts the 30 seconds again when space dips back over 2 GB', () => {
    expect(
      steps([
        [1 * GB, 0], // warn pause
        [Math.round(2.2 * GB), 20], // better, still paused
        [1 * GB, 25], // short again: the clock starts here
        [1 * GB, 54],
        [1 * GB, 55],
      ]),
    ).toEqual(['warn pause', '-', '-', '-', 'stop']);
  });

  it('does not stop anything when space came back before 30 seconds', () => {
    expect(
      steps([
        [1 * GB, 0],
        [3 * GB, 20], // clear
        [3 * GB, 40],
      ]),
    ).toEqual(['warn pause', 'resume', '-']);
  });
});

describe.runIf(hasBash())('the disk guard: who it acts on', { timeout: 90_000 }, () => {
  // Fakes: a scan of three groups and the agent. Each scan line is "pid pgid bytes name".
  const fakes = (extra = '') => `
    SIGNALS=""
    dg_signal() { SIGNALS="$SIGNALS $1:$2"; }
    dg_say() { echo "SAY $1 $3"; }
    dg_agent_pids() { echo "100 1"; }
    FREE=1000; SCAN=""
    dg_free_mb() { echo "$FREE"; }
    dg_scan() { printf '%s\\n' "$SCAN"; }
    DG_WARN_MB=${5 * GB}
    TMPDIR="$(mktemp -d)"
    ${extra}
  `;

  it('freezes the groups that are writing, then stops the biggest, in order', () => {
    const out = run(`${fakes()}
      # Before: everyone has written a little.
      FREE=$((4*1024)); DG_NOW=0
      SCAN=$'100 90 1000 bootstrap\\n200 200 1000 hf\\n300 300 1000 vllm\\n400 400 1000 tiny'
      dg_tick
      # Then the disk drops, and hf wrote 900 MB, vllm 5 MB, tiny 10 KB since.
      FREE=1500; DG_NOW=5
      SCAN=$'100 90 5000 bootstrap\\n200 200 943719400 hf\\n300 300 6291456 vllm\\n400 400 11240 tiny'
      dg_tick
      echo "AFTER_PAUSE:$SIGNALS"
      SIGNALS=""
      FREE=1500; DG_NOW=36
      dg_tick
      echo "AFTER_STOP:$SIGNALS"
    `);
    const lines = out.split('\n');
    const afterPause = lines.find((l) => l.startsWith('AFTER_PAUSE:')) ?? '';
    const afterStop = lines.find((l) => l.startsWith('AFTER_STOP:')) ?? '';
    // Writers over 1 MiB are frozen, biggest first; the tiny one and the agent are left alone.
    expect(afterPause.trim()).toBe('AFTER_PAUSE: STOP:200 STOP:300');
    // 30 seconds on, only the biggest writer is stopped (TERM, then CONT, then KILL), and nobody else.
    expect(afterStop.trim()).toBe('AFTER_STOP: TERM:200 CONT:200 KILL:200');
    expect(out).toContain('SAY error Disk space stayed under 2 GB for 30 seconds');
    expect(out).toContain('Stopped hf (process group 200)');
  });

  it('never freezes or stops a group that holds the agent, however much it wrote', () => {
    const out = run(`${fakes()}
      FREE=$((4*1024)); DG_NOW=0
      SCAN=$'100 90 1000 bootstrap\\n101 90 1000 vllm_in_agents_group\\n200 200 1000 hf'
      dg_tick
      FREE=900; DG_NOW=5
      # The agent's group (90) wrote by far the most; the hf group wrote a little.
      SCAN=$'100 90 90000000000 bootstrap\\n101 90 90000000000 vllm_in_agents_group\\n200 200 5000000 hf'
      dg_tick
      FREE=900; DG_NOW=40
      dg_tick
      echo "SIGNALS:$SIGNALS"
    `);
    const sig = (out.split('\n').find((l) => l.startsWith('SIGNALS:')) ?? '').trim();
    expect(sig).not.toMatch(/:90\b/);
    expect(sig).toBe('SIGNALS: STOP:200 TERM:200 CONT:200 KILL:200');
  });

  it('stops nothing, and says so, when only the agent was writing', () => {
    const out = run(`${fakes()}
      FREE=$((4*1024)); DG_NOW=0
      SCAN=$'100 90 1000 bootstrap'
      dg_tick
      FREE=900; DG_NOW=5
      SCAN=$'100 90 99999999 bootstrap'
      dg_tick
      FREE=900; DG_NOW=36
      dg_tick
      echo "SIGNALS:[$SIGNALS]"
    `);
    expect(out).toContain('SIGNALS:[]');
    expect(out).toContain('nothing was writing, so nothing was stopped');
  });

  it('lets the paused groups carry on when space is back above 2.5 GB', () => {
    const out = run(`${fakes()}
      FREE=$((4*1024)); DG_NOW=0
      SCAN=$'200 200 1000 hf'
      dg_tick
      FREE=1500; DG_NOW=5
      SCAN=$'200 200 90000000 hf'
      dg_tick
      SIGNALS=""
      FREE=$((3*1024)); DG_NOW=10
      dg_tick
      echo "SIGNALS:$SIGNALS"
    `);
    expect(out).toContain('SIGNALS: CONT:200');
  });

  it('reads nothing from /proc while there is plenty of space', () => {
    const out = run(`${fakes()}
      SCANS=0
      dg_scan() { SCANS=$((SCANS+1)); }
      FREE=$((50*1024)); DG_NOW=0
      dg_tick; dg_tick
      echo "SCANS:$SCANS SIGNALS:[$SIGNALS]"
    `);
    expect(out).toContain('SCANS:0 SIGNALS:[]');
  });

  it('puts the node agent in the list it protects, with its parents', () => {
    const out = run(`
      ANCILE_AGENT_PIDS="4242"
      dg_agent_pids
    `);
    const pids = out.split(/\s+/);
    expect(pids).toContain('4242');
    expect(pids).toContain('1');
  });
});
