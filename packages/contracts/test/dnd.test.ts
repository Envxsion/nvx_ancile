import { describe, expect, it } from 'vitest';
import {
  DND_OFF,
  Dnd,
  dndActive,
  dndForHours,
  dndOf,
  dndState,
  dndStop,
  dndUntilTomorrow,
  inSchedule,
  nextMorning,
  Preferences,
  prefLeaves,
  withPrefLeaf,
} from '../src/index';

// Local times, because the schedule is read on the computer's own clock.
const at = (h: number, m = 0, day = 28) => new Date(2026, 9, day, h, m, 0, 0);

describe('Do not disturb (NT2)', () => {
  it('still reads the two plain values it had before', () => {
    expect(Dnd.parse(true)).toBe(true);
    expect(Dnd.parse(false)).toBe(false);
    expect(dndActive(true, at(12))).toBe(true);
    expect(dndActive(false, at(12))).toBe(false);
    expect(dndOf(true)).toEqual({ ...DND_OFF, on: true });
    expect(dndOf(undefined)).toEqual(DND_OFF);
  });

  it('for an hour: on now, off once the hour has gone', () => {
    const d = dndForHours(false, 1, at(12));
    expect(dndActive(d, at(12, 30))).toBe(true);
    expect(dndState(d, at(12, 30)).why).toBe('timer');
    expect(dndState(d, at(12, 30)).ends?.getTime()).toBe(at(13).getTime());
    expect(dndActive(d, at(13, 1))).toBe(false);
  });

  it('until tomorrow means the next 8:00, or the one after when that is under an hour away', () => {
    expect(nextMorning(at(21)).getTime()).toBe(at(8, 0, 29).getTime());
    expect(nextMorning(at(3)).getTime()).toBe(at(8, 0, 28).getTime());
    expect(nextMorning(at(7, 30)).getTime()).toBe(at(8, 0, 29).getTime());
    const d = dndUntilTomorrow(false, at(21));
    expect(dndActive(d, at(23))).toBe(true);
    expect(dndActive(d, at(8, 1, 29))).toBe(false);
  });

  it('a schedule across midnight is on at night and off by day', () => {
    const s = { from: '22:00', to: '07:00' };
    expect(inSchedule(s, at(23))).toBe(true);
    expect(inSchedule(s, at(6, 59))).toBe(true);
    expect(inSchedule(s, at(7))).toBe(false);
    expect(inSchedule(s, at(12))).toBe(false);
    expect(inSchedule(s, at(22))).toBe(true);
  });

  it('a schedule within one day, and an empty one', () => {
    expect(inSchedule({ from: '09:00', to: '10:30' }, at(10))).toBe(true);
    expect(inSchedule({ from: '09:00', to: '10:30' }, at(10, 30))).toBe(false);
    expect(inSchedule({ from: '09:00', to: '09:00' }, at(9))).toBe(false);
  });

  it('says when a schedule ends, and which of several reasons lasts longest', () => {
    const d = { ...DND_OFF, schedule: { from: '22:00', to: '07:00' } };
    expect(dndState(d, at(23)).ends?.getTime()).toBe(at(7, 0, 29).getTime());
    expect(dndState(d, at(3)).ends?.getTime()).toBe(at(7, 0, 28).getTime());
    const both = { ...d, until: at(9, 0, 29).toISOString() };
    expect(dndState(both, at(23))).toMatchObject({ active: true, why: 'timer' });
  });

  it('Turn off clears the switch and the timer, and sets a running schedule aside until its hours end', () => {
    const on = {
      on: true,
      until: at(23).toISOString(),
      schedule: { from: '22:00', to: '07:00' },
      skip: null,
    };
    const off = dndStop(on, at(22, 30));
    expect(off).toMatchObject({ on: false, until: null });
    expect(dndActive(off, at(22, 30))).toBe(false);
    expect(dndActive(off, at(6))).toBe(false);
    // The next night it is back, because the schedule is a standing choice.
    expect(dndActive(off, at(23, 0, 29))).toBe(true);
    // Outside its hours nothing is set aside.
    expect(dndStop(on, at(12)).skip).toBeNull();
  });

  it('is kept in notifications.dnd as a whole value and reads back the same', () => {
    const value = dndForHours(false, 2, at(12));
    const next = withPrefLeaf(Preferences.parse({}), 'notifications.dnd', value);
    const parsed = Preferences.parse(next);
    expect(prefLeaves(parsed)['notifications.dnd']).toEqual(value);
    expect(Preferences.parse({}).notifications.dnd).toBe(false);
  });

  it('refuses a time that is not a time', () => {
    expect(Dnd.safeParse({ ...DND_OFF, schedule: { from: '25:00', to: '07:00' } }).success).toBe(false);
    expect(Dnd.safeParse({ ...DND_OFF, until: 'tomorrow' }).success).toBe(false);
  });
});
