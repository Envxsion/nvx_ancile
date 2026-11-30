/**
 * ------------------------------------------------------------------
 *  Title    |  Settings rows for the sidebar's display and the start card
 *  Ref      |  design note: calm chrome · src/settings-rail.ts
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  Every switch in the sidebar's Display menu is a row of
 *           |  Settings, the two write one preference, and the schema
 *           |  has no key without a row (or a row without a key). The
 *           |  start card has the row that brings it back.
 *  How      |  Reads the registry and the preference schema; each case
 *           |  fails if a key, a row or a default drifts from the other.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, PREF_NESTED, Preferences, prefLeaves } from '../src/prefs';
import { entryById, entryForPref, REGISTRY } from '../src/settings-registry';

const META = ['project', 'branch', 'changes', 'notebook', 'time'] as const;

describe('how the sidebar groups threads', () => {
  it('is one choice row whose three options are the three values the schema accepts', () => {
    const e = entryById('look.railGroup');
    expect(e?.pref).toBe('layout.railGroup');
    expect(e?.control.kind).toBe('choice');
    const values = e?.control.kind === 'choice' ? e.control.options.map((o) => o.value) : [];
    expect(values).toEqual(['auto', 'status', 'notebook']);
    for (const v of values) expect(Preferences.shape.layout.parse({ railGroup: v }).railGroup).toBe(v);
    expect(() => Preferences.shape.layout.parse({ railGroup: 'date' })).toThrow();
  });

  it('is Automatic by default: engine threads by status, chat threads as they were', () => {
    expect(DEFAULT_PREFERENCES.layout.railGroup).toBe('auto');
    expect(entryById('look.railGroup')?.default).toBe('auto');
  });
});

describe('what a sidebar row may say', () => {
  it('has one switch row for each item the schema keeps, and none for an item it does not', () => {
    const keys = Object.keys(DEFAULT_PREFERENCES.layout.railMeta).sort();
    expect(keys).toEqual([...META].sort());
    for (const k of META) {
      const e = entryById(`look.railMeta.${k}`);
      expect(e?.pref, k).toBe(`layout.railMeta.${k}`);
      expect(e?.control.kind, k).toBe('toggle');
      expect(e?.default, k).toBe(true);
    }
    const rows = REGISTRY.filter((e) => e.id.startsWith('look.railMeta.')).map((e) => e.id.split('.').pop());
    expect(rows.sort()).toEqual([...META].sort());
  });

  it('reads each switch as a setting of its own, found from its preference', () => {
    expect(PREF_NESTED).toContain('layout.railMeta');
    const leaves = prefLeaves(DEFAULT_PREFERENCES);
    for (const k of META) {
      expect(leaves[`layout.railMeta.${k}`], k).toBe(true);
      expect(entryForPref(`layout.railMeta.${k}`)?.id, k).toBe(`look.railMeta.${k}`);
    }
  });

  it('keeps what is saved, and fills in an item an older install never saved', () => {
    const read = Preferences.parse({ layout: { railMeta: { branch: false } } });
    expect(read.layout.railMeta).toEqual({
      project: true,
      branch: false,
      changes: true,
      notebook: true,
      time: true,
    });
  });
});

describe('the start card on Home', () => {
  it('has a Settings row that is not a preference: its state is the help progress', () => {
    const e = entryById('notifications.startCard');
    expect(e?.control).toEqual({ kind: 'custom', id: 'startCard' });
    expect(e?.pref).toBeNull();
    expect(e?.related).toContain('notifications.helpReset');
  });
});
