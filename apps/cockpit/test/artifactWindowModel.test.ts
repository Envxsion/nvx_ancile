/**
 * Artifact windows: the model, the layout and what is remembered. Opening, raising, docking (one window to an
 * edge), floating, maximising, minimising to a chip, making a tab of one and closing; where each is drawn in a room,
 * what the docks take from the conversation; a placement per kind that is repaired when read; a popped-out artifact
 * that is read back only when it is well formed.
 */
import type { ParsedArtifact } from '@nvx/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { type OpenArtifact, useArtifacts } from '../src/artifacts/store';
import { roomOf } from '../src/artifacts/winGeometry';
import { layoutWindows, TAB_H } from '../src/artifacts/winLayout';
import {
  byId,
  close,
  EMPTY,
  focus,
  gather,
  maximise,
  minimise,
  openIn,
  place,
  restore,
  setDock,
  setRect,
  windowId,
} from '../src/artifacts/winModel';
import { PLACEMENT_KEY, readPlacement, readPlacements } from '../src/artifacts/winPlacement';
import { readHandoff, writeHandoff } from '../src/artifacts/winPopout';

const art = (key: string, type: ParsedArtifact['type'] = 'html'): OpenArtifact => ({
  threadId: 'thr_1',
  messageId: 'm1',
  artifact: {
    key,
    type,
    title: key,
    language: null,
    content: `<p>${key}</p>`,
    complete: true,
    start: 0,
    end: 1,
  },
  version: null,
});

const open2 = () => openIn(openIn(EMPTY, art('a')), art('b'));

describe('opening', () => {
  it('opens docked at the right, in front and in focus', () => {
    const m = openIn(EMPTY, art('a'));
    expect(m.windows).toHaveLength(1);
    expect(m.windows[0]?.mode).toBe('dock-right');
    expect(m.focusId).toBe(windowId(art('a')));
  });

  it('opens the same artifact again as the same window: refreshed and brought forward, not doubled', () => {
    let m = open2();
    m = openIn(m, art('a'));
    expect(m.windows).toHaveLength(2);
    expect(m.windows[1]?.id).toBe(windowId(art('a')));
    expect(m.focusId).toBe(windowId(art('a')));
  });

  it('gives an edge to one window: a second docked there floats the first', () => {
    const m = open2();
    expect(byId(m, windowId(art('a')))?.mode).toBe('float');
    expect(byId(m, windowId(art('b')))?.mode).toBe('dock-right');
  });

  it('opens where its kind was last put', () => {
    const m = openIn(EMPTY, art('a', 'mermaid'), { mode: 'tab' });
    expect(m.windows[0]?.mode).toBe('tab');
    expect(m.activeTab).toBe(windowId(art('a', 'mermaid')));
  });
});

describe('modes', () => {
  const a = windowId(art('a'));
  const b = windowId(art('b'));

  it('maximises and goes back to the mode it left', () => {
    let m = maximise(open2(), b);
    expect(byId(m, b)?.mode).toBe('max');
    expect(byId(m, b)?.back).toBe('dock-right');
    m = maximise(m, b);
    expect(byId(m, b)?.mode).toBe('dock-right');
  });

  it('minimises to a chip, moves the focus to the next window, and comes back where it was', () => {
    let m = minimise(open2(), b);
    expect(byId(m, b)?.mode).toBe('min');
    expect(m.focusId).toBe(a);
    m = focus(m, b);
    expect(byId(m, b)?.mode).toBe('dock-right');
    expect(m.focusId).toBe(b);
  });

  it('keeps what it was across a maximise then a minimise', () => {
    let m = maximise(open2(), b);
    m = minimise(m, b);
    expect(byId(m, b)?.back).toBe('dock-right');
    expect(byId(restore(m, b), b)?.mode).toBe('dock-right');
  });

  it('makes a tab of a window, shows it, and leaves a tab by floating or docking', () => {
    let m = place(open2(), b, 'tab');
    expect(m.activeTab).toBe(b);
    m = place(m, b, 'float');
    expect(m.activeTab).toBeNull();
    expect(byId(m, b)?.mode).toBe('float');
  });

  it('forgets a dock size that was across another edge', () => {
    let m = setDock(openIn(EMPTY, art('a')), a, 524);
    m = place(m, a, 'dock-bottom');
    expect(byId(m, a)?.dock).toBeNull();
    m = setDock(m, a, 300);
    m = maximise(m, a);
    m = restore(m, a);
    // Back at the bottom, at the size it had: a maximise is not a move.
    expect(byId(m, a)?.dock).toBe(300);
  });

  it('floating a window at an occupied edge docks it and floats the one that was there', () => {
    let m = open2();
    m = place(m, a, 'dock-right');
    expect(byId(m, a)?.mode).toBe('dock-right');
    expect(byId(m, b)?.mode).toBe('float');
  });

  it('a window put away that would come back to a taken edge comes back floating, burying nothing', () => {
    let m = minimise(openIn(EMPTY, art('a')), a);
    m = openIn(m, art('b'));
    expect(byId(m, a)?.back).toBe('float');
  });

  it('raises a window on focus and keeps the order of the others', () => {
    let m = openIn(open2(), art('c'));
    m = place(place(m, a, 'float'), windowId(art('c')), 'float');
    m = focus(m, a);
    expect(m.windows[m.windows.length - 1]?.id).toBe(a);
  });
});

