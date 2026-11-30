/**
 * ------------------------------------------------------------------
 *  Title    |  A fake native file dialog
 *  Ref      |  ROADMAP FP1
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  BrowseButton makes its file input when pressed. Tests
 *           |  stand in for the operating system's dialog: the next
 *           |  input that is clicked "chooses" these files.
 * ------------------------------------------------------------------
 */

import { vi } from 'vitest';

export interface FakeDialog {
  /** Inputs the app opened, in order (accept string and whether it asked for a folder). */
  opened: { accept: string; folder: boolean; multiple: boolean }[];
  restore: () => void;
}

/** Make the next dialogs choose `files` (one list per press, repeating the last). */
export function fakeNativeDialog(...picks: File[][]): FakeDialog {
  const opened: FakeDialog['opened'] = [];
  const spy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
    this: HTMLInputElement,
  ) {
    if (this.type !== 'file') return;
    opened.push({
      accept: this.accept,
      folder: this.hasAttribute('webkitdirectory'),
      multiple: this.multiple,
    });
    const chosen = picks[Math.min(opened.length - 1, picks.length - 1)] ?? [];
    Object.defineProperty(this, 'files', { value: chosen, configurable: true });
    this.onchange?.(new Event('change'));
  });
  return { opened, restore: () => spy.mockRestore() };
}

export const file = (name: string, size = 10, type = '', rel?: string): File => {
  const f = new File([new Uint8Array(Math.min(size, 64))], name, { type });
  Object.defineProperty(f, 'size', { value: size, configurable: true });
  if (rel) Object.defineProperty(f, 'webkitRelativePath', { value: rel, configurable: true });
  return f;
};
