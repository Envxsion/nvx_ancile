/**
 * Nothing can be lost: the shell's panels can always be brought back. A saved arrangement is repaired on the way in
 * (focus mode ends with its window; every panel hidden gets its sidebar back), the sidebar's key does something
 * visible in focus mode, a narrowed window cannot overwrite what the wide window chose, and Reset layout puts the
 * whole arrangement where a new install has it.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { openArtifact, useArtifacts } from '../src/artifacts/store';
import { BINDINGS } from '../src/keys/registry';
import { resetLayout, showStatusBar, toggleStatusBar } from '../src/state/layoutActions';
import { repairShell, takeRepairs } from '../src/state/layoutHealth';
import { useNotify } from '../src/state/notify';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';
import { useTerminalUi } from '../src/terminal/store';

describe('repairShell: what is read back is repaired, never trusted', () => {
  it('ends a focus mode that outlived its window, and says so', () => {
    const r = repairShell({ railOpen: true, drawerOpen: true, focusMode: true }, { statusBar: true });
    expect(r.focusMode).toBe(false);
    expect(r.repairs.join(' ')).toMatch(/focus mode/i);
  });

  it('brings the sidebar back when the sidebar, the side panel and the status bar were all hidden', () => {
    const r = repairShell({ railOpen: false, drawerOpen: false, focusMode: false }, { statusBar: false });
    expect(r.railOpen).toBe(true);
    expect(r.repairs).toHaveLength(1);
  });

  it('leaves a deliberate arrangement alone: one panel still showing is not lost', () => {
    expect(
      repairShell({ railOpen: false, drawerOpen: false, focusMode: false }, { statusBar: true }).railOpen,
    ).toBe(false);
    expect(
      repairShell({ railOpen: false, drawerOpen: true, focusMode: false }, { statusBar: false }).railOpen,
    ).toBe(false);
    expect(
      repairShell({ railOpen: false, drawerOpen: true, focusMode: false }, { statusBar: false }).repairs,
    ).toEqual([]);
  });

  it('takes anything that is not a boolean for the default, and nothing at all for a fresh install', () => {
    const r = repairShell({ railOpen: 'yes', drawerOpen: 0, focusMode: null }, { statusBar: true });
    expect(r).toMatchObject({ railOpen: true, drawerOpen: true, focusMode: false });
    expect(repairShell(undefined, { statusBar: true })).toMatchObject({
      railOpen: true,
      drawerOpen: true,
      focusMode: false,
    });
  });

  it('is applied when the store reads its saved copy', () => {
    takeRepairs();
    const merge = useUi.persist.getOptions().merge as (
      p: unknown,
      c: unknown,
    ) => { focusMode: boolean; railOpen: boolean };
    const got = merge({ railOpen: true, drawerOpen: true, focusMode: true }, useUi.getState());
    expect(got.focusMode).toBe(false);
    expect(takeRepairs()).toHaveLength(1);
    // Said once: the queue is empty after it is taken.
    expect(takeRepairs()).toEqual([]);
  });
});

describe('the terminal’s saved size is repaired too', () => {
  const merge = useTerminalUi.persist.getOptions().merge as (
    p: unknown,
    c: unknown,
  ) => { open: boolean; height: number };

  it('takes a height that is not a number, zero or off the window for one that can be seen', () => {
    const win = window.innerHeight;
    expect(merge({ open: true, height: 'tall' }, useTerminalUi.getState()).height).toBe(300);
    expect(merge({ open: true, height: -40 }, useTerminalUi.getState()).height).toBe(160);
    expect(merge({ open: true, height: 99_999 }, useTerminalUi.getState()).height).toBeLessThanOrEqual(
      Math.max(160, Math.round(win * 0.7)),
    );
    expect(merge({ open: true, height: 420 }, useTerminalUi.getState()).height).toBeGreaterThanOrEqual(160);
    expect(merge({ open: 'yes' }, useTerminalUi.getState()).open).toBe(false);
    expect(merge(null, useTerminalUi.getState())).toMatchObject({ open: false, height: 300 });
  });
});

describe('every panel has a key back', () => {
  it('declares the status bar and the whole layout in the keymap, beside the sidebar and the side panel', () => {
    const ids = BINDINGS.map((b) => b.id);
    for (const id of ['rail.toggle', 'drawer.toggle', 'status.toggle', 'layout.reset'])
      expect(ids).toContain(id);
  });
});

describe('the sidebar in focus mode and on a narrow window', () => {
  beforeEach(() => {
    useUi.setState({ railOpen: true, railWide: null, drawerOpen: true, focusMode: false, sheetOpen: false });
  });

  it('shows the sidebar, and ends focus mode, when it is asked for in focus mode (it used to change nothing you could see)', () => {
    useUi.setState({ focusMode: true, railOpen: true });
    useUi.getState().toggleRail();
    expect(useUi.getState()).toMatchObject({ focusMode: false, railOpen: true });
  });

  it('shows the side panel by name too, and ends focus mode', () => {
    useUi.setState({ focusMode: true, drawerOpen: false });
    useUi.getState().showDrawer();
    expect(useUi.getState()).toMatchObject({ focusMode: false, drawerOpen: true });
  });

  it('toggles normally outside focus mode', () => {
    useUi.getState().toggleRail();
    expect(useUi.getState().railOpen).toBe(false);
    useUi.getState().showRail();
    expect(useUi.getState().railOpen).toBe(true);
  });

  it('keeps the wide window’s choice while the window is narrow, and gives it back when it is wide again', () => {
    useUi.getState().setNarrow(true);
    expect(useUi.getState()).toMatchObject({ railOpen: false, railWide: true });
    // The overlay is opened and closed by every navigation: none of that is the wide window's choice.
    useUi.getState().toggleRail();
    useUi.getState().toggleRail();
    useUi.getState().setNarrow(false);
    expect(useUi.getState()).toMatchObject({ railOpen: true, railWide: null });
  });

  it('stores what the wide window chose, never the narrow overlay’s state', () => {
    const keep = useUi.persist.getOptions().partialize as (s: unknown) => { railOpen: boolean };
    useUi.getState().setNarrow(true);
    expect(keep(useUi.getState()).railOpen).toBe(true);
    useUi.setState({ railWide: false });
    expect(keep(useUi.getState()).railOpen).toBe(false);
  });

  it('a hidden sidebar on the wide window stays hidden through a narrow spell', () => {
    useUi.setState({ railOpen: false });
    useUi.getState().setNarrow(true);
    useUi.getState().setNarrow(false);
    expect(useUi.getState().railOpen).toBe(false);
  });
});

describe('Reset layout', () => {
  beforeEach(() => {
    useNotify.setState({ history: [] } as never);
  });

  it('shows every part of the shell and puts the arrangement back where a new install has it', () => {
    useUi.setState({ railOpen: false, railWide: null, drawerOpen: false, focusMode: true, sheetOpen: true });
    usePrefs.getState().set('appearance', { statusBar: false });
    usePrefs.getState().set('layout', { railWidth: 340, drawerWidth: 500 });
    useTerminalUi.getState().setOpen(true);
    useTerminalUi.getState().setHeight(500);
    openArtifact({
      threadId: null,
      messageId: null,
      artifact: {
        key: 'a',
        type: 'html',
        title: 'a',
        language: null,
        content: 'x',
        complete: true,
        start: 0,
        end: 1,
      },
    });
    useArtifacts.getState().minimise(useArtifacts.getState().focusId as string);

    resetLayout();

    expect(useUi.getState()).toMatchObject({
      railOpen: true,
      drawerOpen: true,
      focusMode: false,
      sheetOpen: false,
    });
    expect(usePrefs.getState().prefs.appearance.statusBar).toBe(true);
    expect(usePrefs.getState().prefs.layout).toMatchObject({ railWidth: 248, drawerWidth: 380 });
    expect(useTerminalUi.getState()).toMatchObject({ open: false, height: 300 });
    // A window put away comes back in view.
    expect(useArtifacts.getState().windows.every((w) => w.mode !== 'min')).toBe(true);
    // And it says what it did.
    expect(useNotify.getState().history.some((n) => /layout reset/i.test(n.title))).toBe(true);
  });

  it('is the same on a narrow window: the wide choice goes back to open and the overlay is left alone', () => {
    useUi.setState({ railOpen: false, railWide: false });
    resetLayout();
    expect(useUi.getState()).toMatchObject({ railOpen: false, railWide: true });
  });

  it('has a status bar command each way', () => {
    usePrefs.getState().set('appearance', { statusBar: false });
    showStatusBar();
    expect(usePrefs.getState().prefs.appearance.statusBar).toBe(true);
    toggleStatusBar();
    expect(usePrefs.getState().prefs.appearance.statusBar).toBe(false);
    toggleStatusBar();
    expect(usePrefs.getState().prefs.appearance.statusBar).toBe(true);
  });
});
