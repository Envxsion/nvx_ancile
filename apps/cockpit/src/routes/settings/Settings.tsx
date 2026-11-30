/**
 * ------------------------------------------------------------------
 *  Title    |  Settings
 *  Ref      |  ST1 · DESIGN.md §13.7
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Make NVX Ancile yours: one place, nine groups, every
 *           |  setting with one home, searchable in plain words,
 *           |  each change live and undoable, the lot portable as
 *           |  one file.
 *  How      |  /settings/$group#row. The groups and their rows come
 *           |  from the registry in contracts; ST1a builds Look,
 *           |  Reading and writing, Accessibility and keyboard and
 *           |  Notifications, and the other groups list their rows
 *           |  where they live today until ST1b moves them in. The
 *           |  address names the row (#effects): arriving scrolls to
 *           |  it and pulses it once. The search words are in the
 *           |  address too (?q=), so a reload or a link keeps them.
 *           |  Old addresses (/settings/appearance, /composer, ...)
 *           |  go to the group that took them.
 *  Note     |  The section list and the panel scroll on their own
 *           |  (SE2); the page does not. The panel is one centred
 *           |  column (about 920 px, two columns of sections when the
 *           |  window is wide) that the notices share with the page;
 *           |  the list of groups stays in view beside it.
 * ------------------------------------------------------------------
 */

import type { Preferences } from '@nvx/contracts/prefs';
import {
  LEGACY_GROUPS,
  resolveAddress,
  SETTING_GROUP_IDS,
  SETTING_GROUPS,
  type SettingGroup,
} from '@nvx/contracts/settings-registry';
import { Link, useNavigate, useParams, useRouterState } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { helpDone } from '../../help/store';
import { useConnection } from '../../lib/connection';
import { useTextFilter } from '../../lib/useFilters';
import { useChangeLog } from '../../settings/changeLog';
import { usePrivateOpen } from '../../settings/privateOpen';
import { usePrefs } from '../../state/prefs';
import { useUi } from '../../state/ui';
import { Icon } from '../../ui/Icon';
import { lazyHost } from '../../ui/lazyHost';
import '../../styles/settings.css';
import { ChangesPanel } from './ChangesSheet';
import { GroupPage, type Target } from './GroupPage';
import { GROUP_ICON } from './model';
import { SearchResults } from './SearchResults';
import { exportSettings, ImportPreview, readSettingsFile } from './Transfer';
import { useBannerRoom } from './useBannerRoom';
import { todays, useChanges } from './useChanges';

// Two quiet cards that show only when they have something to say (ST1c); their code loads on its own.
const Conflicts = lazyHost(() => import('../../safe/SettingsCards'), 'Conflicts');
const Suggestion = lazyHost(() => import('../../safe/SettingsCards'), 'Suggestion');

