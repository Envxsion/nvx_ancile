/**
 * ------------------------------------------------------------------
 *  Title    |  The screen: xterm.js on a terminal's stream
 *  Ref      |  docs/terminal.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw one terminal: its output from the ring (replayed
 *           |  on a reload), what is typed back, the gutter's pendants
 *           |  for each marked command, and the tile's colours.
 *  How      |  A lazy chunk of its own: xterm.js, its fit addon and its
 *           |  WebGL addon are imported only when this mounts, so the
 *           |  entry bundle does not grow. WebGL is tried and the DOM
 *           |  renderer is the fallback (xterm 6 has no canvas one).
 *           |  Typing is batched every 16 ms (InputBatcher). Marks come
 *           |  through the OSC 133 handler; each command gets a marker
 *           |  at its prompt line, and the gutter is drawn from the
 *           |  markers on every scroll and render.
 *  Note     |  While old output is being replayed the screen's own
 *           |  answers (a cursor report, a device query) are dropped:
 *           |  Core says `live` when the ring has been sent, and the
 *           |  write queue is allowed to drain first, so a reload can
 *           |  never type into the shell. Output stays on this screen:
 *           |  it is not stored, logged or put in a toast. An agent's
 *           |  tab is read-only: no keys are sent from it.
 * ------------------------------------------------------------------
 */

import type { TerminalEvent } from '@nvx/contracts';
import '@xterm/xterm/css/xterm.css';
import type { IMarker, Terminal } from '@xterm/xterm';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { applyMark, type Block, describeBlock, readMark } from './blocks';
import { noteMark } from './history';
import { readFont, readTheme, watchWorld } from './theme';
import { decodeBytes, InputBatcher, type TerminalTransport } from './transport';

/** What the tile can do to the screen from outside (the touch key row, copy). */
export type NamedKey = 'esc' | 'tab' | 'up' | 'down' | 'left' | 'right';

export interface XtermHandle {
  /** Type as the person: sent like any key, in order. Does nothing on a read-only tab. */
  send(data: string): void;
  /** A key from the touch key row. Arrows follow the program's cursor mode, as a keyboard's would. */
  key(name: NamedKey): void;
  /** Ctrl is held for the next key typed (the touch key row's Ctrl). */
  armCtrl(on: boolean): void;
  focus(): void;
  selection(): string;
}

export interface XtermViewProps {
  id: string;
  readOnly: boolean;
  transport: TerminalTransport;
  onEvent?: (e: TerminalEvent) => void;
  handle?: Ref<XtermHandle>;
  /** The armed Ctrl was used by a key (so the key row can let go of it). */
  onCtrlUsed?: () => void;
  /** The screen could not start (xterm failed to load). */
  onFailed?: (e: unknown) => void;
}

/** Chords the app keeps for itself while the screen has focus: the palette, the terminal's own key, Settings, a new thread. */
export function appChord(
  e: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'key' | 'code'>,
): boolean {
  if (!e.ctrlKey && !e.metaKey) return false;
  const k = e.key.toLowerCase();
  if (k === 'k' && !e.shiftKey && e.metaKey) return true;
  if (k === 'k' && !e.shiftKey && !e.altKey && e.ctrlKey && !e.metaKey) return true;
  if (e.code === 'Backquote') return true;
  if (k === ',' && !e.shiftKey) return true;
  if (k === 'o' && e.shiftKey) return true;
  return false;
}

interface Pendant {
  block: Block;
  top: number;
}

