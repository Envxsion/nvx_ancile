/**
 * ------------------------------------------------------------------
 *  Title    |  Artifact windows: the host
 *  Ref      |  docs/artifacts.md (Windows) · DESIGN.md §13.11
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The layer the artifact windows live in: it measures the
 *           |  room (the main area), lays every window out, draws the
 *           |  tabs over the main area, the chips of minimised windows
 *           |  and the outline a window offers while it is held at an
 *           |  edge, and tells the shell how much of the main area the
 *           |  docks and the tab strip take.
 *  How      |  Rendered inside `<main>` by the shell, so a window is
 *           |  bound by the workspace and never reaches over the title
 *           |  bar, the sidebar or the status bar. Windows are drawn by
 *           |  ArtifactWindow where `layoutWindows` puts them. The
 *           |  shell's workspace is made smaller with the inline
 *           |  custom properties `--art-l`, `--art-r`, `--art-b` and
 *           |  `--art-t` on `<main>` (workspace.css reads them), and
 *           |  `data-art-tab` while a tab covers the conversation.
 *  Note     |  A first draw writes the rectangle or dock size the
 *           |  window got to the store, so the next change starts from
 *           |  what is on screen. A live region says what a key did.
 * ------------------------------------------------------------------
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useContextFact } from '../runtime/context';
import { Icon } from '../ui/Icon';
import { ArtifactWindow } from './ArtifactWindow';
import { TYPE_ICON } from './meta';
import { useArtifacts } from './store';
import { type DockEdge, type Offer, offerRect, type Rect, roomOf } from './winGeometry';
import { layoutWindows, TAB_H, TAB_H_TOUCH, wantedDock } from './winLayout';
import { byId, type WindowState } from './winModel';

/** The room: the layer's own size, kept as the window changes it. */
function useRoom(ref: React.RefObject<HTMLElement | null>): Rect {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () =>
      setSize((s) =>
        s.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight },
      );
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return useMemo(() => roomOf(size.w, size.h), [size.w, size.h]);
}

function Tabs({ tabs, active }: { tabs: WindowState[]; active: string | null }) {
  const st = useArtifacts;
  return (
    <div className="art-tabs" role="tablist" aria-label="The main area">
      <button
        type="button"
        role="tab"
        className="art-tab"
        aria-selected={active === null}
        onClick={() => useArtifacts.setState({ activeTab: null })}
      >
        <Icon name="thread" size={13} />
        <span className="art-tab__name">Conversation</span>
      </button>
      {tabs.map((w) => (
        <span key={w.id} className="art-tab-wrap" data-selected={active === w.id || undefined}>
          <button
            type="button"
            role="tab"
            className="art-tab"
            aria-selected={active === w.id}
            onClick={() => st.getState().focusWindow(w.id)}
          >
            <Icon name={TYPE_ICON[w.open.artifact.type]} size={13} />
            <span className="art-tab__name" dir="auto" title={w.open.artifact.title}>
              {w.open.artifact.title}
            </span>
          </button>
          <button
            type="button"
            className="art-tab__close"
            aria-label={`Close ${w.open.artifact.title}`}
            onClick={() => st.getState().closeWindow(w.id)}
          >
            <Icon name="close" size={12} />
          </button>
        </span>
      ))}
    </div>
  );
}

function Tray({ chips }: { chips: WindowState[] }) {
  if (!chips.length) return null;
  return (
    <div className="art-tray" data-layer="" role="group" aria-label="Artifact windows put away">
      {chips.map((w) => (
        <span key={w.id} className="art-chip">
          <button
            type="button"
            className="art-chip__open"
            aria-label={`Show ${w.open.artifact.title}`}
            onClick={() => useArtifacts.getState().restore(w.id)}
          >
            <Icon name={TYPE_ICON[w.open.artifact.type]} size={13} />
            <span className="art-chip__name" dir="auto" title={w.open.artifact.title}>
              {w.open.artifact.title}
            </span>
          </button>
          <button
            type="button"
            className="art-chip__close"
            aria-label={`Close ${w.open.artifact.title}`}
            onClick={() => useArtifacts.getState().closeWindow(w.id)}
          >
            <Icon name="close" size={12} />
          </button>
        </span>
      ))}
    </div>
  );
}

