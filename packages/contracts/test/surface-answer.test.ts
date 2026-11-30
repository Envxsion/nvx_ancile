/**
 * ------------------------------------------------------------------
 *  Title    |  DI1/GU1: checking a reply to a surface
 *  Ref      |  roadmap DI1 · spec DI3 §2.7
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  A reply fits what was offered: ids from the options,
 *           |  form values within their checks, an action that was on
 *           |  the card. Anything else is refused in a sentence.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { checkAnswer } from '../src/surface-answer';
import { SURFACE_CATALOG } from '../src/surface-catalog';
import { checkSurface } from '../src/surface-check';

const call = (kind: 'choices' | 'form' | 'action') => {
  const r = checkSurface(SURFACE_CATALOG[kind].example, {
    actions: { has: () => true, destructive: () => false },
  });
  if (!r.ok) throw new Error('example should pass');
  return r.call;
};

describe('a reply to choices', () => {
  it('takes an id that was offered, and nothing else', () => {
    expect(checkAnswer(call('choices'), { picked: 'fade' }).ok).toBe(true);
    expect(checkAnswer(call('choices'), { picked: 'Fade' }).ok).toBe(false);
    expect(checkAnswer(call('choices'), { picked: ['fade', 'none'] }).ok).toBe(false);
    expect(checkAnswer(call('choices'), {}).ok).toBe(false);
    expect(checkAnswer(call('choices'), { other: 'something' }).ok).toBe(false);
    expect(checkAnswer(call('choices'), { values: { a: 1 }, picked: 'fade' }).ok).toBe(false);
  });
});

describe('a reply to a form', () => {
  it('checks each value against its field and the closed list of checks', () => {
    const c = call('form');
    expect(checkAnswer(c, { values: { name: 'Notes', sync: false } }).ok).toBe(true);
    const r = checkAnswer(c, { values: { name: '', sync: 'yes', extra: 1 } });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.problems.join('\n')).toContain('Notebook name: needed.');
      expect(r.problems.join('\n')).toContain('on or off');
      expect(r.problems.join('\n')).toContain('extra: not a field');
    }
    expect(checkAnswer(c, { values: { name: 'x'.repeat(61), sync: true } }).ok).toBe(false);
  });
});

describe('a reply to an action card', () => {
  it('is the id of an action that was on it', () => {
    expect(checkAnswer(call('action'), { acted: 'new' }).ok).toBe(true);
    expect(checkAnswer(call('action'), { acted: 'rm' }).ok).toBe(false);
  });
});
