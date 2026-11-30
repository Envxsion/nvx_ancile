/**
 * ------------------------------------------------------------------
 *  Title    |  Quick settings
 *  Ref      |  ST1 §5.9 · CX1 §3 · CX1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The few settings you reach for while you work, from
 *           |  the title bar: the world (day or night), effects,
 *           |  focus mode, presentation mode and do not disturb, the
 *           |  Saver and Web search for this thread or notebook
 *           |  (SaverRow TX1b, WebSearchRow NW1), and
 *           |  whether the open notebook is private. It is the home
 *           |  of the theme button that left the title bar.
 *  How      |  Each row is a view of a row of the settings registry
 *           |  (chips.ts QUICK_CONTROLS), drawn with the same control
 *           |  Settings draws and changed through the same binding,
 *           |  so the panel and Settings never disagree. Right-click a
 *           |  row for Why this value, Reset to default, Set for this
 *           |  notebook and Open in Settings. A privacy or safety row
 *           |  (presentation) is read-only without the Ancile
 *           |  window's session, with the reason on hover. The
 *           |  private state of a notebook is shown, not changed:
 *           |  that is the notebook's own menu.
 *  Note     |  Loaded on first open (lazyHost in Titlebar), never in
 *           |  the first download. TODO(phase-5): Edit controls (Free
 *           |  reorders or hides rows; Pro adds any setting or
 *           |  command and keeps more than one panel).
 * ------------------------------------------------------------------
 */

import { buttonClass, Dialog } from '@nvx/aperture';
import { QUICK_CONTROLS, type QuickControlId } from '@nvx/contracts';
import { addressOf } from '@nvx/contracts/settings-registry';
import { Link, useNavigate } from '@tanstack/react-router';
import { type RefObject, useEffect, useState } from 'react';
import { settingsAt } from '../lib/settingsAt';
// PL1: the rows are the Settings controls (`.st-ctl` and friends). Without this the panel opened before Settings
// had ever been visited drew every control inside the browser's own fieldset frame.
import '../styles/settings.css';
import { RowControl } from '../routes/settings/RowControl';
import { usePrivateOpen } from '../settings/privateOpen';
import { useUi } from '../state/ui';
import { ContextMenu } from '../ui/ContextMenu';
import { Icon } from '../ui/Icon';
import { contextItems } from './chipModel';
import { SaverRow } from './SaverRow';
import { useSetting } from './useSetting';
import { WebSearchRow } from './WebSearchRow';

type ControlId = Exclude<QuickControlId, 'privacy.privateNotebook'>;
const CONTROLS = QUICK_CONTROLS.filter((id): id is ControlId => id !== 'privacy.privateNotebook');

/** One setting as a row of the panel: its name, its control, and its right-click menu. */
export function QuickRow({ id }: { id: string }) {
  const s = useSetting(id);
  const { entry } = s;
  const navigate = useNavigate();
  const openSettings = settingsAt(entry.group, addressOf(entry));
  const items = contextItems(
    {
      entry,
      scope: entry.scope,
      valueWords: s.words,
      differs: false,
      rights: { canWrite: s.canWrite, ...(s.reason && { reason: s.reason }) },
      changed: s.changed,
      defaultWords: s.defaultWords,
    },
    {
      reset: () => void s.reset(),
      // The panel's rows have one value for everywhere or this computer; none is kept per notebook.
      openSettings: () => void navigate(openSettings),
    },
  );
  // PX3: pressing the choice that is already on says so, quietly, in the row (a toast would be loud for a no-op).
  const [again, setAgain] = useState(false);
  useEffect(() => {
    if (!again) return;
    const t = setTimeout(() => setAgain(false), 2600);
    return () => clearTimeout(t);
  }, [again]);
  const change = (v: unknown) => {
    if (entry.control.kind === 'choice' && JSON.stringify(v) === JSON.stringify(s.value)) {
      setAgain(true);
      return;
    }
    void s.set(v);
  };
  return (
    <ContextMenu items={items}>
      <div className="qs__row" data-setting={entry.id} data-readonly={s.canWrite ? undefined : ''}>
        <span className="qs__name">{entry.label}</span>
        <fieldset className="st-ctl qs__ctl" disabled={!s.canWrite} title={s.reason}>
          <RowControl entry={entry} value={s.value} onChange={change} />
        </fieldset>
        <span className="qs__again" role="status" data-text="meta">
          {again ? `${s.words} is already on.` : ''}
        </span>
      </div>
    </ContextMenu>
  );
}

/** Whether the notebook that is open is private: said, not changed (the notebook's own menu changes it). */
function PrivateRow() {
  const open = usePrivateOpen((s) => s.open);
  const notebookId = usePrivateOpen((s) => s.notebookId);
  const words = !notebookId
    ? 'Open a notebook to see it.'
    : open
      ? 'This notebook is private. Its data stays on this computer.'
      : 'This notebook is not private.';
  return (
    <div className="qs__row qs__row--note" data-setting="privacy.privateNotebook">
      <span className="qs__name">
        <Icon name={open ? 'lock' : 'shield'} size={13} /> Private notebook
      </span>
      <span className="qs__words" data-text="meta">
        {words}
      </span>
    </div>
  );
}

export function QuickSettings({ anchor }: { anchor: RefObject<HTMLElement | null> }) {
  const setQuick = useUi((s) => s.setQuick);
  // A layer that hangs from the title bar at the right (CSS: .qs), not one placed by the button: the bar is
  // always at the top, so the panel needs no collision logic and cannot end up off screen at any size of text.
  return (
    <Dialog.Root open modal={false} onOpenChange={(o) => !o && setQuick(false)}>
      <Dialog.Portal>
        <Dialog.Content
          bare
          className="qs"
          aria-describedby={undefined}
          // The button that opened it toggles it: a press on the button is not an outside press.
          onInteractOutside={(e) => {
            if (anchor.current?.contains(e.target as Node)) e.preventDefault();
          }}
          // PL1: opened from the title bar's More menu, the menu gives focus back to its own button as it
          // closes. That is focus leaving the panel, and it used to close the panel it had just opened. Focus
          // moving among the title bar's own controls does not dismiss it; a press elsewhere or Esc still does.
          onFocusOutside={(e) => {
            const to = e.target as Element | null;
            if (!to || to === document.body || to.closest?.('.titlebar')) e.preventDefault();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            anchor.current?.focus();
          }}
        >
          <Dialog.Title bare className="qs__title">
            Quick settings
          </Dialog.Title>
          <div className="qs__rows">
            {CONTROLS.map((id) => (
              <QuickRow key={id} id={id} />
            ))}
            <SaverRow />
            <WebSearchRow />
            <PrivateRow />
          </div>
          <footer className="qs__foot">
            <Link
              {...settingsAt('look')}
              className={buttonClass({ variant: 'link' })}
              onClick={() => setQuick(false)}
            >
              All settings
            </Link>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
