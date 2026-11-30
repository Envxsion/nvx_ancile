/**
 * ------------------------------------------------------------------
 *  Title    |  The recent-items switcher
 *  Ref      |  KB1 (Free part; spec SB4) · DESIGN.md §13.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Ctrl+Tab, held like Alt+Tab in an operating system: the
 *           |  threads and notebooks you were in lately, most recent
 *           |  first, with a preview of the one the key is on. A quick
 *           |  tap goes back to the place before this one.
 *  How      |  Loads on first use (keys/SwitcherHost.tsx). While open,
 *           |  one capture-phase listener takes the keys: Tab or the
 *           |  down arrow go on, Shift+Tab or the up arrow go back,
 *           |  Enter chooses, Escape leaves. Letting go of the held
 *           |  key chooses, as does a click. In a browser, which keeps
 *           |  Ctrl+Tab, Alt+Q opens it and Alt is the key to hold.
 *           |  The list is the recent places that still exist.
 *  Note     |  Keys do nothing while an input method is composing.
 *           |  The preview reads the thread the way opening it does,
 *           |  so a thread already loaded costs nothing.
 * ------------------------------------------------------------------
 */

import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNotebooks, useThread, useThreads } from '../lib/data';
import { partsText } from '../lib/mappers';
import { Icon } from '../ui/Icon';
import { chordOf, useLayer } from './dispatch';
import { samePlace, stillThere } from './nav';
import { type Place, placeOfPath, readRecent } from './places';
import { useSwitcher } from './switcherState';
import './switcher.css';

const SHOWN = 8;

function Preview({
  place,
  title,
  notebookTitle,
}: {
  place: Place;
  title: string;
  notebookTitle: string | null;
}) {
  const thread = useThread(place.kind === 'thread' ? place.id : undefined).data;
  const notebooks = useNotebooks().data;
  if (place.kind === 'notebook') {
    const nb = notebooks?.find((n) => n.id === place.id);
    return (
      <div className="switcher__preview">
        <h3 className="switcher__ptitle">{title}</h3>
        {nb?.description ? <p className="switcher__pbody">{nb.description}</p> : null}
        {nb ? (
          <p className="switcher__pmeta" data-text="meta">
            {nb.sources} {nb.sources === 1 ? 'source' : 'sources'} · {nb.threads}{' '}
            {nb.threads === 1 ? 'thread' : 'threads'}
          </p>
        ) : null}
      </div>
    );
  }
  const messages = thread?.messages ?? [];
  const lastAnswer = [...messages].reverse().find((m) => m.role === 'assistant' && partsText(m.parts).trim());
  const lastQuestion = [...messages].reverse().find((m) => m.role === 'user' && partsText(m.parts).trim());
  const excerpt = (m: typeof lastAnswer, max: number) => {
    const t = m ? partsText(m.parts).replace(/\s+/g, ' ').trim() : '';
    return t.length > max ? `${t.slice(0, max).trimEnd()}…` : t;
  };
  return (
    <div className="switcher__preview">
      <h3 className="switcher__ptitle">{title}</h3>
      {notebookTitle ? (
        <p className="switcher__pmeta" data-text="meta">
          In {notebookTitle}
        </p>
      ) : null}
      {lastQuestion ? <p className="switcher__pq">{excerpt(lastQuestion, 160)}</p> : null}
      {lastAnswer ? (
        <p className="switcher__pbody">{excerpt(lastAnswer, 360)}</p>
      ) : thread ? (
        <p className="switcher__pmeta" data-text="meta">
          Nothing written here yet.
        </p>
      ) : (
        <p className="switcher__pmeta" data-text="meta">
          Loading the thread.
        </p>
      )}
    </div>
  );
}

