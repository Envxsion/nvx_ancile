import { describe, expect, it } from 'vitest';
import { conflictsOf, mergeLines, mergeTitle, resolve, tally } from '../src/lib/noteMerge';

const text = (...lines: string[]) => lines.join('\n');
const BASE = text('# Plan', '', 'Buy flour', 'Buy eggs', 'Bake', '', 'Done');

describe('merging two versions of a note (NB3)', () => {
  it('takes what only one side changed, from each side, with no choice to make', () => {
    const mine = text('# Plan', '', 'Buy flour', 'Buy eggs', 'Bake at 200', '', 'Done');
    const theirs = text('# Weekend plan', '', 'Buy flour', 'Buy eggs', 'Bake', '', 'Done');
    const hunks = mergeLines(BASE, mine, theirs);
    expect(conflictsOf(hunks)).toEqual([]);
    expect(resolve(hunks)).toBe(
      text('# Weekend plan', '', 'Buy flour', 'Buy eggs', 'Bake at 200', '', 'Done'),
    );
    expect(tally(hunks)).toEqual({ mine: 1, theirs: 1, conflicts: 0 });
  });

  it('makes a choice of the lines both changed, and keeps both by default', () => {
    const mine = text('# Plan', '', 'Buy flour', 'Buy eggs', 'Bake for an hour', '', 'Done');
    const theirs = text('# Plan', '', 'Buy flour', 'Buy eggs', 'Bake for 40 minutes', '', 'Done');
    const hunks = mergeLines(BASE, mine, theirs);
    const conflicts = conflictsOf(hunks);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ mine: ['Bake for an hour'], theirs: ['Bake for 40 minutes'] });
    // Nothing is lost unless you say so: the newer line first, then yours.
    expect(resolve(hunks)).toBe(
      text('# Plan', '', 'Buy flour', 'Buy eggs', 'Bake for 40 minutes', 'Bake for an hour', '', 'Done'),
    );
    const at = conflicts[0]?.at ?? -1;
    expect(resolve(hunks, { [at]: 'theirs' })).toContain('Bake for 40 minutes');
    expect(resolve(hunks, { [at]: 'theirs' })).not.toContain('an hour');
    expect(resolve(hunks, { [at]: 'mine' })).not.toContain('40 minutes');
    expect(resolve(hunks, { [at]: 'mine' })).toContain('Bake for an hour');
  });

  it('takes a change both sides made the same way once', () => {
    const both = text('# Plan', '', 'Buy flour', 'Buy eggs', 'Bake', '', 'Done', 'Wash up');
    const hunks = mergeLines(BASE, both, both);
    expect(conflictsOf(hunks)).toEqual([]);
    expect(resolve(hunks)).toBe(both);
  });

  it('merges lines added in different places', () => {
    const mine = text('First thing', ...BASE.split('\n'));
    const theirs = text(...BASE.split('\n'), 'Last thing');
    const hunks = mergeLines(BASE, mine, theirs);
    expect(conflictsOf(hunks)).toEqual([]);
    expect(resolve(hunks)).toBe(text('First thing', ...BASE.split('\n'), 'Last thing'));
  });

  it('treats a line one side deleted and the other edited as a choice', () => {
    const mine = text('# Plan', '', 'Buy flour', 'Bake', '', 'Done');
    const theirs = text('# Plan', '', 'Buy flour', 'Buy a dozen eggs', 'Bake', '', 'Done');
    const hunks = mergeLines(BASE, mine, theirs);
    expect(conflictsOf(hunks)).toHaveLength(1);
    const merged = resolve(hunks);
    expect(merged).toContain('Buy a dozen eggs');
  });

  it('with no base, every difference is a choice and what the texts share is kept', () => {
    const hunks = mergeLines(null, text('a', 'mine', 'c'), text('a', 'theirs', 'c'));
    expect(conflictsOf(hunks)).toHaveLength(1);
    expect(resolve(hunks, {}, 'both')).toBe(text('a', 'theirs', 'mine', 'c'));
    expect(resolve(hunks, { 1: 'mine' })).toBe(text('a', 'mine', 'c'));
  });

  it('copes with empty texts', () => {
    expect(resolve(mergeLines('', '', ''))).toBe('');
    expect(resolve(mergeLines('', 'mine', ''))).toBe('mine');
    expect(resolve(mergeLines('', '', 'theirs'))).toBe('theirs');
    expect(conflictsOf(mergeLines('', 'mine', 'theirs'))).toHaveLength(1);
  });

  it('merges a long note without a conflict where the edits are far apart', () => {
    const long = Array.from({ length: 800 }, (_, i) => `line ${i}`);
    const mine = long.map((l, i) => (i === 10 ? 'line 10 (mine)' : l)).join('\n');
    const theirs = long.map((l, i) => (i === 700 ? 'line 700 (theirs)' : l)).join('\n');
    const hunks = mergeLines(long.join('\n'), mine, theirs);
    expect(conflictsOf(hunks)).toEqual([]);
    const merged = resolve(hunks).split('\n');
    expect(merged[10]).toBe('line 10 (mine)');
    expect(merged[700]).toBe('line 700 (theirs)');
    expect(merged).toHaveLength(800);
  });

  it('merges titles: the side that changed it wins, two changes are a choice', () => {
    expect(mergeTitle('Idea', 'Idea', 'Better idea')).toEqual({ title: 'Better idea', conflict: false });
    expect(mergeTitle('Idea', 'My idea', 'Idea')).toEqual({ title: 'My idea', conflict: false });
    expect(mergeTitle('Idea', 'My idea', 'Your idea')).toEqual({ title: 'Your idea', conflict: true });
    expect(mergeTitle(null, 'a', 'b').conflict).toBe(true);
    expect(mergeTitle('Idea', 'Same', 'Same')).toEqual({ title: 'Same', conflict: false });
  });
});
