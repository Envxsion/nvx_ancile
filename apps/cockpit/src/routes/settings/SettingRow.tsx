/**
 * ------------------------------------------------------------------
 *  Title    |  A setting row
 *  Ref      |  ST1 §4, §5.2, §5.3 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One row of a registry setting: its name, one line, the
 *           |  control, and nothing more until something has changed.
 *           |  Once it has: a "Changed" badge, a "Reset" on hover or
 *           |  focus, the last change in one line on hover, and a
 *           |  chain of why it has this value. An essential row on a
 *           |  group page (`card`) is a section of its own: its name
 *           |  and line are the header, the control sits beside them
 *           |  or under them.
 *  How      |  Everything comes from the registry entry. A "?" shows
 *           |  only on complex rows. While Core is away a row that
 *           |  follows you keeps working: the change is kept and the
 *           |  row says "Applies when Ancile's core is back", then
 *           |  "Applied" once it has (ST1c). A row whose value Core
 *           |  holds, or that affects privacy or safety, shows its
 *           |  saved value and waits. A link or a search that lands on a row pulses
 *           |  it once (nothing moves with Reduced motion).
 *  Note     |  The row id is its address (#effects), so the hash in
 *           |  the address finds it.
 * ------------------------------------------------------------------
 */

import { Button, Popover, Section } from '@nvx/aperture';
import { NEVER_SENT } from '@nvx/contracts/prefs';
import type { ChangesPage } from '@nvx/contracts/settings-changes';
import { addressOf, type SettingEntry } from '@nvx/contracts/settings-registry';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { askWebPermission } from '../../desktop/webNotify';
import { queryClient } from '../../lib/query';
import { gilt, type ProGilt, useProGilt } from '../../pro/gilt';
import { hoverOpens } from '../../runtime/context';
import { type LocalChange, useChangeLog } from '../../settings/changeLog';
import { undoChange } from '../../settings/undo';
import { Icon } from '../../ui/Icon';
import '../../styles/settings.css';
import { resetEntry, useEntryChanged, useEntryValue, writeEntry } from './bind';
import { HelpMark } from './HelpMark';
import { formatValue, isLive } from './model';
import { isWide, RowControl } from './RowControl';
import { ROW_NOTES } from './rowNotes';
import { OVERRIDES } from './rows';
import { ago, authorWords, viaWords } from './words';

export interface RowFlags {
  /** Core is away. */
  away: boolean;
  /** A private notebook was the last one open. */
  privateOpen: boolean;
  /** A link just landed on this row: scroll to it, move focus to it, pulse it once. */
  arrive?: boolean;
  /** A search put this row first: pulse it once, where it is. */
  pulse?: boolean;
  /** Where it sits, said in search results ("Theme details"). */
  crumb?: string;
}

type Latest = Pick<
  LocalChange,
  'id' | 'at' | 'path' | 'from' | 'to' | 'author' | 'via' | 'undoes' | 'temporary'
>;

/** The latest change to a setting: from this window's log, or, for a value Core holds, from Core's list. */
function useLatest(entry: SettingEntry): Latest | undefined {
  const path = entry.pref ?? entry.local;
  const mine = useChangeLog((s) => (path ? s.entries.find((e) => e.path === path) : undefined));
  // Core's list is fetched by the page; a row only reads what is there (the query is off here).
  const held = useQuery(
    {
      queryKey: ['settings', 'changes'],
      queryFn: () => Promise.resolve<ChangesPage>({ changes: [], next: null }),
      enabled: false,
      select: (d: ChangesPage): Latest | undefined => {
        if (!entry.held) return undefined;
        const c = d.changes.find((x) => x.setting === entry.id && !x.undone_by);
        return c
          ? {
              id: c.id,
              at: c.at,
              path: c.path ?? entry.id,
              from: c.from,
              to: c.to,
              author: c.author,
              via: c.via,
              undoes: c.undoes,
              temporary: c.temporary,
            }
          : undefined;
      },
    },
    queryClient,
  );
  return entry.held ? held.data : mine;
}

