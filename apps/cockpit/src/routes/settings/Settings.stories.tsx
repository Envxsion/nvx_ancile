/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Settings
 *  Ref      |  LI1 · docs/testing.md (States gallery) · ST1 §7
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The whole Settings screen, in every state ST1 §7 lists
 *           |  that the groups reach: first run (the essentials
 *           |  only), power (sections open, changed dots, the
 *           |  changes count), search, no results, a private notebook
 *           |  open, Core away, a change by an agent or an extension
 *           |  in the changes sheet, loading, a Pro row locked, and a
 *           |  service dark on Health. Each of the nine groups and
 *           |  Health.
 *  How      |  A stage: the screen fills the window, as it does in
 *           |  the app, so four widths show how the list gives way.
 *           |  The stores are set before it draws; the sheet and the
 *           |  open sections are set the way a person would.
 * ------------------------------------------------------------------
 */

import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';
import type { SettingChange } from '@nvx/contracts/settings-changes';
import { quietCore } from '../../../testbed/gallery/core';
import { defineStories, na, never } from '../../../testbed/gallery/define';
import type { StoryCtx } from '../../../testbed/gallery/types';
import { models as demoModels } from '../../fixtures/demo';
import { useHelp } from '../../help/store';
import { useConnection } from '../../lib/connection';
import { keys } from '../../lib/data';
import { type LocalChange, useChangeLog } from '../../settings/changeLog';
import { noteSlowFrame } from '../../settings/measure';
import { usePrivateOpen } from '../../settings/privateOpen';
import { usePrefs } from '../../state/prefs';
import { useUi } from '../../state/ui';
import { SettingsScreen } from './Settings';
import { declareCore, type JobsCase } from './Settings.fixtures';

const UI_KEY = 'nvx.ancile.settings-ui';

interface Opts {
  prefs?: Preferences;
  changes?: SettingChange[];
  offline?: boolean;
  privateOpen?: boolean;
  /** Sections to start open, by group. */
  open?: Record<string, string[]>;
  advanced?: Record<string, boolean>;
  /** The changes list never answers. */
  loading?: boolean;
  /** Health shows a service that is down. */
  dark?: boolean;
  /** The sample workspace: the panels that have sample data show it. */
  demo?: boolean;
  /** This window's own log (ST1c: a change waiting for Core, or one that met a newer value). */
  log?: LocalChange[];
  /** Core used its last good copy (ST1c). */
  recovered?: boolean;
  /** Frames counted as slow today, for the one suggestion. */
  slowFrames?: number;
  /** SK1: what the background jobs say. */
  jobs?: JobsCase;
}

const prefsWith = (patch: Record<string, Record<string, unknown>>): Preferences => {
  const base = DEFAULT_PREFERENCES as unknown as Record<string, Record<string, unknown>>;
  const out: Record<string, unknown> = { ...base };
  for (const [g, p] of Object.entries(patch)) out[g] = { ...base[g], ...p };
  return Preferences.parse(out);
};

const change = (
  c: StoryCtx,
  n: number,
  min: number,
  over: Partial<SettingChange> & Pick<SettingChange, 'setting' | 'author' | 'via'>,
): SettingChange => ({
  id: `chg_${String(n).padStart(4, '0')}`,
  at: c.ago(min * 60_000),
  path: null,
  scope: 'everywhere',
  from: undefined,
  to: undefined,
  redacted: false,
  undoes: null,
  undone_by: null,
  temporary: false,
  client_id: null,
  ...over,
});

