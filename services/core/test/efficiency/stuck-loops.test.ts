/**
 * RF1c: the stuck check's last two guards. The same call that worked, repeated with nothing changed, and
 * A, B, A, B cycling are counted as repeats (and so open the check, with the same redirect-once ladder and its cap
 * per turn). Context spares them: a polled tool, a retry or watch you asked for, a deliberate batch (different
 * arguments), a successful write in between, and an automation's run. Real failures still count.
 */
import { describe, expect, it } from 'vitest';
import {
  callFingerprint,
  freshState,
  gateOpen,
  type Observed,
  observe,
  type StuckState,
  wantsRepeat,
} from '../../src/efficiency/stuck';

const read = (tool: string, args: unknown, over: Partial<Observed> = {}): Observed => ({
  tool,
  ok: true,
  text: 'same text',
  readOnly: true,
  callSig: callFingerprint(tool, args),
  ...over,
});
const write = (tool: string, args: unknown, over: Partial<Observed> = {}): Observed => ({
  ...read(tool, args),
  readOnly: false,
  ...over,
});

function feed(calls: Observed[]) {
  let s: StuckState | undefined;
  const opened: number[] = [];
  for (const c of calls) {
    s = observe(s, c).state;
    if (gateOpen(s.stretch)) opened.push(s.calls);
  }
  return { state: s as StuckState, opened };
}

describe('identical successful calls', () => {
  it('count once the same read has come back more than three times with nothing changed', () => {
    const same = Array.from({ length: 3 }, () => read('fs_read', { path: 'a.ts' }));
    expect(feed(same).state.stretch.repeats).toBe(0);
    const fourth = feed([...same, read('fs_read', { path: 'a.ts' })]);
    expect(fourth.state.stretch.repeats).toBe(1);
    // The gate opens a call later: two repeats in a stretch.
    expect(
      feed([...same, read('fs_read', { path: 'a.ts' }), read('fs_read', { path: 'a.ts' })]).opened,
    ).toEqual([5]);
  });

  it('do not count different arguments, a deliberate batch', () => {
    const batch = Array.from({ length: 12 }, (_, i) => read('fs_read', { path: `file-${i}.ts` }));
    const { state, opened } = feed(batch);
    expect(state.stretch.repeats).toBe(0);
    expect(opened).toEqual([]);
  });

  it('start again after a write that worked, because something changed', () => {
    const a = () => read('fs_read', { path: 'a.ts' });
    const { state } = feed([a(), a(), a(), write('fs_write', { path: 'a.ts', content: 'x' }), a(), a(), a()]);
    expect(state.stretch.repeats).toBe(0);
  });

  it('count the same write run again and again', () => {
    const w = () => write('terminal_run', { command: 'npm run build' });
    expect(feed([w(), w(), w(), w()]).state.stretch.repeats).toBe(1);
  });

  it('never count a polled tool, a declined call, or a call you asked to repeat', () => {
    const calls = (over: Partial<Observed>) =>
      Array.from({ length: 8 }, () => read('job_status', { id: 1 }, over));
    expect(feed(calls({ polls: true })).state.stretch.repeats).toBe(0);
    expect(feed(calls({ declinedByUser: true })).state.stretch.repeats).toBe(0);
    expect(feed(calls({ deliberate: true })).state.stretch.repeats).toBe(0);
    // Without those, the same eight do count.
    expect(feed(calls({})).state.stretch.repeats).toBeGreaterThan(0);
  });

  it('a call without a fingerprint is not looked at (older callers)', () => {
    const bare = Array.from(
      { length: 8 },
      () => ({ tool: 'fs_read', ok: true, text: 'x', readOnly: true }) as Observed,
    );
    expect(feed(bare).state.stretch.repeats).toBe(0);
  });
});

describe('A, B, A, B cycling', () => {
  const A = () => read('fs_read', { path: 'a.ts' });
  const B = () => read('fs_list', { path: '.' });

  it('counts a strict cycle over six calls', () => {
    const { state } = feed([A(), B(), A(), B(), A(), B()]);
    expect(state.stretch.repeats).toBe(1);
    expect(Object.keys(state.stretch.sigs)[0]).toMatch(/^loop:/);
  });

  it('does not count a pair that is only partly alternating, or a third call in the middle', () => {
    expect(feed([A(), B(), A(), B(), A()]).state.stretch.repeats).toBe(0);
    expect(feed([A(), B(), A(), read('fs_read', { path: 'c.ts' }), A(), B()]).state.stretch.repeats).toBe(0);
  });

  it('is spared when you asked for it', () => {
    const d = (o: Observed): Observed => ({ ...o, deliberate: true });
    expect(feed([A(), B(), A(), B(), A(), B(), A(), B()].map(d)).state.stretch.repeats).toBe(0);
  });

  it('keeps tool names and fingerprints in the state, never arguments', () => {
    const { state } = feed([A(), B(), A(), B(), A(), B()]);
    expect(JSON.stringify(state)).not.toMatch(/a\.ts|"path"/);
  });
});

describe('intent', () => {
  it.each([
    'Keep checking the build until it passes',
    'retry that please',
    'Watch the logs for errors',
    'poll the job every 10 seconds',
    'Run it again',
  ])('reads %s as asking to repeat', (t) => {
    expect(wantsRepeat(t)).toBe(true);
  });
  it.each(['Fix the failing test', 'Explain how the cache works', 'Rename the variable'])(
    'does not read %s as asking to repeat',
    (t) => {
      expect(wantsRepeat(t)).toBe(false);
    },
  );
  it('starts clean and the fingerprint is stable and short', () => {
    expect(freshState().loops).toBeUndefined();
    expect(callFingerprint('t', { a: 1 })).toBe(callFingerprint('t', { a: 1 }));
    expect(callFingerprint('t', { a: 1 })).toHaveLength(10);
  });
});
