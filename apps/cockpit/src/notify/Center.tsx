/**
 * ------------------------------------------------------------------
 *  Title    |  Notification centre
 *  Ref      |  DESIGN.md §13.3 · UX2 · NT2 (the Free part)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every notice from the last 90 days, newest first, kept
 *           |  by Core so it survives a reload. `g i` opens it. Chips
 *           |  narrow it to one kind of notice and count each; "Mark
 *           |  these read" acts on what the chips show; j and k move
 *           |  and Enter opens; Do not disturb sits one tap away.
 *  How      |  Reading is something you do, not something opening the
 *           |  centre does: a notice is read when you open it, mark it
 *           |  or mark the ones shown. The chips filter this list on
 *           |  screen only. Core's history is merged in by id.
 *  Note     |  j, k and Enter work only while the centre is open
 *           |  (keys/registry.ts, inLayers) and never while typing.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Dialog, IconButton } from '@nvx/aperture';
import { dndState } from '@nvx/contracts/dnd';
import { useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { useBinding, useLayer } from '../keys/dispatch';
import { useNotificationHistory } from '../lib/notifications';
import { settingsAt } from '../lib/settingsAt';
import { notificationTarget } from '../menus/bindings/notification';
import { useObjectMenu } from '../menus/useObjectMenu';
import { NOTICE_CATEGORIES, type Notice, type NoticeCategory, useNotify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import { Icon } from '../ui/Icon';
import { EmptyState, Skeleton } from '../ui/primitives';
import { DndControl, dndWords } from './DndControl';

const CATEGORY_LABEL: Record<NoticeCategory, string> = {
  approvals: 'Approvals',
  runs: 'Runs',
  sources: 'Sources',
  health: 'Health',
  memory: 'Memory',
};

/** 14:02 today; 3 Oct, 14:02 before that. */
function when(ms: number): string {
  const d = new Date(ms);
  const t = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString()
    ? t
    : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${t}`;
}

interface Row {
  n: Notice;
  times: number;
}

/** Back-to-back notices that say the same thing read as one, with a count. */
export function groupRepeats(list: Notice[]): Row[] {
  const out: Row[] = [];
  for (const n of list) {
    const last = out.at(-1);
    if (last && last.n.title === n.title && (last.n.body ?? '') === (n.body ?? '')) last.times += 1;
    else out.push({ n, times: 1 });
  }
  return out;
}

/** How many notices each chip holds (all of them, read or not). */
export function countsOf(list: readonly Pick<Notice, 'category'>[]): Record<NoticeCategory, number> {
  const out: Record<NoticeCategory, number> = { approvals: 0, runs: 0, sources: 0, health: 0, memory: 0 };
  for (const n of list) if (n.category) out[n.category] += 1;
  return out;
}

export function Center() {
  const open = useUi((s) => s.centerOpen);
  const setOpen = useUi((s) => s.setCenter);
  const history = useNotify((s) => s.history);
  const markRead = useNotify((s) => s.markRead);
  const { more, loadMore, loading } = useNotificationHistory();
  const dnd = usePrefs((s) => s.prefs.notifications.dnd);
  const setPrefs = usePrefs((s) => s.set);
  const [filter, setFilter] = useState<NoticeCategory | null>(null);
  const [dndOpen, setDndOpen] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  useLayer(open);

  const shown = filter ? history.filter((h) => h.category === filter) : history;
  const rows = groupRepeats(shown);
  const counts = countsOf(history);
  const unreadShown = shown.filter((h) => !h.read).map((h) => h.id);
  const state = dndState(dnd);

  const move = (dir: 1 | -1) => {
    if (!rows.length) return;
    const at = rows.findIndex((r) => r.n.id === cursor);
    const next =
      rows[Math.min(rows.length - 1, Math.max(0, at < 0 ? (dir > 0 ? 0 : rows.length - 1) : at + dir))];
    if (!next) return;
    setCursor(next.n.id);
    list.current?.querySelector<HTMLElement>(`[data-nid="${CSS.escape(next.n.id)}"]`)?.focus();
  };
  const activate = (n: Notice) => {
    markRead([n.id]);
    if (n.action) {
      n.action.run();
      setOpen(false);
    }
  };
  useBinding('center.next', () => move(1), open);
  useBinding('center.prev', () => move(-1), open);
  useBinding(
    'center.activate',
    () => {
      const row = rows.find((r) => r.n.id === cursor);
      if (row) activate(row.n);
    },
    open && cursor !== null,
  );

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="ap-scrim--light" />
        <Dialog.Content bare className="center" aria-describedby={undefined}>
          <header className="center__head">
            <Dialog.Title bare className="center__title">
              Notifications
            </Dialog.Title>
            {state.active ? (
              <span className="center__dnd-note mute" data-text="meta">
                {dndWords(state)}
              </span>
            ) : null}
            <IconButton
              type="button"
              size="sm"
              label="Do not disturb"
              tip={false}
              aria-expanded={dndOpen}
              data-active={state.active || undefined}
              onClick={() => setDndOpen((o) => !o)}
            >
              <Icon name="moon" size={14} />
            </IconButton>
            <Dialog.Close
              className={buttonClass({ variant: 'bar', size: 'sm', icon: true })}
              aria-label="Close"
            >
              <Icon name="close" size={14} />
            </Dialog.Close>
          </header>
          {dndOpen ? (
            <div className="center__dnd">
              <DndControl value={dnd} onChange={(next) => setPrefs('notifications', { dnd: next })} />
            </div>
          ) : null}
          {history.length > 0 ? (
            <div className="center__bar">
              <div className="center__chips" role="group" aria-label="Show">
                {NOTICE_CATEGORIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="chip"
                    aria-pressed={filter === c}
                    onClick={() => setFilter(filter === c ? null : c)}
                  >
                    {CATEGORY_LABEL[c]}
                    <span className="center__count mute" data-num>
                      {counts[c]}
                    </span>
                  </button>
                ))}
              </div>
              {unreadShown.length ? (
                <Button type="button" variant="link" onClick={() => markRead(unreadShown)}>
                  Mark these read
                </Button>
              ) : null}
            </div>
          ) : null}
          {history.length === 0 && loading ? (
            // Core's history is on its way: not "You're up to date" yet.
            <div className="center__list">
              <Skeleton lines={4} label="Loading notifications" />
            </div>
          ) : history.length === 0 ? (
            <EmptyState
              icon="bell"
              title="You're up to date"
              body="Background work, fallbacks and finished jobs are listed here as they happen."
            />
          ) : rows.length === 0 ? (
            <p className="center__none mute">
              Nothing under {filter ? CATEGORY_LABEL[filter] : 'this'} yet.{' '}
              <Button type="button" variant="link" onClick={() => setFilter(null)}>
                Show everything
              </Button>
            </p>
          ) : (
            <ol className="center__list" data-scrollable ref={list}>
              {rows.map(({ n, times }) => (
                <NoticeRow
                  key={n.id}
                  n={n}
                  times={times}
                  current={cursor === n.id}
                  onFocus={() => setCursor(n.id)}
                  onActivate={() => activate(n)}
                  onClose={() => setOpen(false)}
                />
              ))}
              {more ? (
                <li className="center__more">
                  <Button type="button" size="sm" disabled={loading} onClick={() => void loadMore()}>
                    {loading ? 'Loading' : 'Show older'}
                  </Button>
                </li>
              ) : null}
            </ol>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function NoticeRow({
  n,
  times,
  current,
  onFocus,
  onActivate,
  onClose,
}: {
  n: Notice;
  times: number;
  current: boolean;
  onFocus: () => void;
  onActivate: () => void;
  onClose: () => void;
}) {
  const markRead = useNotify((s) => s.markRead);
  const navigate = useNavigate();
  const menu = useObjectMenu(() =>
    notificationTarget({
      id: n.id,
      read: n.read,
      ...(n.action ? { open: onActivate } : {}),
      markRead: () => markRead([n.id]),
      settings: () => {
        onClose();
        void navigate(settingsAt('notifications'));
      },
    }),
  );
  return (
    <li
      className="center__item"
      data-nid={n.id}
      data-level={n.level}
      data-unread={!n.read || undefined}
      data-current={current || undefined}
      aria-current={current || undefined}
      tabIndex={-1}
      onFocus={onFocus}
      {...menu.bind}
    >
      <span className="center__dot" aria-hidden="true" />
      <div className="center__item-body">
        <p className="center__item-title">
          {n.title}
          {times > 1 ? (
            <span className="center__times mute" data-num>
              {' '}
              {times} times
            </span>
          ) : null}
        </p>
        {n.body ? <p className="mute">{n.body}</p> : null}
        {n.action ? (
          <Button type="button" variant="link" className="center__action" onClick={onActivate}>
            {n.action.label}
          </Button>
        ) : null}
      </div>
      <time className="mute" dateTime={new Date(n.at).toISOString()}>
        {when(n.at)}
      </time>
    </li>
  );
}
