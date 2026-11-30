/**
 * CX1b: pins are action ids per kind of object, checked against the action registry. A pin to an
 * action that is gone, or that a menu may not repeat, drops with a reason the timeline can say.
 */
import { describe, expect, it } from 'vitest';
import { ACTIONS, actionsFor, PINS_MAX, type PinDrop, pinDropLine, validatePins } from '../src/index';

describe('pins (CX1 §4)', () => {
  it('keeps pins that name a live action for that kind, in the order pinned', () => {
    const r = validatePins({ thread: ['rename', 'pin', 'copy-link'] });
    expect(r.pins.thread).toEqual(['rename', 'pin', 'copy-link']);
    expect(r.dropped).toEqual([]);
  });

  it('drops a pin to an action the registry no longer has, and says so', () => {
    const r = validatePins({ thread: ['rename', 'long-gone-action'] });
    expect(r.pins.thread).toEqual(['rename']);
    expect(r.dropped).toEqual([{ kind: 'thread', action: 'long-gone-action', reason: 'removed' }]);
    expect(pinDropLine(r.dropped[0] as PinDrop, 'Long gone action')).toBe(
      '“Long gone action” was removed from Ancile, so it left your thread menu.',
    );
  });

  it('drops an action that is not for the kind, one that is planned, safety-class or destructive', () => {
    const planned = ACTIONS.find((x) => x.planned && x.kinds.includes('thread'));
    expect(planned).toBeTruthy();
    const r = validatePins({
      thread: ['rename', 'fact-check', planned?.id, 'delete-thread'],
      approval: ['deny'],
    });
    expect(r.pins.thread).toEqual(['rename']);
    expect(r.pins.approval).toBeUndefined();
    const why = Object.fromEntries(r.dropped.map((d) => [d.action, d.reason]));
    expect(why['fact-check']).toBe('wrong-kind');
    expect(why[planned?.id as string]).toBe('planned');
    expect(why['delete-thread']).toBe('destructive');
    expect(why.deny).toBe('safety');
  });

  it('drops a repeat and anything past the limit, and keeps the rest', () => {
    const fit = actionsFor('thread')
      .filter((x) => !x.safety && x.group !== 'destructive')
      .map((x) => x.id);
    expect(fit.length).toBeGreaterThan(PINS_MAX + 1);
    const r = validatePins({ thread: ['rename', ...fit] });
    expect(r.pins.thread?.length).toBe(PINS_MAX);
    expect(r.dropped.some((d) => d.reason === 'duplicate')).toBe(true);
    expect(r.dropped.some((d) => d.reason === 'too-many')).toBe(true);
  });

  it('never throws on a document that is not one', () => {
    for (const bad of [null, undefined, 7, 'x', [], { thread: 'rename' }, { nonsense: ['rename'] }])
      expect(validatePins(bad).pins).toEqual({});
  });

  it('every line it can write is plain: sentence case, no dashes', () => {
    for (const reason of [
      'removed',
      'wrong-kind',
      'planned',
      'safety',
      'destructive',
      'duplicate',
      'too-many',
    ] as const) {
      const line = pinDropLine({ kind: 'flowNode', action: 'x', reason });
      expect(line).not.toMatch(/[\u2014–]/);
      expect(line.endsWith('.')).toBe(true);
    }
  });
});