export function ArtifactWindows() {
  const windows = useArtifacts((s) => s.windows);
  const activeTab = useArtifacts((s) => s.activeTab);
  const placements = useArtifacts((s) => s.placements);
  const layerRef = useRef<HTMLDivElement>(null);
  const room = useRoom(layerRef);
  const [offer, setOffer] = useState<Offer>(null);
  const [said, setSaid] = useState({ text: '', n: 0 });
  const say = useCallback((text: string) => setSaid((s) => ({ text, n: s.n + 1 })), []);
  const ready = room.w > 0 && room.h > 0;

  // The tab strip is as tall as a press target is on this device (a finger, or large targets in Settings).
  const sizedFor = useContextFact('hit');
  const large = useContextFact('large');
  const tabH = sizedFor === 'touch' || large ? TAB_H_TOUCH : TAB_H;
  const layout = useMemo(
    () =>
      ready ? layoutWindows(windows, room, activeTab, (w) => placements[w.open.artifact.type], tabH) : null,
    [ready, windows, room, activeTab, placements, tabH],
  );

  // What the docks and the tab strip take from the conversation, on <main> where the workspace reads it.
  const inset = layout?.insets;
  const tabOn = activeTab !== null && windows.some((w) => w.id === activeTab && w.mode === 'tab');
  const top = inset?.top;
  const left = inset?.left;
  const right = inset?.right;
  const bottom = inset?.bottom;
  useLayoutEffect(() => {
    const main = layerRef.current?.parentElement;
    if (!main || top === undefined || left === undefined || right === undefined || bottom === undefined)
      return;
    const vars: [string, number][] = [
      ['--art-t', top],
      ['--art-l', left],
      ['--art-r', right],
      ['--art-b', bottom],
    ];
    for (const [k, v] of vars) main.style.setProperty(k, `${v}px`);
    if (tabOn) main.setAttribute('data-art-tab', '');
    return () => {
      for (const [k] of vars) main.style.removeProperty(k);
      main.removeAttribute('data-art-tab');
    };
  }, [top, left, right, bottom, tabOn]);

  // A window's first draw is kept: its rectangle or dock size is in the store from then on.
  useEffect(() => {
    if (!layout) return;
    const st = useArtifacts.getState();
    for (const f of layout.seeds.floats) st.setRect(f.id, f.rect, room, false);
    for (const d of layout.seeds.docks) st.setDock(d.id, d.px, room, false);
  }, [layout, room]);

  const tabs = windows.filter((w) => w.mode === 'tab');
  const chips = windows.filter((w) => w.mode === 'min');
  const wantsOf = (w: WindowState): Partial<Record<DockEdge, number>> => {
    const p = placements[w.open.artifact.type];
    const out: Partial<Record<DockEdge, number>> = {};
    for (const e of ['left', 'right', 'bottom'] as const) {
      const v = wantedDock(p, e, room);
      if (v !== undefined) out[e] = v;
    }
    return out;
  };
  const focused = useArtifacts((s) => s.focusId);
  const outline =
    offer && focused ? offerRect(offer, room, wantsOf(byId({ windows }, focused) as WindowState)) : null;

  return (
    <div ref={layerRef} className="art-layer" data-layer-room="" data-offer={offer?.kind}>
      {tabs.length ? <Tabs tabs={tabs} active={activeTab} /> : null}
      {layout
        ? windows.map((w, i) => {
            const p = layout.placed[w.id];
            if (!p || w.mode === 'min') return null;
            return (
              <ArtifactWindow
                key={w.id}
                win={w}
                rect={p.rect}
                room={room}
                z={10 + i}
                shown={p.shown}
                fills={p.fills}
                layer={() => layerRef.current}
                wants={wantsOf(w)}
                onOffer={setOffer}
                say={say}
              />
            );
          })
        : null}
      {outline ? (
        <div
          className="art-outline"
          aria-hidden="true"
          style={{ left: outline.x, top: outline.y, width: outline.w, height: outline.h }}
        />
      ) : null}
      <Tray chips={chips} />
      <p className="sr-only" role="status" aria-live="polite" key={said.n}>
        {said.text}
      </p>
    </div>
  );
}
