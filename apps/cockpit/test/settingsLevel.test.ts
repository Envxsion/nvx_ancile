/**
 * SK1 (ST2): Essentials hides every row beyond a group's essentials; Everything shows all; the one preference
 * is the home of both setup's choice and Settings' row, and search still finds every row.
 */
import { entryById, REGISTRY } from '@nvx/contracts/settings-registry';
import { describe, expect, it } from 'vitest';
import { pageModel } from '../src/routes/settings/model';
import { usePrefs } from '../src/state/prefs';

describe('the settings level', () => {
  it('Essentials draws only essential rows and counts the rest; Everything draws sections', () => {
    const all = pageModel('models', true);
    const ess = pageModel('models', true, true, false, true);
    expect(ess.hiddenMore).toBeGreaterThan(0);
    expect(ess.hiddenAdvanced).toBe(0);
    expect(all.hiddenMore).toBe(0);
    const drawn = (m: typeof ess) => m.sections.flatMap((s) => s.items.filter((i) => !i.body));
    expect(drawn(ess).every((i) => i.entry.level === 'essential')).toBe(true);
    expect(drawn(all).some((i) => i.entry.level !== 'essential')).toBe(true);
  });

  it('every row stays in the registry, so search and Keystone find it either way', () => {
    expect(REGISTRY.some((r) => r.level === 'advanced')).toBe(true);
    expect(entryById('models.stuckCheck')?.level).toBe('advanced');
  });

  it('has one home: the row writes the preference setup writes', () => {
    const row = entryById('computer.settingsLevel');
    expect(row?.pref).toBe('layout.settingsLevel');
    expect(row?.level).toBe('essential');
    usePrefs.getState().set('layout', { settingsLevel: 'essentials' });
    expect(usePrefs.getState().prefs.layout.settingsLevel).toBe('essentials');
  });
});