export function SettingsScreen() {
  const { group = 'look' } = useParams({ strict: false }) as { group?: string };
  const hash = useRouterState({ select: (s) => s.location.hash });
  const navigate = useNavigate();
  const [q, setQ] = useTextFilter('q');
  const [incoming, setIncoming] = useState<Preferences | null>(null);
  const [changesOpen, setChangesOpen] = useState(false);
  const changedAt = usePrefs((s) => s.changedAt);
  const away = useConnection((s) => s.status === 'offline');
  const privateOpen = usePrivateOpen((s) => s.open);
  const { items } = useChanges();
  const hasConflict = useChangeLog((s) => s.entries.some((e) => e.conflict));
  const fileRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const reviewRef = useRef<HTMLButtonElement>(null);
  const opened = useRef(changedAt);
  const searching = q.trim().length > 0;

  const isGroup = (SETTING_GROUP_IDS as readonly string[]).includes(group);
  const legacyGroup = LEGACY_GROUPS[group];
  const current: SettingGroup | undefined = isGroup ? SETTING_GROUPS.find((g) => g.id === group) : undefined;

  // Changing anything here ticks "Make it yours" on the checklist.
  useEffect(() => {
    if (changedAt !== opened.current) helpDone('settings');
  }, [changedAt]);

  // An old address goes to the group that took it, keeping a row named in it.
  useEffect(() => {
    if (isGroup) return;
    if (legacyGroup)
      void navigate({
        to: '/settings/$group',
        params: { group: legacyGroup.group },
        hash: hash.replace(/^#/, '') || legacyGroup.hash || '',
        replace: true,
      });
    else void navigate({ to: '/settings/$group', params: { group: 'look' }, replace: true });
  }, [isGroup, legacyGroup, hash, navigate]);

  // A link or a search that names a row: find it, open its section, pulse it once.
  const arrival = useMemo<Target | null>(() => {
    if (!isGroup || !hash) return null;
    const found = resolveAddress(group, hash);
    if (!found) return null;
    return { token: Date.now(), ...(found.entry ? { rowId: found.entry.id } : { section: found.section }) };
  }, [group, hash, isGroup]);

  // SE2: the open group is in view in the list when Settings opens (a short window, a deep link),
  // and each group starts at the top of the panel unless an address names a row.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the open group changes
  useEffect(() => {
    navRef.current?.querySelector('[data-active]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [current?.id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll to the top when the group or the search changes
  useEffect(() => {
    if (!hash) mainRef.current?.scrollTo?.({ top: 0 });
  }, [group, q]);

  // "/" searches, from anywhere on the page that is not already a text box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useBannerRoom(rootRef, away);
  // Closing the list puts the reader back on the button that opened it.
  const closeChanges = useCallback(() => {
    setChangesOpen(false);
    requestAnimationFrame(() => reviewRef.current?.focus());
  }, []);
  const today = todays(items);
  const flags = { away, privateOpen };

  return (
    <div ref={rootRef} className="st-root">
      <div className="st-shell" data-sheet={changesOpen || undefined}>
        <aside ref={navRef} className="st-nav" aria-label="Settings groups" data-scrollable>
          <h1 className="st-nav__title" data-display>
            Settings
          </h1>
          <div className="st-search" role="search">
            <Icon name="search" size={16} />
            <input
              ref={searchRef}
              className="st-search__input"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search, or say what you want"
              aria-label="Search settings"
              title="Press / to search"
              onKeyDown={(e) => {
                if (e.key === 'Escape' && q) {
                  e.stopPropagation();
                  setQ('');
                }
              }}
            />
            {q ? (
              <button
                type="button"
                className="st-search__clear"
                aria-label="Clear the search"
                onClick={() => setQ('')}
              >
                <Icon name="close" size={14} />
              </button>
            ) : (
              <span className="st-search__key" aria-hidden="true">
                <kbd>/</kbd>
              </span>
            )}
          </div>
          {/* Tab brings a link into view with its ring (the strip scrolls on a narrow screen). */}
          <nav onFocus={(e) => e.target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })}>
            <ul>
              {SETTING_GROUPS.filter((g) => g.id !== 'health').map((g) => (
                <li key={g.id}>
                  <Link
                    to="/settings/$group"
                    params={{ group: g.id }}
                    className="st-nav__link"
                    data-active={(!searching && g.id === current?.id) || undefined}
                    aria-current={!searching && g.id === current?.id ? 'page' : undefined}
                    onClick={() => setQ('')}
                  >
                    <Icon name={GROUP_ICON[g.id]} size={15} />
                    <span>{g.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <hr className="st-nav__rule" />
            <ul>
              <li>
                <Link
                  to="/settings/$group"
                  params={{ group: 'health' }}
                  className="st-nav__link"
                  data-active={(!searching && current?.id === 'health') || undefined}
                  aria-current={!searching && current?.id === 'health' ? 'page' : undefined}
                  onClick={() => setQ('')}
                >
                  <Icon name={GROUP_ICON.health} size={15} />
                  <span>Health</span>
                </Link>
              </li>
            </ul>
          </nav>
          <div className="st-nav__more">
            {/* Your preferences as a file, for another computer: they belong to Settings as a whole, not to one group. */}
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => void readSettingsFile(e, setIncoming)}
            />
            <button type="button" className="st-nav__small" onClick={() => fileRef.current?.click()}>
              Import settings
            </button>
            <button type="button" className="st-nav__small" onClick={exportSettings}>
              Export settings
            </button>
            <button
              type="button"
              className="st-nav__small"
              onClick={() => useUi.getState().setHelp(true, 'settings')}
            >
              About settings
            </button>
          </div>
        </aside>

        {/* A section, not a second main landmark: the shell already has one. */}
        <section
          ref={mainRef}
          className="st-main"
          aria-label="Settings"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling panel must take focus so the keyboard can scroll it (WCAG 2.1.1)
          tabIndex={0}
          data-scrollable
          // A control that takes focus is brought fully into view with room for its ring (scroll-padding).
          onFocusCapture={(e) => {
            if (e.target !== e.currentTarget)
              e.target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
          }}
        >
          <div className="st-body">
            {/* One centred column: the notices and the page share its width, so nothing floats off to the side. */}
            <div className="st-column">
              {today.length > 0 ? (
                <div className="st-slim">
                  <Icon name="clock" size={14} />
                  <span>
                    {today.length} {today.length === 1 ? 'change' : 'changes'} today
                  </span>
                  <button
                    ref={reviewRef}
                    type="button"
                    className="st-tb"
                    onClick={() => setChangesOpen(true)}
                  >
                    Review
                  </button>
                </div>
              ) : null}
              {away ? (
                <p className="st-info" role="status" id="st-away">
                  <Icon name="info" size={15} />
                  <span>
                    Ancile’s core is away. Saved values are shown. A change to a setting that follows you is
                    kept and applies when it is back. This computer’s settings still work.
                  </span>
                </p>
              ) : null}
              {hasConflict ? <Conflicts /> : null}
              {!hasConflict && !searching ? <Suggestion /> : null}
              {incoming ? <ImportPreview next={incoming} onDone={() => setIncoming(null)} /> : null}
              {searching ? (
                <SearchResults q={q} flags={flags} onLeave={() => setQ('')} />
              ) : isGroup && current ? (
                <GroupPage key={current.id} group={current} flags={flags} target={arrival} />
              ) : null}
            </div>
          </div>
          <footer className="st-foot mute">
            Changes save as you make them and follow you to other devices, except zoom, widths, Effects, the
            copy format and custom CSS.
          </footer>
        </section>
        {changesOpen ? <ChangesPanel onClose={closeChanges} /> : null}
      </div>
    </div>
  );
}
