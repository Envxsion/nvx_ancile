/**
 * Asking the page whether anything moves (25 Nov, opening a thread). document.getAnimations() brings style up
 * to date and walks every animation on the page; the frame governor asked it on every frame while a thread
 * drew, which cost a style pass a frame. The answer changes slowly, so it is asked a few times a second.
 */
import { describe, expect, it } from 'vitest';
import { ANIMATING_CACHE_MS, remembered } from '../src/state/prefs';

describe('asking the page whether anything moves', () => {
  it('is asked a few times a second, not on every frame', () => {
    let clock = 0;
    let asked = 0;
    const moving = remembered(
      ANIMATING_CACHE_MS,
      () => clock,
      () => ++asked > 0,
    );
    for (let frame = 0; frame < 60; frame++) {
      clock += 1000 / 60;
      moving();
    }
    expect(asked).toBeGreaterThan(3);
    expect(asked).toBeLessThanOrEqual(Math.ceil(1000 / ANIMATING_CACHE_MS) + 1);
  });

  it('gives the last answer in between and a fresh one once the time has passed', () => {
    let clock = 0;
    let value = 'a';
    const read = remembered(
      100,
      () => clock,
      () => value,
    );
    expect(read()).toBe('a');
    value = 'b';
    clock = 99;
    expect(read()).toBe('a');
    clock = 100;
    expect(read()).toBe('b');
  });
});
