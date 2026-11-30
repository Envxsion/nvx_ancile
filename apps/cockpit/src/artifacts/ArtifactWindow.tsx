/**
 * ------------------------------------------------------------------
 *  Title    |  Artifact window
 *  Ref      |  docs/artifacts.md (Windows) · DESIGN.md §13.11
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One artifact in a real window: moved by its head,
 *           |  sized from every edge and corner, docked at the left,
 *           |  right or bottom, floated anywhere, maximised, put away
 *           |  as a chip, made a tab in the main area, popped out to
 *           |  a browser window of its own, or closed.
 *  How      |  Drawn where the host (ArtifactWindows) says: it works
 *           |  out the rectangle, the stacking and whether the room
 *           |  can hold the window at all. The head carries the
 *           |  controls; the tile at its left is the grip a keyboard
 *           |  user moves it by (arrows; Alt with arrows sizes; Esc
 *           |  gives the focus back to what opened it). A press
 *           |  anywhere in the window brings it to the front.
 *  Note     |  Only a floating window casts a shadow: it is the one
 *           |  raised layer. Docked and tabbed windows separate by a
 *           |  hairline and a surface tint.
 * ------------------------------------------------------------------
 */

import { IconButton } from '@nvx/aperture';
import { type KeyboardEvent, useEffect, useRef } from 'react';
import { openInNewWindow } from '../lib/newWindow';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import { DropMenu, type MenuEntry } from '../ui/Menu';
import { Tip } from '../ui/primitives';
import { ArtifactTools, ArtifactView, copyText, useArtifactData, useArtifactSub } from './ArtifactView';
import { fileName, mimeOf, saveFile, TYPE_ICON } from './meta';
import { useArtifacts } from './store';
import type { DockEdge, Handle, Offer, Rect } from './winGeometry';
import { keyHold, useWindowHold } from './winHold';
import { isDock, type WindowState } from './winModel';
import { writeHandoff } from './winPopout';

const HANDLES: Handle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const SIDE_WORDS = { left: 'left', right: 'right', bottom: 'at the bottom' } as const;

export interface ArtifactWindowProps {
  win: WindowState;
  /** Where it is drawn: the clamped rectangle, in the room's pixels. */
  rect: Rect;
  room: Rect;
  z: number;
  /** False for a tab that is not the one showing: kept drawn (its frame keeps its state), out of sight. */
  shown: boolean;
  /** The room cannot hold this mode (too small to float or dock): the window fills it instead. */
  fills: boolean;
  layer: () => HTMLElement | null;
  wants: Partial<Record<DockEdge, number>>;
  onOffer: (o: Offer) => void;
  say: (words: string) => void;
}