export function Switcher() {
  const open = useSwitcher((s) => s.open);
  const hold = useSwitcher((s) => s.hold);
  const released = useSwitcher((s) => s.released);
  const close = useSwitcher((s) => s.close);
  useLayer(open);
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const threads = useThreads().data;
  const notebooks = useNotebooks().data;

  const places = useMemo(
    () =>
      open
        ? stillThere(readRecent(), {
            threads: threads ? new Set(threads.map((t) => t.id)) : undefined,
            notebooks: notebooks ? new Set(notebooks.map((n) => n.id)) : undefined,
          }).slice(0, SHOWN)
        : [],
    [open, threads, notebooks],
  );
  // The first place in the list is where you are (it was recorded on arrival), so the key lands on the one before.
  const here = placeOfPath(pathname);
  const start = places.length > 1 && here && places[0] && samePlace(places[0], here) ? 1 : 0;
  // Until a key moves it, the selection is the start; it is forgotten when the switcher closes.
  const [picked, setPicked] = useState<number | null>(null);
  const index = picked ?? start;
  const indexRef = useRef(index);
  indexRef.current = index;
  useEffect(() => {
    if (!open) setPicked(null);
  }, [open]);
  const setIndex = (next: number | ((i: number) => number)) =>
    setPicked((p) => (typeof next === 'function' ? next(p ?? start) : next));

  const titleOf = (p: Place): { title: string; notebookTitle: string | null } => {
    if (p.kind === 'notebook')
      return { title: notebooks?.find((n) => n.id === p.id)?.title ?? 'Notebook', notebookTitle: null };
    const t = threads?.find((x) => x.id === p.id);
    return {
      title: t?.title ?? 'Thread',
      notebookTitle: t?.notebookId ? (notebooks?.find((n) => n.id === t.notebookId)?.title ?? null) : null,
    };
  };

  const choose = (p: Place | undefined) => {
    close();
    if (!p) return;
    if (p.kind === 'thread') void navigate({ to: '/t/$threadId', params: { threadId: p.id } });
    else void navigate({ to: '/n/$notebookId', params: { notebookId: p.id } });
  };

  // What the listeners below read: always this render's, so they are set up once per opening.
  const latest = useRef({ choose, close, places, setIndex, hold });
  latest.current = { choose, close, places, setIndex, hold };

  // Letting go of the held key chooses what is selected. A tap over before this loaded chooses at once.
  const chosen = useRef(false);
  useEffect(() => {
    if (!open) {
      chosen.current = false;
      return;
    }
    if (released && !chosen.current) {
      chosen.current = true;
      latest.current.choose(latest.current.places[indexRef.current]);
    }
  }, [open, released]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const { choose, close, places, setIndex, hold } = latest.current;
      // While an input method is composing, the keys are its.
      if (e.isComposing || e.keyCode === 229) return;
      if (['Shift', 'Control', 'Meta', 'Alt'].includes(e.key)) return;
      const chord = chordOf(e);
      const key = chord.split('+').pop() ?? '';
      const step =
        key === 'tab' || key === 'arrowdown' || (hold === 'alt' && key === 'q')
          ? e.shiftKey && key !== 'arrowdown'
            ? -1
            : 1
          : key === 'arrowup'
            ? -1
            : 0;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (step) {
        stop();
        if (places.length) setIndex((i) => (i + step + places.length) % places.length);
      } else if (key === 'enter') {
        stop();
        chosen.current = true;
        choose(places[indexRef.current]);
      } else if (key === 'escape') {
        stop();
        chosen.current = true;
        close();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  // A tap that is over and has nothing to switch to leaves quietly.
  const none = places.length === 0;
  useEffect(() => {
    if (open && released && none) close();
  }, [open, released, none, close]);

  // The list takes focus while the switcher is open, and focus goes back to where it was when it closes.
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    listRef.current?.focus({ preventScroll: true });
    return () => before?.focus({ preventScroll: true });
  }, [open]);

  if (!open) return null;
  const current = places[index];
  const meta = current ? titleOf(current) : null;
  return (
    <div className="switcher-scrim" data-hidden={released || undefined}>
      <div
        className="switcher m-glass-thick"
        role="dialog"
        aria-modal="true"
        aria-label="Recent threads and notebooks"
      >
        {places.length ? (
          <>
            <div
              ref={listRef}
              tabIndex={0}
              className="switcher__list"
              role="listbox"
              aria-label="Recent places"
              aria-activedescendant={current ? `sw-${current.kind}-${current.id}` : undefined}
            >
              {places.map((p, i) => {
                const { title } = titleOf(p);
                return (
                  <div
                    key={`${p.kind}:${p.id}`}
                    id={`sw-${p.kind}-${p.id}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === index}
                    className="switcher__item"
                    data-selected={i === index || undefined}
                    onMouseEnter={() => setIndex(i)}
                    onClick={() => {
                      chosen.current = true;
                      choose(p);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        chosen.current = true;
                        choose(p);
                      }
                    }}
                  >
                    <Icon name={p.kind === 'thread' ? 'thread' : 'notebook'} size={14} />
                    <span className="switcher__title">{title}</span>
                  </div>
                );
              })}
            </div>
            {current && meta ? (
              <Preview place={current} title={meta.title} notebookTitle={meta.notebookTitle} />
            ) : null}
          </>
        ) : (
          <p className="switcher__empty">Nothing recent yet. Threads and notebooks you open appear here.</p>
        )}
      </div>
    </div>
  );
}
