/**
 * CX1b: a chip is a view of a row of the settings registry. Every fact a chip carries about its row is the
 * registry's, and "Make default" writes a row in Models › Defaults and routing.
 */
import { describe, expect, it } from 'vitest';
import {
  addressOf,
  CHIPS,
  type ChipRow,
  canChange,
  entryById,
  mayChange,
  QUICK_CONTROLS,
  scopeWords,
} from '../src/index';

const rows = CHIPS.flatMap((c) => [c.setting, ...(c.makeDefault ? [c.makeDefault] : [])]);

describe('chips (CX1 §3)', () => {
  it('each fact a chip carries about a row is what the registry says', () => {
    for (const r of rows) {
      const e = entryById(r.id);
      expect(e, r.id).toBeTruthy();
      expect(r.group, r.id).toBe(e?.group);
      expect(r.address, r.id).toBe(e ? addressOf(e) : '');
      expect(r.label, r.id).toBe(e?.label);
      expect(r.risk, r.id).toBe(e?.risk);
      expect([...r.allows], r.id).toEqual([...(e?.allows ?? [])]);
    }
  });

  it('each chip’s row allows the scope the chip lives in, unless it is a pointer', () => {
    for (const c of CHIPS) {
      const e = entryById(c.setting.id);
      if (e && e.control.kind !== 'where') expect(e.allows, c.id).toContain(c.scope);
    }
  });

  it('Make default writes a row in Models › Defaults and routing, or there is none', () => {
    for (const c of CHIPS) {
      if (c.makeDefault === null) continue;
      const d = entryById(c.makeDefault.id);
      expect(d?.group, c.id).toBe('models');
      expect(d?.section, c.id).toBe('Defaults and routing');
      expect(d?.risk, c.id).toBe('normal');
    }
  });

  it('the scope chip is a safety row, so it is the window’s alone to change', () => {
    const chip = CHIPS.find((c) => c.id === 'scope');
    expect(chip?.setting.risk).toBe('safety');
    expect(chip?.makeDefault).toBeNull();
    expect(mayChange('safety', false)).toBe(false);
    expect(mayChange('safety', true)).toBe(true);
  });

  it('mayChange is canChange, asked as you', () => {
    for (const risk of ['normal', 'privacy', 'safety'] as ChipRow['risk'][])
      for (const fromWindow of [true, false])
        expect(mayChange(risk, fromWindow), `${risk} ${fromWindow}`).toBe(
          canChange({ risk }, { kind: 'you' }, fromWindow),
        );
  });

  it('the quick settings rows are all in the registry, in the order Settings promises', () => {
    for (const id of QUICK_CONTROLS) expect(entryById(id), id).toBeTruthy();
    expect(QUICK_CONTROLS.slice(0, 5)).toEqual([
      'look.world',
      'look.effects',
      'look.focusMode',
      'privacy.presentation',
      'notifications.dnd',
    ]);
    expect(entryById('privacy.presentation')?.risk).toBe('privacy');
  });

  it('says its scope in words', () => {
    expect(scopeWords('thread')).toBe('This thread');
    expect(scopeWords('everywhere')).toBe('Everywhere');
  });
});
