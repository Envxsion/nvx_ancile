import { describe, expect, it } from 'vitest';
import {
  ALL_ACTIONS,
  actionById,
  BROWSER_ALTERNATIVES,
  checkKeyActions,
  checkRegistry,
  KEY_ACTIONS,
  KEY_BINDINGS,
} from '../src/index';

describe('the key actions (KB1)', () => {
  it('are sound: every key names a registry action, with its shortcut and binding', () => {
    expect(checkKeyActions()).toEqual([]);
    expect(checkRegistry()).toEqual([]);
  });

  it('give every pinned slot, the switcher and the two region keys an action of their own', () => {
    const ids = KEY_ACTIONS.map((x) => x.id);
    for (let n = 1; n <= 9; n++) expect(ids).toContain(`open-pinned-${n}`);
    expect(ids).toEqual(
      expect.arrayContaining(['switch-recent', 'focus-next-region', 'focus-previous-region']),
    );
    expect(new Set(ALL_ACTIONS.map((x) => x.id)).size).toBe(ALL_ACTIONS.length);
  });

  it('answer an approval with A and D through the approval actions the menu already has', () => {
    expect(actionById('approve-once')).toMatchObject({
      shortcut: 'a',
      binding: 'approval.allow',
      safety: true,
    });
    expect(actionById('deny')).toMatchObject({ shortcut: 'd', binding: 'approval.deny', safety: true });
    const a = KEY_BINDINGS.find((b) => b.binding === 'approval.allow');
    expect(a).toMatchObject({ action: 'approve-once', keys: 'a', inLayers: true });
    // A single key fires under the approval card only; nothing else about the key changes.
    expect(a?.inInputs).toBeUndefined();
  });

  it('never draw in a menu: they have no object, and the workspace menu stays as it was', () => {
    for (const x of KEY_ACTIONS) expect(actionById(x.id)).toBeUndefined();
  });

  it('give a browser that keeps Ctrl+Tab, Ctrl+1 to 9 and F6 a key of its own for each', () => {
    expect(BROWSER_ALTERNATIVES['switcher.open']).toBe('alt+q');
    expect(BROWSER_ALTERNATIVES['pinned.open1']).toBe('alt+shift+1');
    expect(BROWSER_ALTERNATIVES['pinned.open9']).toBe('alt+shift+9');
    expect(BROWSER_ALTERNATIVES['focus.next']).toBe('alt+shift+f');
    expect(BROWSER_ALTERNATIVES['terminal.open']).toBe('alt+shift+t');
    expect(BROWSER_ALTERNATIVES['terminal.newTab']).toBe('alt+shift+y');
    expect(Object.keys(BROWSER_ALTERNATIVES)).toHaveLength(9 + 3 + 2);
  });
});