/** The five kinds of author the changes list names. */
const timeline = (c: StoryCtx): SettingChange[] => [
  change(c, 5, 1, {
    setting: 'look.effects',
    path: 'advanced.performance',
    scope: 'device',
    author: { kind: 'automatic', name: 'Battery saver', until: 'until you plug in' },
    via: 'automatic',
    from: 'auto',
    to: 'performance',
    temporary: true,
  }),
  change(c, 4, 12, {
    setting: 'look.size',
    path: 'appearance.zoom',
    scope: 'device',
    author: { kind: 'you' },
    via: 'keys',
    from: 1,
    to: 1.1,
  }),
  change(c, 3, 29, {
    setting: 'notifications.kind.runs',
    path: 'notifications.categories.runs',
    author: { kind: 'agent', name: 'Inbox tidy', run: '4f2c' },
    via: 'api',
    from: 'desktop',
    to: 'centre',
  }),
  change(c, 2, 70, {
    setting: 'reading.citations',
    path: 'reading.citations',
    author: { kind: 'extension', name: 'Footnote tools' },
    via: 'api',
    from: 'inline',
    to: 'hover',
  }),
  change(c, 1, 300, {
    setting: 'reading.textSize',
    path: 'reading.size',
    author: { kind: 'device', name: 'Laptop A' },
    via: 'sync',
    from: 14,
    to: 15.5,
  }),
];

/** One change of this window's own, as the log keeps it. */
const mine = (c: StoryCtx, over: Partial<LocalChange> = {}): LocalChange => ({
  id: 'cqueued1',
  at: c.ago(3 * 60_000),
  path: 'reading.size',
  scope: 'everywhere',
  from: 15.5,
  to: 17,
  author: { kind: 'you' },
  via: 'settings',
  undoes: null,
  temporary: false,
  synced: false,
  ...over,
});

/** How many slow frames have been fed to the measure in this page, so a re-render adds none. */
let fed = 0;

function seed(c: StoryCtx, o: Opts = {}) {
  quietCore(c);
  // Computer > Storage and history reads these (HI1): an empty install, under its limit.
  c.api('GET', '/history/storage', {
    limits: { keep_gb: 10, per_kind: {} },
    used_bytes: 0,
    limit_bytes: 10 * 1024 ** 3,
    parts: [],
    always_kept_bytes: 0,
    state: 'under',
    forecast_weeks: null,
    disk_full: false,
    knowledge: 'ok',
    always_kept: 'Always kept: anything cited, anything you keep forever, and the last 30 days.',
  });
  c.api('GET', '/undo/status', {
    enabled: true,
    off: null,
    total_bytes: 0,
    folders: [],
  });
  c.api('GET', '/history/deleted/all', {
    kind: 'deleted',
    object_id: 'all',
    items: [],
    planned: null,
    unavailable: false,
  });
  for (; fed < (o.slowFrames ?? 0); fed++) noteSlowFrame();
  declareCore(c, { dark: o.dark === true, ...(o.jobs && { jobs: o.jobs }) });
  useUi.setState({ demo: o.demo === true });
  c.query(keys.models, demoModels);
  usePrefs.setState({ prefs: o.prefs ?? DEFAULT_PREFERENCES, changedAt: 0, cssConsent: false });
  useChangeLog.setState({ entries: o.log ?? [] });
  usePrivateOpen.setState({ open: Boolean(o.privateOpen) });
  useHelp.setState({ hintsSeen: [] });
  useConnection.setState({
    everOnline: true,
    status: o.offline ? 'offline' : 'online',
    since: o.offline ? Date.now() - 120_000 : null,
  });
  try {
    localStorage.setItem(UI_KEY, JSON.stringify({ open: o.open ?? {}, advanced: o.advanced ?? {} }));
    localStorage.removeItem('nvx.ancile.prefs.damaged');
  } catch {
    // The gallery runs without storage in some engines: sections then start folded.
  }
  c.api(
    'GET',
    '/settings/recovery',
    o.recovered
      ? {
          notices: [
            {
              scope: 'everywhere',
              copy_at: c.ago(26 * 60_000),
              found_at: c.ago(2 * 60_000),
              reason: 'reading.size holds a value that setting does not accept',
            },
          ],
        }
      : { notices: [] },
  );
  c.api('GET', '/settings/recovery/everywhere/diff', {
    scope: 'everywhere',
    copy_at: c.ago(26 * 60_000),
    rows: [
      { path: 'reading.size', setting: 'reading.textSize', damaged: 'huge', kept: 17 },
      { path: 'appearance.grain', setting: 'look.grain', damaged: 7, kept: false },
    ],
  });
  if (o.loading) {
    c.api('GET', '/settings/changes', never);
    c.api('GET', '/settings/everywhere', never);
  } else {
    c.api('GET', '/settings/changes', { changes: o.changes ?? [], next: null });
    c.query(['settings', 'changes'], { changes: o.changes ?? [], next: null });
  }
}

