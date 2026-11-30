/**
 * ------------------------------------------------------------------
 *  Title    |  The Wake now words
 *  Ref      |  roadmap CM3, CM2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A number Core did not know is never shown as a fact; the
 *           |  cap changes the button; a machine with no MAC address has
 *           |  no button; a subnet warning is said.
 *  How      |  Pure functions only; no network.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { wakeView } from '../src/compute/WakeNotice';
import { subnetWords } from '../src/compute/WakeSettings';
import { costWords, startWords, type WakeLine, wakeWords } from '../src/compute/wake';

const line = (over: Partial<WakeLine> = {}): WakeLine => ({
  node_id: 'n1',
  name: 'RunPod A6000',
  local: false,
  state: 'asleep',
  can_wake: true,
  start_s: 118,
  hourly_rate: 0.79,
  idle_minutes: 10,
  estimate_usd: 0.02,
  grace_minutes: 10,
  cap: null,
  failure: null,
  operation_id: null,
  ...over,
});

describe('the words in the brackets', () => {
  it('say the node own start time and cost', () => {
    expect(wakeWords(line())).toBe(' (about 2 min, about $0.02 until idle)');
  });
  it('leave out what Core did not know', () => {
    expect(wakeWords(line({ start_s: null, estimate_usd: null }))).toBe('');
    expect(wakeWords(line({ estimate_usd: null }))).toBe(' (about 2 min)');
    expect(wakeWords(line({ start_s: null }))).toBe(' (about $0.02 until idle)');
  });
  it('call a machine on your network free', () => {
    expect(wakeWords(line({ local: true, estimate_usd: 0 }))).toBe(' (about 2 min, free)');
  });
  it('never round a rented node down to nothing', () => {
    expect(costWords(0.001)).toBe('about $0.01');
    expect(startWords(40)).toBe('about 40 s');
  });
});

describe('the line', () => {
  it('offers Wake now with the numbers when asleep', () => {
    const v = wakeView(line());
    expect(v.kind).toBe('asleep');
    expect(v.button).toBe('Wake now (about 2 min, about $0.02 until idle)');
    expect(v.anyway).toBe(false);
  });
  it('near the cap says so and the button asks', () => {
    const v = wakeView(line({ cap: { spent_usd: 8.4, cap_usd: 10, near: true, over: false } }));
    expect(v.kind).toBe('near-cap');
    expect(v.text).toMatch(/Near the monthly GPU cap: \$8\.40 of \$10\.00/);
    expect(v.button).toMatch(/^Wake anyway/);
    expect(v.anyway).toBe(true);
  });
  it('over the cap says it is reached', () => {
    expect(wakeView(line({ cap: { spent_usd: 10, cap_usd: 10, near: true, over: true } })).text).toMatch(
      /cap is reached/,
    );
  });
  it('while waking has no button and names the grace', () => {
    const v = wakeView(line({ state: 'waking' }));
    expect(v.button).toBeNull();
    expect(v.text).toMatch(/waits 10 min for your first message/);
  });
  it('a failed wake says why and offers another go', () => {
    const v = wakeView(
      line({ state: 'failed', failure: { title: 'It did not wake.', hint: 'Check the MAC.' } }),
    );
    expect(v.text).toBe('It did not wake. Check the MAC.');
    expect(v.button).toBe('Try again');
  });
  it('a machine with no MAC address has no button', () => {
    const v = wakeView(line({ local: true, can_wake: false }));
    expect(v.button).toBeNull();
    expect(v.text).toMatch(/Turn it on by hand/);
  });
});

describe('the subnet warning', () => {
  it('is said for another network and when unknown, not when the same', () => {
    expect(subnetWords('same', '192.168.1.20')).toBeNull();
    expect(subnetWords('other', '10.4.0.7')).toMatch(/10\.4\.0\.7 is on another network/);
    expect(subnetWords('unknown', null)).toMatch(/cannot tell/);
  });
});
