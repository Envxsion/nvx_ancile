/**
 * ------------------------------------------------------------------
 *  Title    |  Panes in the bar, and the Panes button
 *  Ref      |  WS4 · WS1 (small screens fall back to sheets)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A pane folded into the bar (by you, for room, or out of
 *           |  view behind a maximised pane) is a small card in the
 *           |  status bar: its icon and name. Press it and it comes
 *           |  back. On a small screen, the Panes button in the title
 *           |  bar opens the panes that are not on screen as a sheet.
 *  How      |  The workspace publishes its cards to the store; this
 *           |  draws them. Five at most, then "+N" with a menu of the
 *           |  rest. Nothing is drawn while nothing is folded (QU1).
 * ------------------------------------------------------------------
 */

import { IconButton } from '@nvx/aperture';
import { useEffect } from 'react';
import { useThreads } from '../lib/data';
import { useClaim } from '../runtime/attention';
import { Icon } from '../ui/Icon';
import { DropMenu, type MenuEntry } from '../ui/Menu';
import { useLayoutDialog } from './dialogs';
import { type Hidden, showHidden, useHidden } from './hidden';
import { clearNote, undo, useWorkspace } from './store';
import { iconOf, labelOf } from './surfaces';
import type { WorkspaceLayout } from './tree';
import { kindOf, surfacesOf } from './tree';

const MAX_CARDS = 5;

/** The words of a hidden pane, with its tabs ("Sources and 2 more"). */
function useHiddenName() {
  const threads = useThreads();
  const name = (s: string) => labelOf(s, { thread: (id) => threads.data?.find((t) => t.id === id)?.title });
  const hiddenName = (h: Hidden) =>
    h.tabs.length > 1 ? `${name(h.surface)} and ${h.tabs.length - 1} more` : name(h.surface);
  return { name, hiddenName };
}

const hiddenTitle = (h: Hidden, words: string) =>
  h.why === 'room'
    ? `${words}: folded for room. Show it`
    : h.why === 'minimised'
      ? `${words}: minimised window. Bring it back`
      : h.why === 'closed'
        ? `Show ${words}`
        : `Bring back ${words}`;

export function WorkspaceCards() {
  const hidden = useHidden();
  const { name, hiddenName } = useHiddenName();
  if (!hidden.length) return null;
  const shown = hidden.slice(0, MAX_CARDS);
  const rest = hidden.slice(MAX_CARDS);
  return (
    <span className="ws-cards" role="group" aria-label="Hidden panes">
      {shown.map((h) => (
        <button
          key={h.key}
          type="button"
          className="ws-card"
          data-card={h.surface}
          data-why={h.why}
          title={hiddenTitle(h, hiddenName(h))}
          onClick={(e) => showHidden(h, name(h.surface), e.currentTarget)}
        >
          <Icon name={iconOf(h.surface)} size={12} />
          <span className="ws-card__name">{hiddenName(h)}</span>
        </button>
      ))}
      {rest.length ? (
        <DropMenu
          side="top"
          trigger={
            <button type="button" className="ws-card" aria-label={`${rest.length} more hidden panes`}>
              <span data-num>+{rest.length}</span>
            </button>
          }
          items={rest.map(
            (h): MenuEntry => ({
              label: hiddenName(h),
              icon: iconOf(h.surface),
              onSelect: () => showHidden(h, name(h.surface)),
            }),
          )}
        />
      ) : null}
    </span>
  );
}

/**
 * The tiler's one quiet line ("Stacked Sources as a tab: not enough room"), with Undo when a change of yours
 * caused it. It goes through the arbiter as a badge of class other, which is gathered with the bar, never a bold
 * move; it is drawn only while the arbiter holds it, and lets go after eight seconds.
 */
export function WorkspaceNote({ inside = false }: { inside?: boolean }) {
  const note = useWorkspace((s) => s.note);
  const grant = useClaim(
    note
      ? { id: `workspace.note.${note.id}`, class: 'other', kind: 'badge', text: note.text, ttl: 8000 }
      : null,
  );
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => clearNote(note.id), 8000);
    return () => clearTimeout(t);
  }, [note]);
  if (!note || !grant) return null;
  return (
    <span className="ws-note" data-inside={inside || undefined}>
      <Icon name="layout" size={14} />
      {/* UO1c: the whole note in a title, for a bar too narrow to show it (the truncated rule). */}
      <span className="ws-note__text" title={note.text}>
        {note.text}
      </span>
      {note.undo ? (
        <button type="button" className="ws-note__btn" onClick={() => undo()}>
          Undo
        </button>
      ) : null}
      <IconButton type="button" size="xs" label="Dismiss" onClick={() => clearNote(note.id)}>
        <Icon name="close" size={12} />
      </IconButton>
    </span>
  );
}

/** On a small screen, the panes that are not on screen (other threads, Activity, Usage, a new pane). */
export function sheetSurfaces(all: readonly string[]): string[] {
  return all.filter((s) => ['thread', 'activity', 'usage', 'agents', 'pick'].includes(kindOf(s)));
}

/** Every surface a layout keeps off the screen's own pane: tiled, folded, or in a window (windows show as tabs here). */
export const sheetCandidates = (l: WorkspaceLayout, closed: readonly string[] = []): string[] => [
  ...surfacesOf(l.root),
  ...l.folded.flatMap((f) => f.tabs),
  ...l.windows.map((w) => w.surface),
  ...closed.filter((c) => !surfacesOf(l.root).includes(c)),
];

/**
 * The Panes button. On a small screen it opens the sheet of panes that are not on screen. On any other it is
 * drawn only while something is hidden (folded, minimised, closed) and lists each with Show, so a pane that
 * went away has a way back with the status bar off, which is how it starts (QU1).
 */
export function PanesButton({ sheet = true }: { sheet?: boolean }) {
  return sheet ? <SheetPanesButton /> : <HiddenPanesButton />;
}

function SheetPanesButton() {
  const layout = useWorkspace((s) => s.layout);
  const closed = useWorkspace((s) => s.closed);
  const list = sheetSurfaces(sheetCandidates(layout, closed));
  if (!list.length) return null;
  return (
    <button
      type="button"
      className="ws-panes-btn"
      aria-haspopup="dialog"
      title="Panes not on screen"
      onClick={() => useLayoutDialog.setState({ sheet: true })}
    >
      <Icon name="grid" size={14} />
      <span>
        <span data-num>{list.length}</span> {list.length === 1 ? 'pane' : 'panes'}
      </span>
    </button>
  );
}

function HiddenPanesButton() {
  const hidden = useHidden();
  const { name, hiddenName } = useHiddenName();
  if (!hidden.length) return null;
  return (
    <DropMenu
      side="bottom"
      trigger={
        <button
          type="button"
          className="ws-panes-btn"
          title="Hidden panes. Choose one to show it"
          aria-label={`${hidden.length} hidden ${hidden.length === 1 ? 'pane' : 'panes'}`}
        >
          <Icon name="grid" size={14} />
          <span>
            <span data-num>{hidden.length}</span> hidden
          </span>
        </button>
      }
      items={hidden.map(
        (h): MenuEntry => ({
          label: `Show ${hiddenName(h)}`,
          icon: iconOf(h.surface),
          onSelect: () => showHidden(h, name(h.surface)),
        }),
      )}
    />
  );
}
