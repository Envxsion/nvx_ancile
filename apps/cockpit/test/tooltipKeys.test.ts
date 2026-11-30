/**
 * ST1 (stale audit, 25 Nov): a window's tooltips named Ctrl+Alt keys by hand, so a rebound key or a Mac showed
 * the wrong one. They now read the key registry, like the rest of the app.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { keyText, setOverrides, withKeys } from '../src/keys/registry';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

afterEach(() => setOverrides({}));

describe('tooltips that name a key', () => {
  it('say the key the registry has, and follow a rebind', () => {
    expect(withKeys('Close', 'pane.close')).toBe(`Close (${keyText('pane.close')})`);
    expect(withKeys('Close', 'pane.close')).toMatch(/W\)$/);
    setOverrides({ 'pane.close': 'mod+alt+x' });
    expect(withKeys('Close', 'pane.close')).toMatch(/X\)$/);
  });

  it('name the keys the way people say them: Ctrl, then Alt, then Shift, then the key (as the shortcuts list draws them)', () => {
    expect(keyText('window.snapLeft')).toBe('Ctrl Alt ⇧ H');
    expect(keyText('window.float')).toBe('Ctrl Alt F');
    // All four arrows have a drawing (left and right were written out as "arrowleft").
    expect(keyText('pane.focusLeft')).toBe('Ctrl Alt ←');
    expect(keyText('pane.focusRight')).toBe('Ctrl Alt →');
    expect(keyText('theme.toggle')).toBe('Ctrl ⇧ L');
  });

  it('say nothing of a key for an action with none', () => {
    expect(withKeys('Close', 'no.such.action')).toBe('Close');
  });

  it('are not written by hand in the window, the turned-over pane or the window keys', () => {
    for (const f of [
      'src/workspace/WindowFrame.tsx',
      'src/workspace/TileBack.tsx',
      'src/workspace/windowKeys.ts',
    ]) {
      const code = read(f)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/Ctrl\+Alt/);
    }
  });
});