describe('closing', () => {
  it('moves the focus on, and a closed tab that was showing returns to the conversation', () => {
    const b = windowId(art('b'));
    let m = place(open2(), b, 'tab');
    m = close(m, b);
    expect(m.activeTab).toBeNull();
    expect(m.focusId).toBe(windowId(art('a')));
    expect(close(m, 'nothing')).toBe(m);
  });

  it('gathers every window back: out of the tray, out of the maximise, sizes forgotten', () => {
    const a = windowId(art('a'));
    const b = windowId(art('b'));
    let m = minimise(open2(), a);
    m = maximise(m, b);
    m = setRect(m, a, { x: 9000, y: 9000, w: 50, h: 50 });
    m = gather(m);
    expect(m.windows.every((w) => w.mode !== 'min' && w.mode !== 'max')).toBe(true);
    expect(byId(m, a)?.rect).toBeNull();
  });
});

describe('the store', () => {
  beforeEach(() => {
    useArtifacts.getState().closeAll();
    localStorage.clear();
    useArtifacts.setState({ placements: {} });
  });

  it('keeps `open` as the focused window, and Close closes that one', () => {
    useArtifacts.getState().show({ threadId: null, messageId: null, artifact: art('a').artifact });
    useArtifacts.getState().show({ threadId: null, messageId: null, artifact: art('b').artifact });
    expect(useArtifacts.getState().open?.artifact.key).toBe('b');
    useArtifacts.getState().close();
    expect(useArtifacts.getState().windows).toHaveLength(1);
    expect(useArtifacts.getState().open?.artifact.key).toBe('a');
  });

  it('remembers where a kind was put, once the hold ends, and opens the next one of that kind there', () => {
    const room = roomOf(1000, 700);
    useArtifacts.getState().show({ threadId: null, messageId: null, artifact: art('a', 'mermaid').artifact });
    const id = useArtifacts.getState().focusId as string;
    useArtifacts.getState().place(id, 'float', room);
    useArtifacts.getState().setRect(id, { x: 100, y: 70, w: 500, h: 350 }, room, false);
    // Mid-hold nothing is written; at the end the placement is.
    expect(JSON.parse(localStorage.getItem(PLACEMENT_KEY) ?? '{}').placements?.mermaid?.rect).toBeUndefined();
    useArtifacts.getState().setRect(id, { x: 100, y: 70, w: 500, h: 350 }, room, true);
    const kept = JSON.parse(localStorage.getItem(PLACEMENT_KEY) ?? '{}').placements.mermaid;
    expect(kept.mode).toBe('float');
    expect(kept.rect.w).toBeCloseTo(0.5);
    useArtifacts.getState().closeAll();
    useArtifacts.getState().show({ threadId: null, messageId: null, artifact: art('z', 'mermaid').artifact });
    expect(useArtifacts.getState().windows[0]?.mode).toBe('float');
    // Another kind is untouched.
    useArtifacts.getState().show({ threadId: null, messageId: null, artifact: art('h', 'html').artifact });
    expect(byIdMode('h')).toBe('dock-right');
  });
});

const byIdMode = (key: string) =>
  useArtifacts.getState().windows.find((w) => w.open.artifact.key === key)?.mode;

