/**
 * ------------------------------------------------------------------
 *  Title    |  A shortcut was used
 *  Ref      |  CX1 §1 (menus teach once)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Note, without loading the menu, that a keymap binding
 *           |  was used from the keyboard, so its shortcut is never
 *           |  taught by a glow in a menu.
 *  How      |  The binding's id goes in a short list in localStorage
 *           |  (a per-viewer convenience). The menu reads the list
 *           |  when it works out which shortcuts to teach. Called by
 *           |  keys/dispatch.ts; it holds no registry, so the first
 *           |  download does not grow by it.
 * ------------------------------------------------------------------
 */

const KEY = 'nvx.ancile.menu.used-keys';

/** The binding ids used from the keyboard. */
export function usedKeys(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** A keymap binding fired. */
export function bindingUsed(id: string): void {
  try {
    const list = usedKeys();
    if (list.includes(id)) return;
    localStorage.setItem(KEY, JSON.stringify([...list, id]));
  } catch {
    /* blocked: the glow may show once more, nothing else changes */
  }
}
