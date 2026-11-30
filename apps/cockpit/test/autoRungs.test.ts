/**
 * SC7: what decided a call, in plain words: the "Ran automatically" tooltip names the rung and any rung
 * that could not run; the receipt says how each tool call was decided, only when Auto mode's ladder took
 * part (quiet by default).
 */
import { describe, expect, it } from 'vitest';
import { decidedWords, RUNG_WORDS, unjudgedWords } from '../src/auto/rungs';
import { autoWhy } from '../src/auto/store';

describe('rung words', () => {
  it('the tooltip says which rung let a call run, and what was not asked', () => {
    expect(autoWhy({ action: 'shell.exec', via: 'rules', reviewer: null, rung: 'allowlist' })).toBe(
      'A command that only reads, inside the project',
    );
    expect(autoWhy({ action: 'shell.exec', via: 'cache', reviewer: null, rung: 'cache' })).toBe(
      'The same call was checked and ran earlier in this run',
    );
    expect(
      autoWhy({
        action: 'fs.write',
        via: 'reviewer',
        reviewer: 'local_model',
        rung: 'larger_model',
        unjudged: [{ rung: 'model', reason: 'private_notebook' }],
      }),
    ).toBe(
      'Checked by a local model, because the decision model was unsure: fits the task. The hosted decision model was not asked: this notebook is private',
    );
    // Events from before SC7 carry no rung: the old words.
    expect(autoWhy({ action: 'fs.write', via: 'cache', reviewer: null })).toBe(
      'Like a step checked earlier in this session',
    );
  });

  it('says why a rung could not run, for every reason', () => {
    expect(unjudgedWords({ rung: 'model', reason: 'network' })).toBe(
      'The decision model could not be reached',
    );
    expect(unjudgedWords({ rung: 'larger_model', reason: 'no_key' })).toBe('The larger model is not set up');
    expect(unjudgedWords({ rung: 'model', reason: 'key_rejected' })).toBe(
      'The decision model turned the key down',
    );
    expect(unjudgedWords({ rung: 'larger_model', reason: 'private_notebook' })).toBe(
      'The larger model was not asked: this notebook is private',
    );
    expect(unjudgedWords({ rung: 'model', reason: 'model_not_pulled' })).toBe(
      'The decision model is not on this computer',
    );
  });

  it('the receipt line counts each rung, and is left out when only your preset or a grant decided', () => {
    expect(
      decidedWords([
        { rung: 'allowlist', unjudged: [] },
        { rung: 'allowlist', unjudged: [] },
        { rung: 'model', unjudged: [{ rung: 'larger_model', reason: 'network' }] },
        null,
      ]),
    ).toEqual({
      decided:
        'How each tool call was decided: 2 by a command that only reads, inside the project; 1 by the decision model',
      unjudged: ['The larger model could not be reached'],
    });
    expect(decidedWords([{ rung: 'policy' }, { rung: 'grant' }, { rung: 'person' }])).toBeNull();
    expect(decidedWords([{ rung: null }, null])).toBeNull();
  });

  it('every rung has words, with no em dash', () => {
    for (const w of Object.values(RUNG_WORDS)) {
      expect(w.length).toBeGreaterThan(2);
      expect(w).not.toMatch(/\u2014/);
    }
  });
});
