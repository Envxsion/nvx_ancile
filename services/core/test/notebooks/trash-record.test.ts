/** The small pure parts of Restore: the name a notebook comes back under, and comparing limits. */
import { describe, expect, it } from 'vitest';
import { patchTo, restoredTitle, samePatch } from '../../src/notebooks/trash-record';

describe('restoredTitle', () => {
  it('keeps the title when nothing has it', () => {
    expect(restoredTitle('Plan', ['Other', 'Notes'])).toBe('Plan');
  });

  it('adds (restored) when another notebook has the name, ignoring case, spacing and Unicode form', () => {
    expect(restoredTitle('Plan', ['plan'])).toBe('Plan (restored)');
    expect(restoredTitle('Plan', ['  PLAN '])).toBe('Plan (restored)');
    expect(restoredTitle('Café', ['Café'])).toBe('Café (restored)');
  });

  it('counts up when that is taken too', () => {
    expect(restoredTitle('Plan', ['Plan', 'Plan (restored)'])).toBe('Plan (restored 2)');
    expect(restoredTitle('Plan', ['Plan', 'Plan (restored)', 'Plan (restored 2)'])).toBe('Plan (restored 3)');
  });
});

describe('samePatch', () => {
  it('ignores key order, nulls and missing fields', () => {
    expect(samePatch({ network: false, memory_write: false }, { memory_write: false, network: false })).toBe(
      true,
    );
    expect(samePatch({ network: false }, { network: false, tool_preset: null })).toBe(true);
    expect(samePatch(null, {})).toBe(true);
    expect(samePatch(undefined, null)).toBe(true);
  });

  it('tells a changed patch from an unchanged one', () => {
    expect(samePatch({ network: false }, { network: true })).toBe(false);
    expect(samePatch({ network: false }, {})).toBe(false);
    expect(samePatch({ tools_deny: ['a'] }, { tools_deny: ['a', 'b'] })).toBe(false);
  });
});

describe('patchTo', () => {
  it('clears what is there and sets what the target holds', () => {
    expect(patchTo({ network: false, memory_write: false }, { memory_write: false })).toEqual({
      network: null,
      memory_write: false,
    });
  });

  it('clears everything for an empty target', () => {
    expect(patchTo({ network: false }, null)).toEqual({ network: null });
    expect(patchTo({}, null)).toEqual({});
  });
});