describe('where windows are drawn', () => {
  const room = roomOf(1200, 800);
  const noKind = () => undefined;

  it('docks take the conversation’s room and the bottom dock runs between the sides', () => {
    // Each opens at the right and floats the one before it; then each goes to its own edge.
    let m = openIn(openIn(openIn(EMPTY, art('r')), art('l')), art('b'));
    m = place(m, windowId(art('r')), 'dock-right');
    m = place(m, windowId(art('l')), 'dock-left');
    m = place(m, windowId(art('b')), 'dock-bottom');
    const l = layoutWindows(m.windows, room, null, noKind);
    const left = l.placed[windowId(art('l'))]?.rect;
    const right = l.placed[windowId(art('r'))]?.rect;
    const bottom = l.placed[windowId(art('b'))]?.rect;
    expect(left?.x).toBe(0);
    expect((right?.x ?? 0) + (right?.w ?? 0)).toBe(1200);
    expect(bottom?.x).toBe(left?.w);
    expect((bottom?.x ?? 0) + (bottom?.w ?? 0)).toBe(right?.x);
    expect(l.insets).toMatchObject({ left: left?.w, right: right?.w, bottom: bottom?.h, top: 0 });
  });

  it('a room too small for a dock draws the window filling it, and takes nothing from the conversation', () => {
    const l = layoutWindows(openIn(EMPTY, art('a')).windows, roomOf(500, 800), null, noKind);
    const p = l.placed[windowId(art('a'))];
    expect(p?.fills).toBe(true);
    expect(p?.rect).toEqual({ x: 0, y: 0, w: 500, h: 800 });
    expect(l.insets.right).toBe(0);
  });

  it('a float is clamped each time it is drawn but its saved place is not rewritten', () => {
    const a = windowId(art('a'));
    let m = place(openIn(EMPTY, art('a')), a, 'float');
    m = setRect(m, a, { x: 900, y: 600, w: 600, h: 400 });
    const small = layoutWindows(m.windows, roomOf(800, 600), null, noKind).placed[a]?.rect;
    expect(small && small.x + small.w <= 800 && small.y + small.h <= 600).toBe(true);
    expect(byId(m, a)?.rect).toEqual({ x: 900, y: 600, w: 600, h: 400 });
    const back = layoutWindows(m.windows, roomOf(1600, 1000), null, noKind).placed[a]?.rect;
    expect(back).toEqual({ x: 900, y: 600, w: 600, h: 400 });
  });

  it('a first draw seeds a float’s rectangle and a dock’s size, so the next change starts from what is on screen', () => {
    const m = place(openIn(openIn(EMPTY, art('a')), art('b')), windowId(art('a')), 'float');
    const l = layoutWindows(m.windows, room, null, noKind);
    expect(l.seeds.docks.map((d) => d.id)).toEqual([windowId(art('b'))]);
    expect(l.seeds.floats.map((f) => f.id)).toEqual([windowId(art('a'))]);
  });

  it('a tab takes the top of the room for its strip and shows only while it is the active one', () => {
    const a = windowId(art('a'));
    const m = place(openIn(EMPTY, art('a')), a, 'tab');
    const shown = layoutWindows(m.windows, room, a, noKind);
    expect(shown.insets.top).toBe(TAB_H);
    expect(shown.placed[a]).toMatchObject({ shown: true, rect: { y: TAB_H, h: 800 - TAB_H } });
    expect(layoutWindows(m.windows, room, null, noKind).placed[a]?.shown).toBe(false);
  });

  it('draws nothing for a window in the tray', () => {
    const a = windowId(art('a'));
    const m = minimise(openIn(EMPTY, art('a')), a);
    expect(layoutWindows(m.windows, room, null, noKind).placed[a]).toBeUndefined();
  });
});

describe('what is read from storage is repaired, never trusted', () => {
  it('drops a placement with a mode that does not exist, a dock out of range or a rectangle off the room', () => {
    expect(readPlacement({ mode: 'spinning' })).toBeNull();
    expect(readPlacement({ mode: 'dock-right', dock: 5 })).toEqual({ mode: 'dock-right' });
    expect(readPlacement({ mode: 'dock-right', dock: 0.4 })).toEqual({ mode: 'dock-right', dock: 0.4 });
    expect(readPlacement({ mode: 'float', rect: { x: 2, y: 2, w: 0.5, h: 0.5 } })).toEqual({ mode: 'float' });
    expect(readPlacement(null)).toBeNull();
  });

  it('keeps the good kinds and drops the bad ones; a wrong shape is nothing', () => {
    const got = readPlacements({
      placements: { html: { mode: 'tab' }, svg: { mode: 7 }, nonsense: { mode: 'tab' } },
    });
    expect(got).toEqual({ html: { mode: 'tab' } });
    expect(readPlacements('x')).toEqual({});
    expect(readPlacements({ placements: 3 })).toEqual({});
  });
});

describe('popping out to a browser window', () => {
  beforeEach(() => localStorage.clear());

  it('hands the artifact over under a one-off name, and reads it back', () => {
    const nonce = writeHandoff(art('a')) as string;
    expect(nonce).toMatch(/^[a-z0-9]{6,32}$/);
    expect(readHandoff(nonce)?.artifact.key).toBe('a');
  });

  it('reads nothing for a name that is missing, malformed or points at something that is not an artifact', () => {
    expect(readHandoff(undefined)).toBeNull();
    expect(readHandoff('nope1234')).toBeNull();
    expect(readHandoff('../../etc')).toBeNull();
    localStorage.setItem(
      'nvx.ancile.artifact-popout.bad12345',
      JSON.stringify({ at: 1, open: { artifact: { key: 'x', type: 'exe', content: 'y' } } }),
    );
    expect(readHandoff('bad12345')).toBeNull();
    localStorage.setItem('nvx.ancile.artifact-popout.junk1234', '{not json');
    expect(readHandoff('junk1234')).toBeNull();
  });

  it('sweeps handoffs older than a day when it writes another', () => {
    localStorage.setItem(
      'nvx.ancile.artifact-popout.old12345',
      JSON.stringify({ at: Date.now() - 3 * 86_400_000, open: art('a') }),
    );
    writeHandoff(art('b'));
    expect(localStorage.getItem('nvx.ancile.artifact-popout.old12345')).toBeNull();
  });
});