export function XtermView({
  id,
  readOnly,
  transport,
  onEvent,
  handle,
  onFailed,
  onCtrlUsed,
}: XtermViewProps) {
  const wrap = useRef<HTMLDivElement | null>(null);
  const host = useRef<HTMLDivElement | null>(null);
  const api = useRef<XtermHandle | null>(null);
  const [pendants, setPendants] = useState<Pendant[]>([]);
  const events = useRef(onEvent);
  events.current = onEvent;
  const failed = useRef(onFailed);
  failed.current = onFailed;
  const ctrlUsed = useRef(onCtrlUsed);
  ctrlUsed.current = onCtrlUsed;

  useImperativeHandle(handle, () => ({
    send: (d) => api.current?.send(d),
    key: (n) => api.current?.key(n),
    armCtrl: (on) => api.current?.armCtrl(on),
    focus: () => api.current?.focus(),
    selection: () => api.current?.selection() ?? '',
  }));

  useEffect(() => {
    let disposed = false;
    let cleanup: () => void = () => undefined;
    (async () => {
      let mods: [
        typeof import('@xterm/xterm'),
        typeof import('@xterm/addon-fit'),
        typeof import('@xterm/addon-webgl') | null,
      ];
      try {
        mods = await Promise.all([
          import('@xterm/xterm'),
          import('@xterm/addon-fit'),
          import('@xterm/addon-webgl').catch(() => null),
        ]);
      } catch (e) {
        failed.current?.(e);
        return;
      }
      const el = host.current;
      const outer = wrap.current;
      if (disposed || !el || !outer) return;
      const [{ Terminal: Term }, { FitAddon }, webgl] = mods;

      const term: Terminal = new Term({
        ...readFont(outer),
        lineHeight: 16 / 13,
        cursorBlink: false,
        cursorStyle: 'block',
        scrollback: 20_000,
        allowProposedApi: true,
        disableStdin: readOnly,
        theme: readTheme(outer),
        // The gutter is drawn by the tile, so a person who has asked for less motion gets none from the screen either.
        smoothScrollDuration: 0,
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(el);
      if (webgl) {
        try {
          const gl = new webgl.WebglAddon();
          gl.onContextLoss(() => gl.dispose());
          term.loadAddon(gl);
        } catch {
          /* the DOM renderer draws instead */
        }
      }
      const doFit = () => {
        try {
          fit.fit();
        } catch {
          /* hidden or zero-sized: the next resize fits it */
        }
      };
      doFit();
      void document.fonts?.ready.then(() => !disposed && doFit());

      /* ---- keys out ---- */
      const batcher = new InputBatcher((d) => transport.input(id, d));
      let replaying = true;
      let ctrlArmed = false;
      if (!readOnly) {
        term.onData((d) => {
          if (replaying) return;
          let out = d;
          if (ctrlArmed && d.length === 1) {
            const c = d.toUpperCase().charCodeAt(0);
            if (c >= 64 && c <= 95) out = String.fromCharCode(c - 64);
            ctrlArmed = false;
            ctrlUsed.current?.();
          }
          batcher.push(out);
        });
      }
      term.attachCustomKeyEventHandler((e) => {
        if (e.type !== 'keydown') return true;
        if (appChord(e)) return false;
        if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'c' && term.hasSelection()) {
          void navigator.clipboard?.writeText(term.getSelection()).catch(() => undefined);
          term.clearSelection();
          return false;
        }
        if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'c') {
          void navigator.clipboard?.writeText(term.getSelection()).catch(() => undefined);
          return false;
        }
        return true;
      });
      api.current = {
        send: (d) => {
          if (!readOnly) batcher.push(d);
        },
        key: (n) => {
          if (readOnly) return;
          const app = term.modes.applicationCursorKeysMode;
          const arrow = (c: string) => `\u001b${app ? 'O' : '['}${c}`;
          const keys: Record<NamedKey, string> = {
            esc: '\u001b',
            tab: '\t',
            up: arrow('A'),
            down: arrow('B'),
            right: arrow('C'),
            left: arrow('D'),
          };
          batcher.push(keys[n]);
        },
        armCtrl: (on) => {
          ctrlArmed = on;
        },
        focus: () => term.focus(),
        selection: () => term.getSelection(),
      };

      /* ---- size ---- */
      let sizeTimer: ReturnType<typeof setTimeout> | undefined;
      const sizeDisposable = term.onResize(({ cols, rows }) => {
        if (readOnly) return;
        clearTimeout(sizeTimer);
        sizeTimer = setTimeout(() => void transport.resize(id, cols, rows).catch(() => undefined), 120);
      });
      let frame = 0;
      const ro =
        typeof ResizeObserver === 'undefined'
          ? null
          : new ResizeObserver(() => {
              cancelAnimationFrame(frame);
              frame = requestAnimationFrame(doFit);
            });
      ro?.observe(outer);
      if (!readOnly) void transport.resize(id, term.cols, term.rows).catch(() => undefined);

      /* ---- the gutter: a marker per command, drawn from where the markers are ---- */
      let blocks: Block[] = [];
      let nextBlock = 1;
      let inputMarker: IMarker | null = null;
      const markers = new Map<number, IMarker>();
      let paint = 0;
      const place = () => {
        cancelAnimationFrame(paint);
        paint = requestAnimationFrame(() => {
          const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
          if (!screen || term.rows === 0) return;
          const cell = screen.getBoundingClientRect().height / term.rows;
          const offset = screen.offsetTop;
          const top = term.buffer.active.viewportY;
          const next: Pendant[] = [];
          for (const b of blocks) {
            const m = markers.get(b.id);
            if (!m || m.isDisposed || m.line < top || m.line >= top + term.rows) continue;
            next.push({ block: b, top: offset + (m.line - top) * cell });
          }
          setPendants(next);
        });
      };
      term.onScroll(place);
      term.onRender(place);
      term.onResize(place);
      term.parser.registerOscHandler(133, (data) => {
        const m = readMark(data);
        if (!m) return true;
        if (m.kind === 'input') {
          inputMarker?.dispose();
          inputMarker = term.registerMarker(0) ?? null;
        } else if (m.kind === 'start') {
          const marker = inputMarker && !inputMarker.isDisposed ? inputMarker : term.registerMarker(0);
          const bid = nextBlock++;
          blocks = applyMark(blocks, m, bid);
          if (marker) markers.set(bid, marker);
          inputMarker = null;
          // K2a: Keystone's command history and the UR2 signals (a replay after a reload is not new).
          if (!replaying) noteMark(id, m, { agent: readOnly });
        } else if (m.kind === 'end') {
          blocks = applyMark(blocks, m, 0);
          if (!replaying) noteMark(id, m, { agent: readOnly });
        }
        place();
        return true;
      });

      /* ---- the stream ---- */
      const close = transport.open(id, 0, {
        onEvent: (e) => {
          if (e.type === 'output') term.write(decodeBytes(e.data));
          else if (e.type === 'reset') {
            term.reset();
            blocks = [];
            markers.clear();
            replaying = true;
            setPendants([]);
          } else if (e.type === 'live') {
            // Let the screen finish reading the replayed output before it may answer anything.
            term.write('', () => {
              replaying = false;
            });
          }
          events.current?.(e);
        },
      });

      // The theme follows the world.
      const unwatch = watchWorld(() => {
        term.options.theme = readTheme(outer);
      });

      cleanup = () => {
        close();
        unwatch();
        ro?.disconnect();
        cancelAnimationFrame(frame);
        cancelAnimationFrame(paint);
        clearTimeout(sizeTimer);
        sizeDisposable.dispose();
        batcher.dispose();
        api.current = null;
        term.dispose();
      };
    })();
    return () => {
      disposed = true;
      cleanup();
    };
  }, [id, readOnly, transport]);

  return (
    <div className="term-screen" ref={wrap} data-readonly={readOnly || undefined}>
      <div className="term-gutter" aria-hidden="false">
        {pendants.map(({ block, top }) => (
          <button
            type="button"
            key={block.id}
            className="term-pd"
            data-state={block.state}
            style={{ top }}
            aria-label={describeBlock(block)}
          >
            <svg viewBox="0 0 14 16" aria-hidden="true">
              <circle className="term-pd__loop" cx="7" cy="2.3" r="1.5" />
              <path
                className="term-pd__drop"
                d="M7 4.4C10.7 7.5 12.3 9.9 12.3 11.4A5.3 4.6 0 0 1 1.7 11.4C1.7 9.9 3.3 7.5 7 4.4z"
              />
              {block.state === 'ok' ? <path className="term-pd__mark" d="M4.5 11.3l1.7 1.7 3.2-3.4" /> : null}
              {block.state === 'fail' ? (
                <path className="term-pd__mark" d="M7.7 4.9L6.2 8.3 8.1 10 6.1 12.3 7 16" />
              ) : null}
            </svg>
            <small className="term-pd__tip">{describeBlock(block)}</small>
          </button>
        ))}
      </div>
      <div className="term-host" ref={host} />
    </div>
  );
}