function WhyChain({
  entry,
  latest,
  value,
  children,
}: {
  entry: SettingEntry;
  latest: Latest | undefined;
  value: unknown;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  // The wrapper is always here, so a control keeps its place in the page when a row first changes
  // (a slider that remounted mid-drag would lose the pointer).
  const shown = latest && !latest.undoes ? latest : undefined;
  const later = (ms: number, to: boolean) => {
    clearTimeout(timer.current);
    if (to && !shown) return;
    timer.current = setTimeout(() => setOpen(to), ms);
  };
  return (
    <Popover.Root open={open && !!shown} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        {/* The chain opens on a rest of the pointer or on keyboard focus, never on a plain pass. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: hover and focus only open a hint; every control inside is a real control */}
        <div
          className="st-row__ctlwrap"
          onPointerEnter={(e) => hoverOpens(e) && later(600, true)}
          onPointerLeave={(e) => hoverOpens(e) && later(200, false)}
          onFocus={(e) => e.target.matches(':focus-visible') && later(150, true)}
          onBlur={() => later(200, false)}
        >
          {children}
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        {shown ? (
          <Popover.Content
            className="hint-pop st-why"
            side="top"
            align="end"
            sideOffset={8}
            collisionPadding={12}
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
            onPointerEnter={() => clearTimeout(timer.current)}
            onPointerLeave={() => later(200, false)}
          >
            <p className="hint-pop__title">Why {formatValue(entry, value)}</p>
            <ul className="st-why__layers">
              <li data-live={shown.temporary || undefined}>
                <b>{shown.temporary ? authorWords(shown.author) : 'You'}</b>
                <span>{formatValue(entry, shown.to)}</span>
                <small>
                  {shown.temporary
                    ? `Now${shown.author.until ? `, ${shown.author.until}` : ''}`
                    : `${ago(shown.at)}, ${viaWords(shown.via)}`}
                </small>
                <Button
                  type="button"
                  variant="link"
                  onClick={() => {
                    setOpen(false);
                    void undoChange({
                      id: shown.id,
                      path: shown.path,
                      from: shown.from,
                      local: (NEVER_SENT as readonly string[]).includes(shown.path),
                    });
                  }}
                >
                  Undo
                </Button>
              </li>
              {entry.pref || entry.held ? (
                <li>
                  <b>Default</b>
                  <span>{formatValue(entry, entry.default)}</span>
                  <Button
                    type="button"
                    variant="link"
                    onClick={() => {
                      setOpen(false);
                      resetEntry(entry);
                    }}
                  >
                    Use the default
                  </Button>
                </li>
              ) : null}
            </ul>
            <Popover.Arrow width={12} height={6} />
          </Popover.Content>
        ) : null}
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * 'waiting' while a change made with Core away has not gone, then 'applied' for a few seconds once it has.
 * A change made with Core there goes within a second and shows nothing.
 */
function useQueued(entry: SettingEntry): 'waiting' | 'applied' | null {
  const path = entry.pref ?? entry.local;
  const waiting = useChangeLog((s) =>
    path ? s.entries.some((e) => e.path === path && e.queued && !e.synced && !e.conflict) : false,
  );
  const [applied, setApplied] = useState(false);
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !waiting) {
      setApplied(true);
      const t = setTimeout(() => setApplied(false), 3000);
      was.current = false;
      return () => clearTimeout(t);
    }
    was.current = waiting;
  }, [waiting]);
  return waiting ? 'waiting' : applied ? 'applied' : null;
}