const screen = (c: StoryCtx, o?: Opts) => {
  seed(c, o);
  // The screen fills the window, as in the app (fixed, so a zoomed window still fills it).
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <SettingsScreen />
    </div>
  );
};

/** The whole window, one anchor: a screen has no corners. */
const FULL = { fill: true, at: ['tl'] } as const;

/** A person who has used Settings for a while: things changed, sections open. */
const power = (c: StoryCtx): Opts => ({
  prefs: prefsWith({
    appearance: { zoom: 1.1, theme: 'dark', grain: true },
    advanced: { performance: 'performance' },
    reading: { size: 17 },
  }),
  changes: timeline(c).slice(0, 4),
  open: { look: ['Theme details', 'Layout and bars'] },
});

export default defineStories({
  id: 'settings.screen',
  title: 'Settings',
  minTile: [360, 400],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    // The essentials only: no dots, no ribbons, no chains until something has changed.
    empty: { render: (c) => screen(c), stage: FULL, route: '/settings/look' },
    loading: {
      render: (c) => screen(c, { loading: true }),
      stage: FULL,
      route: '/settings/look',
    },
    error: {
      render: (c) => {
        c.api('GET', '/settings/everywhere', { error: { code: 'settings.unreadable' } }, 500);
        return screen(c, { prefs: prefsWith({ appearance: { zoom: 1.2 } }) });
      },
      stage: FULL,
      route: '/settings/look',
    },
    partial: { render: (c) => screen(c, power(c)), stage: FULL, route: '/settings/look' },
    cancelled: na(
      'A change applies at once and can be undone from the list; nothing is in flight to cancel.',
    ),
    offline: {
      render: (c) => screen(c, { offline: true, prefs: prefsWith({ reading: { size: 17 } }) }),
      stage: FULL,
      route: '/settings/reading',
    },
    private: {
      render: (c) => screen(c, { privateOpen: true }),
      stage: FULL,
      route: '/settings/notifications',
    },
    noKey: na('A setting does not use a provider key.'),
    overBudget: na('Changing a setting does not spend anything.'),
    modelUnavailable: na('Changing a setting does not call a model.'),

    // The power view with the changes sheet open: an automatic, a keyboard, an agent, an extension and a device change.
    changesSheet: {
      render: (c) => screen(c, { ...power(c), changes: timeline(c) }),
      stage: FULL,
      route: '/settings/look',
      play: [{ do: 'click', target: '.st-slim .st-tb' }],
    },
    // A change an agent made and one an extension made, in the sheet, each with its author, its run and Undo.
    agentChange: {
      render: (c) =>
        screen(c, {
          ...power(c),
          changes: timeline(c).filter((t) => t.author.kind === 'agent' || t.author.kind === 'extension'),
        }),
      stage: FULL,
      route: '/settings/look',
      play: [{ do: 'click', target: '.st-slim .st-tb' }],
    },
    search: {
      render: (c) => screen(c, power(c)),
      stage: FULL,
      route: '/settings/look?q=text%20is%20too%20small%20at%20night',
    },
    noResults: {
      render: (c) => screen(c),
      stage: FULL,
      route: '/settings/look?q=quantum%20mode',
    },
    // A question: the guide is offered, and nothing changes by itself.
    question: {
      render: (c) => screen(c),
      stage: FULL,
      route: '/settings/look?q=why%20does%20the%20text%20look%20smaller%20at%20night%3F',
    },
    // A Pro block in the free edition: what it is and how to turn it on, never a broken control.
    proLocked: {
      render: (c) => screen(c, { open: { look: ['Theme details'] } }),
      stage: FULL,
      route: '/settings/look',
    },
    // A link to a setting: the row is found, its section opened.
    deepLink: {
      render: (c) => screen(c),
      stage: FULL,
      route: '/settings/look#lamp-clock',
    },
    advanced: {
      render: (c) =>
        screen(c, { open: { look: ['Layout and bars', 'Custom CSS'] }, advanced: { look: true } }),
      stage: FULL,
      route: '/settings/look',
    },
    readingAndWriting: {
      render: (c) => screen(c, { open: { reading: ['Answers', 'Writing'] } }),
      stage: FULL,
      route: '/settings/reading',
    },
    accessibilityAndKeyboard: {
      render: (c) => screen(c, { open: { accessibility: ['Seeing', 'Motion', 'Keyboard'] } }),
      stage: FULL,
      route: '/settings/accessibility',
    },
    notifications: {
      render: (c) =>
        screen(c, {
          open: {
            notifications: ['What may interrupt you', 'Where and how long', 'Hints and tips'],
          },
        }),
      stage: FULL,
      route: '/settings/notifications',
    },
    // The groups ST1b builds, first run: the essentials and nothing else.
    models: { render: (c) => screen(c), stage: FULL, route: '/settings/models' },
    // SK1: the Background jobs section open, with the signal layer's evidence under Automatic.
    modelsJobs: {
      render: (c) => screen(c, { open: { models: ['Background jobs'] }, jobs: 'evidence' }),
      stage: FULL,
      route: '/settings/models',
    },
    // UX2: Your models open with the sample workspace: the lede, its four buttons and a glossary word in the
    // sentence (they were squeezed into a column and drawn as a terminal card).
    modelsYours: {
      render: (c) => {
        c.api('GET', '/local-models', { hardware: {}, ollama: { status: 'running' }, items: [] });
        c.api('GET', '/local-models/loaded', {
          state: 'ok',
          local: true,
          items: [],
          memory_bytes: null,
          crowded: false,
        });
        return screen(c, { demo: true, open: { models: ['Your models'] } });
      },
      stage: FULL,
      route: '/settings/models',
    },
    knowledgeAndMemory: { render: (c) => screen(c), stage: FULL, route: '/settings/knowledge' },
    privacyAndPermissions: { render: (c) => screen(c), stage: FULL, route: '/settings/privacy' },
    extensionsAndAutomations: { render: (c) => screen(c), stage: FULL, route: '/settings/extensions' },
    thisComputer: { render: (c) => screen(c), stage: FULL, route: '/settings/computer' },
    health: { render: (c) => screen(c), stage: FULL, route: '/settings/health' },
    // A service that is down on Health: lit or dark, with the reason and what to do.
    serviceDark: { render: (c) => screen(c, { dark: true }), stage: FULL, route: '/settings/health' },
    // The power view of each group: its sections open, the way a person who has used Settings for a while has them.
    modelsPower: {
      render: (c) =>
        screen(c, {
          open: { models: ['Defaults and routing'] },
        }),
      stage: FULL,
      route: '/settings/models',
    },
    knowledgePower: {
      render: (c) => screen(c, { open: { knowledge: ['Memory'] } }),
      stage: FULL,
      route: '/settings/knowledge',
    },
    privacyPower: {
      render: (c) => screen(c, { open: { privacy: ['Saved permissions', 'Private notebooks', 'Sharing'] } }),
      stage: FULL,
      route: '/settings/privacy',
    },
    extensionsPower: {
      render: (c) => screen(c, { open: { extensions: ['Extensions', 'Automations'] } }),
      stage: FULL,
      route: '/settings/extensions',
    },
    computerPower: {
      render: (c) => screen(c, { open: { computer: ['Storage and history', 'Desktop'] } }),
      stage: FULL,
      route: '/settings/computer',
    },
    healthPower: {
      render: (c) => screen(c, { open: { health: ['Activity', 'Diagnostics'] } }),
      stage: FULL,
      route: '/settings/health',
    },
    // A search for something in a group ST1b builds, said in plain words.
    searchPrivacy: {
      render: (c) => screen(c),
      stage: FULL,
      route: '/settings/look?q=stop%20sending%20notes%20to%20the%20cloud',
    },
    // A private notebook was the last one open: rows that would send data off say so.
    privateNotebook: {
      render: (c) => screen(c, { privateOpen: true, open: { privacy: ['Private notebooks'] } }),
      stage: FULL,
      route: '/settings/privacy',
    },
    // Core is away: the values Core holds are shown as they were saved, and cannot be changed until it is back.
    coreAway: {
      render: (c) => screen(c, { offline: true, open: { models: ['Defaults and routing'] } }),
      stage: FULL,
      route: '/settings/models',
    },
    // A change made while Core was away: kept, and marked "Applies when Ancile's core is back".
    coreAwayQueued: {
      render: (c) =>
        screen(c, {
          offline: true,
          prefs: prefsWith({ reading: { size: 17 } }),
          log: [mine(c, { queued: true })],
        }),
      stage: FULL,
      route: '/settings/reading',
    },
    // The same change met a newer value set on another device: both are shown, and you choose.
    coreAwayConflict: {
      render: (c) =>
        screen(c, {
          prefs: prefsWith({ reading: { size: 17 } }),
          log: [mine(c, { queued: true, conflict: { theirs: 19, at: c.ago(60_000), author: 'Laptop A' } })],
        }),
      stage: FULL,
      route: '/settings/reading',
    },
    // A settings document failed to load: the last good copy is in use, and the difference can be shown.
    badSettingsFile: {
      render: (c) => screen(c, { recovered: true, open: { computer: ['Recovery'] } }),
      stage: FULL,
      route: '/settings/computer',
    },
    badSettingsFileDiff: {
      render: (c) => screen(c, { recovered: true, open: { computer: ['Recovery'] } }),
      stage: FULL,
      route: '/settings/computer',
      play: [{ do: 'click', target: '.rc-card [class*=btn]' }],
    },
    // Safe mode is offered from This computer, with nothing hidden away.
    safeModeOffer: {
      render: (c) => screen(c, { open: { computer: ['Recovery'] } }),
      stage: FULL,
      route: '/settings/computer',
    },
    // One suggestion, from a measured fact, with its reason; at most one at a time.
    suggestion: {
      render: (c) => screen(c, { slowFrames: 40 }),
      stage: FULL,
      route: '/settings/look',
    },
    // Clarity pass (25 Nov): Look with a few rows changed (the Changed badge, a Reset on hover) under the one compact
    // suggestion row (a sentence, one primary action, Not now, a close mark), and an open section beside the stack.
    lookClarity: {
      render: (c) => screen(c, { ...power(c), slowFrames: 53 }),
      stage: FULL,
      route: '/settings/look',
    },
    // A setting only Core holds, changed by a script: in the list with its author and Undo.
    heldChange: {
      render: (c) =>
        screen(c, {
          changes: [
            change(c, 9, 4, {
              setting: 'knowledge.passive',
              author: { kind: 'agent', name: 'a script' },
              via: 'api',
              from: true,
              to: false,
            }),
            change(c, 8, 22, {
              setting: 'models.effortDefault',
              author: { kind: 'you' },
              via: 'settings',
              from: null,
              to: 'high',
            }),
          ],
        }),
      stage: FULL,
      route: '/settings/knowledge',
      play: [{ do: 'click', target: '.st-slim .st-tb' }],
    },
    // Pro blocks in the free edition: Sync and Team, with what Pro adds and how to turn it on, never a broken control.
    proLockedComputer: {
      render: (c) => screen(c, { open: { computer: ['Sync and devices', 'Team'] } }),
      stage: FULL,
      route: '/settings/computer',
    },
  },
});
