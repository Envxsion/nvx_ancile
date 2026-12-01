/**
 * ------------------------------------------------------------------
 *  Title    |  Titlebar
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  44 px of chrome: the mark as a status light, where you
 *           |  are, and what you reach for most (search, the guide,
 *           |  quick settings, notifications). Settings has its home at
 *           |  the foot of the sidebar and in Ctrl+K; while the sidebar
 *           |  is away a Settings button comes up here, so it is never
 *           |  out of reach. The sidebar toggle lives here too, and the
 *           |  More menu always holds the way back (Show sidebar, Show
 *           |  status bar, Reset layout), on any screen, by touch too.
 *           |  Search and the bell sit outside the More menu and never
 *           |  fold: the name of where you are gives way first (an
 *           |  ellipsis), then the other buttons. On a phone the name
 *           |  stands where the wordmark was (TB2).
 *  Note     |  The mark's state is the AI's state: thinking, streaming,
 *           |  or the shield closed because a decision waits on you.
 *           |  Its label says so for screen readers. Health shows here
 *           |  only when it is not fine; key hints live in tooltips.
 *           |  Every icon here says what it does in its tooltip (with its
 *           |  key where it has one) and its aria-label, and is a 32 px
 *           |  target (44 on touch; calm.css). Quick settings wears the
 *           |  two switches, never the sliders that Settings wears.
 * ------------------------------------------------------------------
 */