export function ArtifactWindow(p: ArtifactWindowProps) {
  const { win, rect, room, say } = p;
  const st = useArtifacts;
  const { current } = useArtifactData(win.open);
  const sub = useArtifactSub(win.open);
  const focused = useArtifacts((s) => s.focusId === win.id);
  const ref = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const hold = useWindowHold({
    win,
    rect,
    room,
    layer: p.layer,
    wants: p.wants,
    onOffer: p.onOffer,
    say,
  });

  const mode = p.fills ? 'max' : win.mode;
  const placed = win.mode !== 'max' && win.mode !== 'min' && win.mode !== 'tab';
  const movable = placed && !p.fills;

  // Focus lands on the title, so a screen reader announces what opened; going away gives it back to what opened it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, at mount
  useEffect(() => {
    // What had the focus when the window opened (the card that opened it), if it was anything but the page.
    const a = document.activeElement as HTMLElement | null;
    opener.current = a && a !== document.body ? a : null;
    const raf = requestAnimationFrame(() => {
      if (useArtifacts.getState().focusId === win.id) (titleRef.current ?? ref.current)?.focus();
    });
    return () => {
      cancelAnimationFrame(raf);
      const o = opener.current;
      const now = document.activeElement;
      if (o?.isConnected && (!now || now === document.body)) o.focus?.();
    };
  }, []);

  /** Back to what opened the window, else to the main area: the window stays where it is. */
  const giveFocusBack = () => {
    const o = opener.current;
    (o?.isConnected ? o : document.getElementById('main'))?.focus?.();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      // Esc gives the focus back; it does not close a window someone placed (the close button does).
      e.preventDefault();
      giveFocusBack();
      say('Back to where you were');
    }
  };
  const onGripKey = (e: KeyboardEvent<HTMLElement>) => {
    const said = keyHold(e, { win, rect, room });
    if (said) {
      e.preventDefault();
      say(said);
    }
  };

  const place = (m: 'dock-left' | 'dock-right' | 'dock-bottom' | 'float' | 'tab') => {
    st.getState().place(win.id, m, room);
    say(
      m === 'float'
        ? 'Floating'
        : m === 'tab'
          ? 'Opened as a tab in the main area'
          : `Docked ${SIDE_WORDS[m.slice(5) as DockEdge]}`,
    );
  };
  const toggleMax = () => {
    st.getState().maximise(win.id);
    say(win.mode === 'max' ? 'Restored' : 'Maximised');
  };
  const popOut = () => {
    const nonce = writeHandoff(win.open);
    if (!nonce) {
      notify({
        level: 'warn',
        title: 'Could not open a new window for this',
        body: 'The browser would not hold the artifact for it. Download it instead, or keep it here.',
      });
      return;
    }
    if (openInNewWindow(`/artifact/popout?h=${nonce}`)) st.getState().closeWindow(win.id);
  };

  const menu: MenuEntry[] = [
    {
      label: 'Dock left',
      icon: 'panelLeft',
      disabled: win.mode === 'dock-left',
      onSelect: () => place('dock-left'),
    },
    {
      label: 'Dock right',
      icon: 'panelRight',
      disabled: win.mode === 'dock-right',
      onSelect: () => place('dock-right'),
    },
    {
      label: 'Dock at the bottom',
      icon: 'panelBottom',
      disabled: win.mode === 'dock-bottom',
      onSelect: () => place('dock-bottom'),
    },
    {
      label: 'Float over the conversation',
      icon: 'floatWindow',
      disabled: win.mode === 'float',
      onSelect: () => place('float'),
    },
    {
      label: 'Open as a tab in the main area',
      icon: 'tabWindow',
      disabled: win.mode === 'tab',
      onSelect: () => place('tab'),
    },
    { kind: 'separator' },
    { label: 'Pop out to a new window', icon: 'ext', onSelect: popOut },
    { kind: 'separator' },
    { label: 'Copy the code', icon: 'copy', onSelect: () => current && copyText(current.content, 'Code') },
    {
      label: 'Download',
      icon: 'download',
      onSelect: () =>
        current &&
        saveFile(
          fileName(current.type, win.open.artifact.key, current.language),
          mimeOf(current.type),
          current.content,
        ),
    },
  ];

  const title = current?.title ?? win.open.artifact.title;
  const edge = isDock(win.mode) ? (win.mode.slice(5) as DockEdge) : null;

  return (
    <aside
      ref={ref}
      tabIndex={-1}
      className="artifact-panel art-win"
      data-layer=""
      data-mode={mode}
      data-asked={win.mode}
      data-focused={focused || undefined}
      data-holding={hold.holding || undefined}
      hidden={!p.shown}
      aria-label={`Artifact: ${title}`}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: p.z }}
      onKeyDown={onKeyDown}
      onPointerDownCapture={() => {
        if (useArtifacts.getState().focusId !== win.id) st.getState().focusWindow(win.id);
      }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: holding and double-clicking the head are a pointer's shortcuts; the keyboard has the grip and the Maximise button */}
      <header
        className="artifact-panel__head art-win__head"
        data-movable={movable || undefined}
        onDoubleClick={(e) => {
          if (placed && !(e.target as HTMLElement).closest('button, a')) toggleMax();
        }}
        {...(movable ? hold.headProps : {})}
      >
        {movable ? (
          <Tip label="Move the window" side="bottom">
            <button
              type="button"
              className="artifact-panel__tile art-win__grip"
              aria-label="Move the window. Arrow keys move it; Alt with the arrows sizes it."
              onKeyDown={onGripKey}
            >
              <Icon name={current ? TYPE_ICON[current.type] : 'file'} size={15} />
            </button>
          </Tip>
        ) : (
          <span className="artifact-panel__tile" aria-hidden="true">
            <Icon name={current ? TYPE_ICON[current.type] : 'file'} size={15} />
          </span>
        )}
        <div className="artifact-panel__titles">
          <h2 className="artifact-panel__title" dir="auto" ref={titleRef} tabIndex={-1} title={title}>
            {title}
          </h2>
          <p className="artifact-panel__sub">{sub}</p>
        </div>
        <div className="artifact-panel__tools art-win__controls">
          <ArtifactTools open={win.open} />
          <DropMenu
            trigger={
              <IconButton type="button" size="sm" label="Place this window">
                <Icon name="layout" size={14} />
              </IconButton>
            }
            items={menu}
          />
          {win.mode !== 'tab' ? (
            <Tip label="Put away as a chip">
              <IconButton
                type="button"
                size="sm"
                label="Minimise to a chip"
                tip={false}
                onClick={() => {
                  st.getState().minimise(win.id);
                  say('Minimised to a chip');
                }}
              >
                <Icon name="minus" size={14} />
              </IconButton>
            </Tip>
          ) : null}
          {win.mode !== 'tab' ? (
            <Tip label={win.mode === 'max' ? 'Restore' : 'Maximise'}>
              <IconButton
                type="button"
                size="sm"
                label={win.mode === 'max' ? 'Restore the window' : 'Maximise the window'}
                tip={false}
                aria-pressed={win.mode === 'max'}
                onClick={toggleMax}
              >
                <Icon name={win.mode === 'max' ? 'restoreWindow' : 'expand'} size={14} />
              </IconButton>
            </Tip>
          ) : null}
          <Tip label="Close">
            <IconButton
              type="button"
              size="sm"
              label="Close the artifact"
              tip={false}
              onClick={() => st.getState().closeWindow(win.id)}
            >
              <Icon name="close" size={14} />
            </IconButton>
          </Tip>
        </div>
      </header>

      <ArtifactView open={win.open} onPick={(v) => st.getState().pick(v, win.id)} />

      {win.mode === 'float' && !p.fills
        ? HANDLES.map((h) => (
            <div key={h} className="art-win__edge" data-h={h} aria-hidden="true" {...hold.edgeProps(h)} />
          ))
        : null}
      {edge && !p.fills ? (
        <div
          className="art-win__dock-edge"
          data-edge={edge}
          role="separator"
          tabIndex={0}
          aria-orientation={edge === 'bottom' ? 'horizontal' : 'vertical'}
          aria-label="Resize the window. Arrow keys change its size."
          aria-valuenow={edge === 'bottom' ? Math.round(rect.h) : Math.round(rect.w)}
          aria-valuemin={edge === 'bottom' ? 200 : 280}
          aria-valuemax={Math.round(edge === 'bottom' ? room.h : room.w)}
          onKeyDown={onGripKey}
          {...hold.dockProps}
        />
      ) : null}
    </aside>
  );
}