export function SettingRow({
  entry,
  away,
  privateOpen,
  arrive,
  pulse,
  crumb,
  stack,
  glance,
  result,
  card,
}: RowFlags & {
  entry: SettingEntry;
  /** Drawn as a section of its own (an essential row on a group page): its name and line are the header. */
  card?: boolean;
  stack?: boolean;
  /** An essential panel row: a summary here, and the panel in its section. */
  glance?: boolean;
  /** Drawn as a search result: a panel is not drawn, the row takes you to it. */
  result?: boolean;
}) {
  const value = useEntryValue(entry);
  const changed = useEntryChanged(entry);
  const latest = useLatest(entry);
  const ref = useRef<HTMLDivElement>(null);
  const live = isLive(entry);
  // A preference that follows you is kept and applied when Core is back (ST1 5.8). A value Core holds, and a
  // privacy or safety row, wait: those are changed only with Core there to check them.
  const locked =
    away &&
    entry.scope !== 'device' &&
    live &&
    !!(entry.local || entry.held || (entry.pref && entry.risk !== 'normal'));
  const queued = useQueued(entry);
  const wide = stack ?? isWide(entry, glance, result);
  const Override = entry.pref ? OVERRIDES[entry.pref] : undefined;
  const Note = ROW_NOTES[entry.id];

  useEffect(() => {
    if (!arrive) return;
    const el = ref.current;
    el?.scrollIntoView?.({ block: 'center' });
    el?.focus?.({ preventScroll: true });
  }, [arrive]);

  // SE3, PR2: a Pro row's badge carries the section's mark, and focus inside it a gilt line.
  const pro = useProGilt();

  const onChange = (v: unknown) => {
    writeEntry(entry, v);
    // A browser asks before it will notify; the desktop app does not need to.
    if (entry.id.startsWith('notifications.kind.') && v === 'desktop') void askWebPermission();
  };

  const name = (
    <span className="st-row__name">
      <span>{entry.label}</span>
      {entry.complex ? <HelpMark entry={entry} /> : null}
      {entry.tier === 'pro' ? <ProBadge pro={pro} /> : null}
      {changed ? <ChangedMark /> : null}
    </span>
  );
  const reset = changed && (entry.pref || entry.held) ? <ResetMark entry={entry} /> : null;
  const line =
    entry.control.kind === 'custom' && entry.control.id === 'proLocked' ? null : (
      <span className="st-row__line">{entry.line}</span>
    );
  const control = (
    <div className="st-row__ctl">
      <WhyChain entry={entry} latest={changed ? latest : undefined} value={value}>
        <fieldset
          className="st-ctl"
          disabled={locked}
          title={locked ? 'Can be changed when Ancile’s core is back' : undefined}
        >
          <RowControl entry={entry} value={value} onChange={onChange} glance={!!glance} result={!!result} />
        </fieldset>
      </WhyChain>
    </div>
  );
  const notes = (
    <>
      {Override ? <Override /> : null}
      {Note ? <Note /> : null}
      {queued ? (
        <p className="setting__note st-row__private" data-queued={queued} role="status">
          <Icon name={queued === 'waiting' ? 'clock' : 'check'} size={12} />
          <span>{queued === 'waiting' ? 'Applies when Ancile’s core is back' : 'Applied'}</span>
        </p>
      ) : null}
      {privateOpen && entry.privateNote ? (
        <p className="setting__note st-row__private">
          <Icon name="lock" size={12} />
          <span>{entry.privateNote}</span>
        </p>
      ) : null}
      {changed && latest ? (
        <p className="st-row__meta" aria-hidden="true">
          {entry.label}: {formatValue(entry, latest.from)} to {formatValue(entry, latest.to)},{' '}
          {ago(latest.at)}, {viaWords(latest.via)}
        </p>
      ) : null}
    </>
  );
  const hasNotes = !!(
    Override ||
    Note ||
    queued ||
    (privateOpen && entry.privateNote) ||
    (changed && latest)
  );
  const common = {
    id: addressOf(entry),
    'data-setting': entry.id,
    'data-stack': wide || undefined,
    'data-changed': changed || undefined,
    'data-locked': locked || undefined,
    'data-arrive': arrive || pulse || undefined,
    tabIndex: -1,
  } as const;

  if (card) {
    // A control that fits beside the name sits in the header; one that needs the width goes under it, with the notes.
    const inline = !wide && !glance;
    return (
      <Section
        {...common}
        ref={ref}
        level={3}
        className={`st-row st-card${gilt(pro.full && entry.tier === 'pro', 'pro-gilt-ring')}`}
        title={name}
        caption={line}
        actions={
          <>
            {reset}
            {inline ? control : null}
          </>
        }
        flush
      >
        {!inline || hasNotes ? (
          <div className="st-card__body">
            {inline ? null : control}
            {notes}
          </div>
        ) : undefined}
      </Section>
    );
  }

  return (
    <div {...common} ref={ref} className={`st-row${gilt(pro.full && entry.tier === 'pro', 'pro-gilt-ring')}`}>
      <div className="st-row__words">
        <div className="st-row__name">
          <span>{entry.label}</span>
          {entry.complex ? <HelpMark entry={entry} /> : null}
          {entry.tier === 'pro' ? <ProBadge pro={pro} /> : null}
          {changed ? <ChangedMark /> : null}
          {reset}
        </div>
        {crumb ? (
          <div className="st-row__crumb" data-text="meta">
            {crumb}
          </div>
        ) : null}
        {line ? <p className="st-row__line">{entry.line}</p> : null}
        {notes}
      </div>
      {control}
    </div>
  );
}

/**
 * Changed from the default: a word, not a dot. It is drawn only on a row that has changed, in ink on a hairline
 * pill (never violet, which is for focus and live state), and says the rest to a screen reader.
 */
function ChangedMark() {
  return (
    <span className="st-changed" data-text="badge">
      Changed
      <span className="sr-only"> from the default.</span>
    </span>
  );
}

/** Put this one row back to its default; quiet until the row is hovered or has focus (always drawn on touch). */
function ResetMark({ entry }: { entry: SettingEntry }) {
  return (
    <Button
      type="button"
      variant="link-quiet"
      className="st-reset"
      aria-label={`Put ${entry.label} back to its default`}
      onClick={() => resetEntry(entry)}
    >
      Reset
    </Button>
  );
}

/**
 * The "Pro" badge on a Pro row (SE3). A Free build keeps the gilt pill it always had. In a Pro build it carries
 * the seal beside the word, so colour is never the only signal: filled gold with Pro on, a thin gilt outline
 * where Pro is not on here (no licence, lapsed, no seat), the seal only with Subtle, and no gold with Off.
 */
function ProBadge({ pro }: { pro: ProGilt }) {
  if (!pro.build)
    return (
      <span className="gilt-pill" data-text="badge">
        Pro
      </span>
    );
  const seal = pro.marks || pro.teaser;
  const cls = pro.full
    ? 'gilt-pill'
    : pro.teaser && pro.style === 'on'
      ? 'pro-pill pro-gilt-outline'
      : 'pro-pill';
  return (
    <span className={cls} data-text="badge" data-pro-badge>
      {seal ? <Icon name="seal" size={10} className={pro.full ? undefined : 'pro-gilt-mark'} /> : null}
      Pro
    </span>
  );
}
