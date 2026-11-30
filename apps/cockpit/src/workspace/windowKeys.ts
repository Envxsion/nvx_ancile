/**
 * ------------------------------------------------------------------
 *  Title    |  The keys for windows
 *  Ref      |  WS5a ( item 5) · packages/contracts/src/workspace-actions.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Float or tile back, snap, cycle, bring back the last
 *           |  minimised, and, when a window has the focus, the
 *           |  pane keys that move, size, minimise and maximise it.
 *  How      |  `windowKeys` returns `bindings` (the `window.*` keys)
 *           |  and `wrap`, which puts a window's version in front of
 *           |  a pane key: with a window in focus, Ctrl+Alt+Shift
 *           |  and an arrow moves it 32 px, Ctrl+Alt+] and [ make it
 *           |  larger or smaller, Ctrl+Alt+M minimises it, and
 *           |  Ctrl+Alt+Enter maximises or restores it; with a
 *           |  tile in focus those keys do what they always did.
 *           |  Every move says what it did in the live region.
 *  Note     |  Pure over the store and the chrome's api, so a test
 *           |  drives it through the real keymap.
 * ------------------------------------------------------------------
 */

import { keyText } from '../keys/registry';
import type { Rect } from './geometry';
import { cycle } from './geometry';
import type { Move } from './moves';
import { snapKey } from './snap';
import { change, focusSurface, say, useWorkspace } from './store';
import { groupOf, VIEW, type WorkspaceLayout } from './tree';
import {
  floatPane,
  maximiseWindow,
  minimiseWindow,
  restoreLast,
  snapWindow,
  stepWindow,
  tileBack,
} from './windowMoves';
import { isWindow, shownWindows, type WindowEnv, windowOf } from './windows';

/** How far a key moves a window, and how much it grows or shrinks one. */
export const MOVE_STEP = 32;
export const SIZE_STEP = { w: 48, h: 36 };

export interface WindowKeyApi {
  env: () => WindowEnv;
  label: (surface: string) => string;
  /** The rectangle of the pane that holds `surface` now, or null. */
  paneRect: (surface: string) => Rect | null;
  focusDom: (surface: string) => void;
}

type Handler = () => void;

export function windowKeys(api: WindowKeyApi) {
  const layout = (): WorkspaceLayout => useWorkspace.getState().layout;
  const current = (): string => layout().focus ?? VIEW;
  const apply = (fn: (l: WorkspaceLayout) => Move): void => {
    const m = fn(layout());
    if (m.layout !== layout()) change(() => m.layout, { say: m.words });
    else if (m.words) say(m.words);
  };
  const onWindow = (): string | null => (isWindow(layout(), current()) ? current() : null);

  /** Windows from left to right, for cycling: a steady order, whatever has been raised since. */
  const order = (): string[] =>
    [...shownWindows(layout())].sort((a, b) => a.x - b.x || a.y - b.y).map((w) => w.surface);
  const go = (step: 1 | -1): void => {
    const list = order();
    if (!list.length) {
      say(`No windows are open. Float a pane with ${keyText('window.float')}.`);
      return;
    }
    const next = cycle(list, current(), step) as string;
    focusSurface(next);
    api.focusDom(next);
    say(`${api.label(next)}, window ${list.indexOf(next) + 1} of ${list.length}`);
  };

  const bindings: Record<string, Handler> = {
    'window.float': () => {
      const s = current();
      if (s === VIEW) return say('The screen stays in the tiles. Float another pane.');
      apply((l) =>
        isWindow(l, s)
          ? tileBack(l, s, api.label)
          : floatPane(
              l,
              s,
              api.paneRect(s) ?? api.paneRect(groupOf(l.root, s)?.active ?? s),
              api.env(),
              api.label,
            ),
      );
      api.focusDom(s);
    },
    'window.next': () => go(1),
    'window.prev': () => go(-1),
    'window.restore': () => {
      const before = layout();
      apply((l) => restoreLast(l, api.label));
      const now = layout();
      if (now === before) say('No minimised window to bring back.');
      else api.focusDom(current());
    },
  };
  for (const dir of ['left', 'right', 'up', 'down'] as const)
    bindings[`window.snap${dir[0]?.toUpperCase()}${dir.slice(1)}`] = () => {
      const s = onWindow();
      if (!s) return say('Float a pane first, then snap it.');
      const env = api.env();
      const w = windowOf(layout(), s);
      if (!w) return;
      const snap = snapKey(env.room, w.state === 'maximised' ? env.room : w, dir);
      apply((l) => snapWindow(l, s, snap, env, api.label));
    };

  /** What a pane key does to a window in focus (null: the pane key is not one a window changes). */
  const forWindow: Record<string, (s: string) => Move> = {
    'pane.moveLeft': (s) => stepWindow(layout(), s, { dx: -MOVE_STEP }, api.env(), api.label),
    'pane.moveRight': (s) => stepWindow(layout(), s, { dx: MOVE_STEP }, api.env(), api.label),
    'pane.moveUp': (s) => stepWindow(layout(), s, { dy: -MOVE_STEP }, api.env(), api.label),
    'pane.moveDown': (s) => stepWindow(layout(), s, { dy: MOVE_STEP }, api.env(), api.label),
    'pane.grow': (s) => stepWindow(layout(), s, { dw: SIZE_STEP.w, dh: SIZE_STEP.h }, api.env(), api.label),
    'pane.shrink': (s) =>
      stepWindow(layout(), s, { dw: -SIZE_STEP.w, dh: -SIZE_STEP.h }, api.env(), api.label),
    'pane.fold': (s) => minimiseWindow(layout(), s, api.label),
    'pane.maximise': (s) => maximiseWindow(layout(), s, api.label),
  };

  /** Put the window's version of each pane key in front of the pane's. */
  const wrap = (pane: Record<string, Handler>): Record<string, Handler> => {
    const out: Record<string, Handler> = {};
    for (const [name, fn] of Object.entries(pane)) {
      const win = forWindow[name];
      out[name] = win
        ? () => {
            const s = onWindow();
            if (!s) return fn();
            apply(() => win(s));
            api.focusDom(current());
          }
        : fn;
    }
    return out;
  };

  return { bindings, wrap };
}
