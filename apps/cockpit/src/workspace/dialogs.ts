/**
 * ------------------------------------------------------------------
 *  Title    |  Which layout dialog or sheet is open
 *  Ref      |  WS1 (save, export, import a layout; small screens fall back to sheets)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One small store so a menu item, Keystone or a key can
 *           |  open Save, Export, Import or the Panes sheet, and their
 *           |  chunks load only then.
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';

export type LayoutDialog = 'save' | 'export' | 'import' | null;

export const useLayoutDialog = create<{ open: LayoutDialog; sheet: boolean }>()(() => ({
  open: null,
  sheet: false,
}));

export function openDialog(d: LayoutDialog): void {
  useLayoutDialog.setState({ open: d });
}
