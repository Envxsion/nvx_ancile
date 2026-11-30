/**
 * ------------------------------------------------------------------
 *  Title    |  Preference defaults
 *  Ref      |  ST1 §5.1 · DESIGN.md §13.7
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The one place a default is written. prefs.ts builds the
 *           |  Preferences schema from it and the settings registry
 *           |  reads it for each row, so a value cannot be declared
 *           |  twice.
 *  How      |  Its own file, apart from the registry's rows: the app
 *           |  needs the defaults to start, and the rows only when
 *           |  Settings opens, so the build can keep the rows out of
 *           |  the first download.
 *  Note     |  settings-registry.ts re-exports PREF_DEFAULTS, so the
 *           |  registry stays the public door for it.
 * ------------------------------------------------------------------
 */

export const PREF_DEFAULTS = {
  appearance: {
    // ST1e (ST1 §13): one theme all day, or Day and night on a schedule. The default follows the system,
    // which is what "Match system theme" did before.
    world: 'schedule',
    // Minutes after midnight, in local time: Day from 7:00 am to 6:30 pm.
    schedule: { by: 'system', from: 420, to: 1110 },
    themes: { day: 'lime', night: 'basalt' },
    // Minutes the light eases across the flip (30, 45, 60, 75 or 90); the flip itself stays at its time.
    transition: 60,
    // Where "follow the sun" works out sunrise from, or null for the time zone's own city. This device only.
    place: null,
    // System follows the computer's "more contrast" setting (AC1); Standard and High are fixed choices.
    contrast: 'system',
    accent: 'ultraviolet',
    tint: 'graphite',
    gilt: 'on',
    // Pro's gilt edges, rings and marks (PR2): on, marks only, or none. A Free build never draws them.
    proStyle: 'on',
    material: 'glass',
    grain: false,
    mark: 'full',
    statusBar: false,
    font: 'archivo',
    width: 100,
    mono: 'martian',
    corners: 'rounded',
    zoom: 1,
  },
  layout: {
    density: 'comfortable',
    drawerTab: 'sources',
    drawerWidth: 380,
    presentation: false,
    // SK1 (ST2): how much of Settings shows. Setup asks at its end and sets it; Everything is the long-standing view.
    settingsLevel: 'everything',
    railWidth: 248,
    // CC1 (calm chrome): auto groups engine threads by status and leaves chat threads by notebook and date.
    railGroup: 'auto',
    // What a sidebar row may say besides its title; each is a switch in the sidebar's Display menu.
    railMeta: { project: true, branch: true, changes: true, notebook: true, time: true },
    // The model and the context meter live in the composer, so the bar no longer carries them.
    status: {
      usage: true,
      node: true,
      approvals: true,
      health: true,
      clock: false,
    },
  },
  reading: {
    size: 15.5,
    lineHeight: 'normal',
    width: 'normal',
    codeSize: 13,
    citations: 'inline',
    // CMP1: which cards a model may draw (both: a pre-made kind first, compose when none fits).
    surfaceCards: 'both',
    // CMP1b: whether a model may draw a live card (a page that moves or turns). On.
    liveCanvas: true,
    cost: true,
    timestamps: 'relative',
    collapseTools: true,
    streaming: 'live',
    copyFormat: 'markdown',
    teamwork: 'flow',
  },
  composer: {
    send: 'enter',
    spellcheck: true,
    pastePlain: false,
    menus: true,
    snippets: [],
  },
  keyboard: {
    singleKeys: true,
    hintFlash: true,
    sequenceMs: 800,
    overrides: {},
    browserSafe: 'auto',
    /** K2a: your own words in Keystone, each opening one result (word → result key). */
    triggers: {},
    /** K4a: commands that need a hold or a typed name first, on top of the gate (command id → hold or type). */
    friction: {},
  },
  notifications: {
    position: 'bottom-right',
    durationMs: 5000,
    maxStacked: 3,
    sound: false,
    dnd: false,
    categories: {
      approvals: 'desktop',
      runs: 'desktop',
      sources: 'toast',
      health: 'toast',
      memory: 'centre',
    },
  },
  accessibility: {
    motion: 'system',
    transparency: 'system',
    focus: 'standard',
    underlineLinks: false,
    announce: 'sentences',
    largeTargets: false,
    // AC1: Atkinson Hyperlegible for the interface, wider letter spacing, and status colours for colour vision.
    readableFont: false,
    letterSpacing: 'standard',
    vision: 'standard',
  },
  advanced: {
    css: '',
    developer: false,
    performance: 'auto',
    hints: true,
    // RL6: a tool result longer than this many thousand characters is stored aside and the model is sent a
    // short summary. 0: results are always sent whole.
    toolResultKb: 16,
    // TX1: Saver (off, balanced or max). Off until the quality guard passes and the person turns Balanced on.
    saver: 'off',
    // RF1a: on. The stuck check only redirects (never stops); lean context follows the tier (Auto applies with Undo).
    stuckCheck: true,
    leanContext: true,
    // RF1b: summarise a thread at a planned moment worked out from the model's prices, and learn project facts
    // as lessons (proposed or applied by tier). Both on; both can be switched off.
    plannedCompaction: true,
    projectFacts: true,
    // RF1c: scheduled work waits for a provider's published off-peak hours; the weekly "What I'd change" card;
    // old turns looked up by snapshot. All on, all can be switched off.
    offPeak: true,
    retro: true,
    historyRecall: true,
    // C2: this computer's guards (guard.ts). On; the lines are GB of free memory or disk.
    hostGuard: true,
    memoryLowGb: 3,
    memoryCriticalGb: 1.5,
    diskWarnGb: 5,
    diskPauseGb: 2,
  },
  // K5: lookups that ask a public service (the weather). On; always off in a private notebook.
  lookups: { online: true },
  // NW1: who searches the web for a thread: the model's own provider ('native'), NVX Ancile's search ('ancile') or nobody ('off').
  web: { search: 'native' },
} as const;
