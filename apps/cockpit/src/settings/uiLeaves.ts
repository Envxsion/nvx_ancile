/**
 * ------------------------------------------------------------------
 *  Title    |  Settings kept in the window's UI store
 *  Ref      |  ST1 §5.2 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A few settings are a value of this window, not a
 *           |  preference: the sidebar, the side panel, focus mode,
 *           |  and the model a new thread starts with. They are
 *           |  settings all the same, so each is read, written,
 *           |  recorded and undone by the same code as a preference.
 *  How      |  One table: a path (`ui.railOpen`), how to read it from
 *           |  the store and how to write it. bind.ts, sync.ts and
 *           |  undo.ts all go through it, so a new one is one line.
 *  Note     |  Small on purpose: this file is in the first download.
 * ------------------------------------------------------------------
 */

import { useUi } from '../state/ui';

type UiState = ReturnType<typeof useUi.getState>;

export interface UiLeaf {
  get: (s: UiState) => unknown;
  set: (value: unknown) => void;
}

export const UI_LEAVES: Record<string, UiLeaf> = {
  // On a narrow window the sidebar is an overlay and the wide choice waits in `railWide` (state/ui.ts): the setting is that.
  'ui.railOpen': {
    get: (s) => s.railWide ?? s.railOpen,
    set: (v) =>
      useUi.setState((s) => (s.railWide === null ? { railOpen: v === true } : { railWide: v === true })),
  },
  'ui.drawerOpen': { get: (s) => s.drawerOpen, set: (v) => useUi.setState({ drawerOpen: v === true }) },
  'ui.focusMode': { get: (s) => s.focusMode, set: (v) => useUi.setState({ focusMode: v === true }) },
  // The model a new thread starts with: "" means NVX Ancile chooses (lib/defaultModel.ts).
  'ui.defaultModel': {
    get: (s) => s.live.modelId,
    set: (v) => useUi.getState().setModel(typeof v === 'string' ? v : ''),
  },
};

/** H4: a kind of offer is on until it is turned off here (Notifications > Hints and tips). */
for (const kind of ['start', 'sources', 'private']) {
  UI_LEAVES[`ui.offer.${kind}`] = {
    get: (s) => !s.offersOff[kind],
    set: (v) =>
      useUi.setState((s) => {
        const { [kind]: _o, ...rest } = s.offersOff;
        return { offersOff: v === false ? { ...rest, [kind]: true } : rest };
      }),
  };
}

export const isUiPath = (path: string): boolean => path in UI_LEAVES;

/** Every UI-store setting's value now, as leaves. */
export function uiLeafValues(): Record<string, unknown> {
  const s = useUi.getState();
  return Object.fromEntries(Object.entries(UI_LEAVES).map(([path, leaf]) => [path, leaf.get(s)]));
}
