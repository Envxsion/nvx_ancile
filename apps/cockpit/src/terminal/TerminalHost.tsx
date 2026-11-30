/**
 * ------------------------------------------------------------------
 *  Title    |  The terminal dock
 *  Ref      |  UR1 (tablet) · D11 (Arrive)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Put the terminal tile where the study draws it: along
 *           |  the bottom, under the thread and the side panel,
 *           |  300 px tall by default and resizable from its top
 *           |  edge. On a tablet, and in a window too narrow for a
 *           |  dock, it is a sheet that slides up over the thread, from
 *           |  a grabber at the bottom (a tablet) or from the palette
 *           |  and the keys (a narrow window).
 *  How      |  A lazy chunk: the shell mounts it the first time the
 *           |  terminal is opened and keeps it mounted after, hidden,
 *           |  so showing it again does not reload the screen. It
 *           |  reads the list every two seconds while it is open, opens
 *           |  Your shell when there is none (once, never in a loop
 *           |  after a failure), and answers New terminal tab from the
 *           |  palette and the keys. It arrives on D11's Arrive intent
 *           |  and leaves on Withdraw.
 *  Note     |  The dock is drawn by the shell's grid (`data-terminal`,
 *           |  `--term-h`, shell.css and terminal.css); this file only
 *           |  fills it. Hiding the tile does not stop a shell:
 *           |  Core holds it, and showing the tile reattaches.
 * ------------------------------------------------------------------
 */

import { useIntentTransition } from '@nvx/aperture';
import { AnimatePresence, m as motion } from 'motion/react';
import { type PointerEvent as ReactPointerEvent, useEffect, useRef } from 'react';
import { useConnection } from '../lib/connection';
import { SHELL_BREAKS, useDeviceClass, useInputMode, useWindowBelow } from '../runtime';
import { useCurrentView } from '../runtime/attention';
import { useTerminalSignals, useWaitingToast } from './agentState';
import { useAnswerAsk, useCloseTerminal, useOpenShell, useTerminals } from './api';
import { DEFAULT_HEIGHT, useTerminalUi } from './store';
import { TerminalTile } from './TerminalTile';
import { httpTransport } from './transport';

export function TerminalHost() {
  const open = useTerminalUi((s) => s.open);
  const height = useTerminalUi((s) => s.height);
  const activeId = useTerminalUi((s) => s.activeId);
  const wantNewTab = useTerminalUi((s) => s.wantNewTab);
  const { setOpen, setActive, setHeight } = useTerminalUi.getState();
  const tablet = useDeviceClass() === 'tablet';
  const narrow = useWindowBelow(SHELL_BREAKS.railOverlay);
  const sheet = tablet || narrow;
  const touch = useInputMode() === 'touch';
  const offline = useConnection((s) => s.status === 'offline');

  const terminals = useTerminals(open, true);
  const openShell = useOpenShell();
  const close = useCloseTerminal();
  const answer = useAnswerAsk();
  // EH1b: the terminal signals, and the tabs' claims (a program waiting on you, an agent working).
  const view = useCurrentView();
  useTerminalSignals(terminals.data?.items ?? null, view);
  useWaitingToast(terminals.data?.items ?? null, open);

  // Your shell opens when the tile opens with none (once per opening; a failure waits for a press).
  const tried = useRef(false);
  const list = terminals.data ?? null;
  useEffect(() => {
    if (!open) {
      tried.current = false;
      return;
    }
    if (tried.current || !list || list.helper.state !== 'ok' || openShell.isPending) return;
    if (!list.items.some((t) => t.kind === 'shell')) {
      tried.current = true;
      openShell.mutate();
    }
  }, [open, list, openShell]);

  // New terminal tab, from the palette or the keys: one new shell for each request after the first.
  const seen = useRef(wantNewTab);
  useEffect(() => {
    if (wantNewTab === seen.current) return;
    seen.current = wantNewTab;
    if (list?.helper.state === 'ok' || !list) openShell.mutate();
  }, [wantNewTab, list, openShell]);

  const away = (terminals.isError && !!terminals.data) || offline;
  const err =
    openShell.error && 'body' in openShell.error
      ? (openShell.error as { body: { error: { code: string; title: string; hint: string } } }).body.error
      : null;

  const arrive = useIntentTransition('arrive', { layer: 3 });
  const withdraw = useIntentTransition('withdraw', { layer: 3 });

  const onResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const startY = e.clientY;
    const start = height;
    const el = e.currentTarget;
    const shell = document.querySelector<HTMLElement>('.shell');
    el.setPointerCapture(e.pointerId);
    document.documentElement.dataset.resizing = '';
    const next = (y: number) =>
      Math.round(Math.max(160, Math.min(start + (startY - y), window.innerHeight * 0.7)));
    const move = (ev: PointerEvent) => shell?.style.setProperty('--term-h', `${next(ev.clientY)}px`);
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      delete document.documentElement.dataset.resizing;
      shell?.style.removeProperty('--term-h');
      setHeight(next(ev.clientY));
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up, { once: true });
  };

  const grabber = sheet ? (
    <button
      type="button"
      className="term-grab"
      aria-label="Slide the terminal down"
      title="Slide the terminal down"
      onClick={() => setOpen(false)}
    >
      <span aria-hidden="true" />
    </button>
  ) : null;

  const tile = (
    <TerminalTile
      list={list}
      away={away}
      openError={err}
      activeId={activeId}
      onActive={setActive}
      onNewShell={() => openShell.mutate()}
      onClose={(id) => close.mutate(id)}
      onHide={() => setOpen(false)}
      onAnswer={(terminal, ask, v) => answer.mutate({ terminal, ask, answer: v })}
      transport={httpTransport}
      touch={touch}
      grabber={grabber}
    />
  );

  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.aside
          key="terminal"
          className="term-dock"
          data-sheet={sheet || undefined}
          aria-label="Terminal"
          style={sheet ? { height: Math.min(height || DEFAULT_HEIGHT, 560) } : undefined}
          initial={{ y: 24, opacity: 0 }}
          animate={{ y: 0, opacity: 1, transition: arrive }}
          exit={{ y: 24, opacity: 0, transition: withdraw }}
        >
          {sheet ? null : (
            <div
              className="term-dock__resize"
              aria-hidden="true"
              onPointerDown={onResize}
              onDoubleClick={() => setHeight(DEFAULT_HEIGHT)}
            />
          )}
          {tile}
        </motion.aside>
      ) : null}
    </AnimatePresence>
  );
}