import {
  AncileMark,
  Bar,
  BarOverflow,
  type BarOverflowItem,
  type BarPinnedEntry,
  IconButton,
  type MarkState,
} from '@nvx/aperture';
import { Link, useRouter } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { ActivitySegment, ImportSegment } from '../activity/ActivityPanel';
import { UpdatePill, WarmingSegment } from '../desktop/Pills';
import { useBinding } from '../keys/dispatch';
import { keyText } from '../keys/registry';
import { useConnection } from '../lib/connection';
import { useSystemHealth } from '../lib/data';
import { settingsAt } from '../lib/settingsAt';
import { SkyDial } from '../light/Dial';
import { useLightTarget } from '../light/targets';
import { barTarget } from '../menus/bindings/more';
import { useObjectMenu } from '../menus/useObjectMenu';
import { useDeviceClass } from '../runtime/context';
import { SHELL_BREAKS, useWindowBelow } from '../runtime/sizeClass';
import { resetLayout, toggleStatusBar } from '../state/layoutActions';
import { notify, useNotify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import { Icon } from '../ui/Icon';
import { TITLEBAR_ICONS } from '../ui/icons/surfaces';
import { lazyHost, preloadOnIdle } from '../ui/lazyHost';
import { StatusDot, Tip } from '../ui/primitives';
import { PanesButton } from '../workspace/BarCards';
import { useLayoutDialog } from '../workspace/dialogs';
import { CustomCssChip } from './StatusBar';

const MARK_LABEL: Record<MarkState, string> = {
  idle: 'Ready',
  thinking: 'Thinking',
  streaming: 'Writing an answer',
  ask: 'Waiting for your decision',
  offline: 'Core is not answering',
  alarm: 'Something needs attention',
};

/** Remembers that the one-time note about Settings has been shown. */
const SETTINGS_TIP = 'nvx.ancile.tip.settings-moved';
const USED_PALETTE = 'nvx.ancile.palette.frecency';

/** The quick settings panel (the theme button's new home) loads the first time it opens, never with the shell. */
// PL1: it is fetched once the shell is idle, so the first press finds it here; and a press on a slow machine (the
// dev server transforms a chunk on first use) answers at once with the panel's frame instead of nothing.
const loadQuick = () => import('../chips/QuickSettings');
const QuickSettings = lazyHost(
  loadQuick,
  'QuickSettings',
  <div className="qs" role="status" aria-label="Quick settings">
    <p className="qs__title">Opening quick settings</p>
  </div>,
);
preloadOnIdle(loadQuick);

/** Health shows only when it is not fine: a small chip that opens where it is fixed. */
function HealthChip() {
  const offline = useConnection((s) => s.status === 'offline');
  const demo = useUi((s) => s.demo);
  const health = useSystemHealth().data;
  const bad = offline
    ? { status: 'down' as const, summary: 'Core is not answering' }
    : health && health.status !== 'ok'
      ? health
      : null;
  if (!bad || demo) return null;
  return (
    <Link
      {...settingsAt('health')}
      className="titlebar__health"
      aria-label={`System health: ${bad.summary}`}
      data-health={bad.status}
    >
      <StatusDot status={bad.status} />
      <span>{bad.summary}</span>
    </Link>
  );
}

/** What the status bar would have said that must not go unsaid with it off: sample data, your own CSS, an update. */
function QuietChips() {
  const demo = useUi((s) => s.demo);
  return (
    <>
      {demo ? (
        <span
          className="titlebar__health"
          title="Sample data: NVX Ancile has not reached Core from this browser yet."
        >
          Demo data
        </span>
      ) : null}
      {/* Live work shows only while it happens; each hides itself when idle. */}
      {demo ? null : <ImportSegment />}
      <WarmingSegment />
      <ActivitySegment />
      <CustomCssChip />
      <UpdatePill />
    </>
  );
}

export function Titlebar({ crumbs }: { crumbs: { label: string; to?: string }[] }) {
  const barRef = useLightTarget('bar');
  const mark = useUi((s) => s.mark);
  const statusBar = usePrefs((s) => s.prefs.appearance.statusBar);
  const clock = usePrefs((s) => s.prefs.layout.status.clock);
  const markAnim = usePrefs((s) => s.prefs.appearance.mark);
  const openPalette = useUi((s) => s.openPalette);
  const setCenter = useUi((s) => s.setCenter);
  // Focus mode hides the sidebar whatever its own state says: the button must say what is on screen.
  const railOpen = useUi((s) => s.railOpen && !s.focusMode);
  const toggleRail = useUi((s) => s.toggleRail);
  const unread = useNotify((s) => s.history.filter((h) => !h.read).length);
  const quickOpen = useUi((s) => s.quickOpen);
  const setQuick = useUi((s) => s.setQuick);
  const quickRef = useRef<HTMLButtonElement>(null);
  const tablet = useDeviceClass() === 'tablet';
  const sheetPanes = useWindowBelow(SHELL_BREAKS.drawerSheet) || tablet;
  const cycleTheme = useUi((s) => s.cycleTheme);
  const router = useRouter();
  useBinding('theme.toggle', cycleTheme);
  // The bar's one menu (menus/).
  const menu = useObjectMenu(() =>
    barTarget({
      openSettings: () => void router.navigate({ to: '/settings/$group', params: { group: 'look' } }),
    }),
  );

  // The top-right Settings button went (ROADMAP NV2): say so once to someone who had it.
  // Returning means they used the palette before; any stored key is not enough, because a
  // fresh install writes several on first load. Never during setup, where it covered the
  // primary button.
  useEffect(() => {
    try {
      if (localStorage.getItem(SETTINGS_TIP)) return;
      const onSetup = window.location.pathname.startsWith('/setup');
      const returning = !onSetup && localStorage.getItem(USED_PALETTE) !== null;
      localStorage.setItem(SETTINGS_TIP, '1');
      if (returning)
        notify({
          level: 'info',
          title: 'Settings moved to the sidebar',
          body: `Open it at the bottom of the sidebar, or press ${keyText('settings.open')}.`,
        });
    } catch {
      /* storage blocked: no tip */
    }
  }, []);

  // Search and the bell never fold: they are the overflow's lead, a group that holds its room however long the
  // thread's name is. Everything else gives way into the More menu, last first.
  const pinGroup = (
    <div className="titlebar__pin">
      <Tip label="Search or run a command" binding="palette.open" side="bottom">
        <button
          type="button"
          className="palette-hint"
          onClick={() => openPalette()}
          aria-label="Search or run a command"
          data-tour="palette"
        >
          <Icon name={TITLEBAR_ICONS.search} size={14} />
          <span>Search or run a command</span>
        </button>
      </Tip>
      <Tip label="Notifications" binding="center.open" side="bottom">
        <IconButton
          type="button"
          onClick={() => setCenter(true)}
          label={`Notifications, ${unread} unread`}
          tip={false}
          data-unread={unread > 0 || undefined}
        >
          <Icon name={TITLEBAR_ICONS.notices} />
          {unread > 0 ? (
            <span className="ap-btn__badge" data-num key={unread}>
              {unread > 9 ? '9+' : unread}
            </span>
          ) : null}
        </IconButton>
      </Tip>
    </div>
  );

  const items: BarOverflowItem[] = [
    {
      // WS1: on a small screen the panes that are not on screen open from here. Drawn only while there are any.
      id: 'panes',
      label: 'Panes not on screen',
      onSelect: () => useLayoutDialog.setState({ sheet: true }),
      node: <PanesButton sheet={sheetPanes} />,
    },
    {
      // Settings has its home at the foot of the sidebar. While the sidebar is away that foot is too, so Settings
      // comes up here (and only then: QU1), and is always one press from any window size.
      id: 'settings',
      label: 'Settings',
      onSelect: () => void router.navigate(settingsAt('look')),
      node: railOpen ? null : (
        <Tip label="Settings" binding="settings.open" side="bottom">
          <IconButton
            type="button"
            onClick={() => void router.navigate(settingsAt('look'))}
            label="Settings"
            tip={false}
          >
            <Icon name="cog" />
          </IconButton>
        </Tip>
      ),
    },
    {
      id: 'quick',
      label: 'Quick settings',
      onSelect: () => setQuick(true),
      node: (
        <>
          <Tip label="Quick settings: day or night, effects, focus mode" side="bottom">
            <IconButton
              ref={quickRef}
              type="button"
              onClick={() => setQuick(!quickOpen)}
              label="Quick settings"
              tip={false}
              aria-haspopup="dialog"
              aria-expanded={quickOpen}
            >
              <Icon name={TITLEBAR_ICONS.settings} />
            </IconButton>
          </Tip>
          {quickOpen ? <QuickSettings anchor={quickRef} /> : null}
        </>
      ),
    },
    {
      id: 'guide',
      label: 'Open the guide',
      onSelect: () => useUi.getState().setHelp(true),
      node: (
        <Tip label="Guide" binding="help.open" side="bottom">
          <IconButton
            type="button"
            onClick={() => useUi.getState().setHelp(true)}
            label="Open the guide"
            tip={false}
          >
            <Icon name={TITLEBAR_ICONS.guide} />
          </IconButton>
        </Tip>
      ),
    },
    {
      id: 'health',
      label: 'System health',
      onSelect: () => void router.navigate(settingsAt('health')),
      node: <HealthChip />,
    },
    {
      id: 'sky',
      label: 'Sky dial',
      onSelect: () => void router.navigate(settingsAt('look')),
      node: statusBar && clock ? null : <SkyDial />,
    },
    {
      id: 'quiet',
      label: 'Status',
      onSelect: () => void router.navigate(settingsAt('health')),
      node: statusBar ? null : <QuietChips />,
    },
  ];

  // The rows the More menu always has: each says which way it goes now, and Reset layout puts everything back.
  const layoutRows: BarPinnedEntry[] = [
    { id: 'rail', label: railOpen ? 'Hide sidebar' : 'Show sidebar', onSelect: toggleRail },
    {
      id: 'status',
      label: statusBar ? 'Hide status bar' : 'Show status bar',
      onSelect: toggleStatusBar,
    },
    { id: 'reset-layout', label: 'Reset layout', onSelect: resetLayout },
  ];

  // "Still" keeps the mark as a logo; "status only" keeps its colour states without motion.
  const shown: MarkState = markAnim === 'still' ? 'idle' : mark;

  return (
    <Bar as="header" form="title" label="Window" ref={barRef} className="titlebar" {...menu.bind}>
      <Tip label={railOpen ? 'Hide sidebar' : 'Show sidebar'} binding="rail.toggle" side="bottom">
        <IconButton
          type="button"
          size="md"
          className="titlebar__rail"
          onClick={toggleRail}
          label={railOpen ? 'Hide sidebar' : 'Show sidebar'}
          tip={false}
          aria-pressed={railOpen}
        >
          <Icon name={TITLEBAR_ICONS.sidebar} size={15} />
        </IconButton>
      </Tip>

      <Link
        to="/"
        className="titlebar__brand"
        aria-label={`NVX Ancile. ${MARK_LABEL[mark]}`}
        data-mark-anim={markAnim}
      >
        <AncileMark size={22} state={shown} />
        <span className="wordmark" aria-hidden="true">
          NVX <span>Ancile</span>
        </span>
      </Link>

      {crumbs.length > 0 ? (
        <nav className="crumbs" aria-label="Location">
          {crumbs.map((c, i) => (
            <span key={`${i === crumbs.length - 1 ? 'here' : (c.to ?? c.label)}`} className="crumbs__item">
              <span className="crumbs__sep" aria-hidden="true">
                /
              </span>
              {c.to ? (
                <a
                  href={c.to}
                  className="crumbs__link"
                  onClick={(e) => {
                    e.preventDefault();
                    if (c.to) router.history.push(c.to);
                  }}
                >
                  {c.label}
                </a>
              ) : (
                <span aria-current="page" dir="auto" title={c.label}>
                  {c.label}
                </span>
              )}
            </span>
          ))}
        </nav>
      ) : null}

      <div className="titlebar__actions">
        {/* UO1g: search and the bell stay; the rest fold into a More menu, last first, when the bar is narrow. */}
        {/* Nothing can be lost: the More menu is always here, with the way back for the sidebar, the status bar and all. */}
        <BarOverflow items={items} pinned={layoutRows} moreLabel="More" lead={pinGroup} />
      </div>
    </Bar>
  );
}
