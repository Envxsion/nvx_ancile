/**
 * TX1b: which Saver value applies to a thread, and where it comes from. The thread beats its notebook, the
 * notebook beats the workspace, and a value that is not one of the three is ignored, as Core ignores it.
 */
import { describe, expect, it } from 'vitest';
import { resolveSaver, sourceWords } from '../src/chips/saverScope';

const at = (v: unknown) => ({ 'advanced.saver': v });

describe('resolveSaver', () => {
  it('takes the thread first, then the notebook, then the workspace', () => {
    expect(resolveSaver({ thread: at('max'), notebook: at('balanced'), everywhere: 'off' })).toEqual({
      mode: 'max',
      level: 'thread',
    });
    expect(resolveSaver({ thread: {}, notebook: at('balanced'), everywhere: 'off' })).toEqual({
      mode: 'balanced',
      level: 'notebook',
    });
    expect(resolveSaver({ thread: null, notebook: undefined, everywhere: 'max' })).toEqual({
      mode: 'max',
      level: 'everywhere',
    });
  });

  it('ignores a value it does not know and falls back to Off', () => {
    expect(resolveSaver({ thread: at('huge'), notebook: at(3), everywhere: 'loud' })).toEqual({
      mode: 'off',
      level: 'everywhere',
    });
  });
});

describe('sourceWords', () => {
  it('says where the value comes from, in plain words', () => {
    const o = { inThread: true, hasNotebook: true };
    expect(sourceWords('thread', o)).toBe('Set for this thread.');
    expect(sourceWords('notebook', o)).toBe('From this notebook.');
    expect(sourceWords('everywhere', o)).toContain('has none');
    expect(sourceWords('everywhere', { inThread: true, hasNotebook: false })).toBe('From your default.');
  });
});
