/**
 * ------------------------------------------------------------------
 *  Title    |  Preferences
 *  Ref      |  DESIGN.md §13.7 · DESIGN-UI.md §4
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Every setting a person can change, with the default
 *           |  that is right for most people. One schema for the
 *           |  Settings screen, the server copy (ui-state "prefs"),
 *           |  and the exported ancile-settings.json.
 *  How      |  Each group is .default()ed field by field, so an older
 *           |  file or a partial import parses to a complete object.
 *           |  Unknown keys are dropped, never fatal, so a setting
 *           |  that is removed (composer.grounded, layout.rail) simply
 *           |  falls away.
 *  Note     |  The defaults are not written here: they come from
 *           |  PREF_DEFAULTS in pref-defaults.ts (ST1), the one
 *           |  place a default lives. This file is the schema, the
 *           |  "look and use" part of the registry.
 * ------------------------------------------------------------------
 */
import { z } from 'zod';
import { Dnd } from './dnd';
import { KeystoneFrictionMap } from './keystone';
import { DAY_LOOKS, NIGHT_LOOKS } from './looks';
import { PREF_DEFAULTS as D } from './pref-defaults';

export const ACCENTS = ['ultraviolet', 'iris', 'orchid', 'rose', 'ember', 'jade', 'graphite'] as const;

/**
 * Before ST1e the choice was one word: system, dark or light. It reads as the new rows do, so a file
 * from an older copy (Core's, another computer, an export) loses nothing: light is the Day theme alone,
 * dark the Night theme alone, and system is Day and night following the system. A file that already
 * has the new rows keeps them and drops the old word.
 */
export function readLegacyTheme(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !('theme' in raw)) return raw;
  const { theme, ...rest } = raw as Record<string, unknown>;
  if (rest.world !== undefined || rest.schedule !== undefined) return rest;
  if (theme === 'light') return { ...rest, world: 'day' };
  if (theme === 'dark') return { ...rest, world: 'night' };
  if (theme === 'system') return { ...rest, world: 'schedule', schedule: { by: 'system' } };
  return rest;
}

export const WORLD_CHOICES = ['schedule', 'day', 'night'] as const;
export const SCHEDULE_BY = ['system', 'times', 'sun'] as const;
/** The lengths of the change between themes, in minutes. */
export const TRANSITIONS = [30, 45, 60, 75, 90] as const;

const AppearanceObject = z.object({
  /** One theme all day (its light still follows the clock), or Day and night on a schedule. */
  world: z.enum(WORLD_CHOICES).catch(D.appearance.world),
  /** What "Day and night" follows: the system, the times below, or the sun. Minutes after midnight, local. */
  schedule: z
    .object({
      by: z.enum(SCHEDULE_BY).catch(D.appearance.schedule.by),
      from: z.number().int().min(0).max(1439).catch(D.appearance.schedule.from),
      to: z.number().int().min(0).max(1439).catch(D.appearance.schedule.to),
    })
    .default({ ...D.appearance.schedule }),
  /** The Day theme and the Night theme. */
  themes: z
    .object({
      day: z.enum(DAY_LOOKS).catch(D.appearance.themes.day),
      night: z.enum(NIGHT_LOOKS).catch(D.appearance.themes.night),
    })
    .default({ ...D.appearance.themes }),
  transition: z.number().int().min(30).max(90).multipleOf(15).catch(D.appearance.transition),
  /** Where the sun is worked out from, if not the time zone's city. Stays on this device: never sent anywhere. */
  place: z
    .object({
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
      name: z.string().max(80).optional(),
    })
    .nullable()
    .catch(D.appearance.place),
  contrast: z.enum(['system', 'standard', 'high']).default(D.appearance.contrast),
  accent: z.enum(ACCENTS).default(D.appearance.accent),
  tint: z.enum(['graphite', 'ink', 'obsidian']).default(D.appearance.tint),
  gilt: z.enum(['on', 'subtle', 'off']).default(D.appearance.gilt),
  /** Pro styling (PR2): `subtle` keeps only the marks, `off` draws no Pro gilt at all. */
  proStyle: z.enum(['on', 'subtle', 'off']).default(D.appearance.proStyle),
  material: z.enum(['glass', 'solid']).default(D.appearance.material),
  /** Off by default: a texture some like, not part of the look everyone gets. */
  grain: z.boolean().default(D.appearance.grain),
  mark: z.enum(['full', 'status', 'still']).default(D.appearance.mark),
  /** Off by default (QU1): live state sits on the sidebar row, in the composer and in the titlebar instead. */
  statusBar: z.boolean().default(D.appearance.statusBar),
  font: z.enum(['archivo', 'system']).default(D.appearance.font),
  /** The interface face's width axis: 88 narrow, 100, 112 wide. */
  width: z.number().int().min(80).max(120).default(D.appearance.width),
  mono: z.enum(['martian', 'system']).default(D.appearance.mono),
  corners: z.enum(['rounded', 'sharp']).default(D.appearance.corners),
  /** Whole-interface zoom, 0.8 to 1.4. */
  zoom: z.number().min(0.8).max(1.4).default(D.appearance.zoom),
});

export const AppearancePrefs = z.preprocess(readLegacyTheme, AppearanceObject);
export type AppearancePrefs = z.infer<typeof AppearanceObject>;

export const LayoutPrefs = z.object({
  density: z.enum(['compact', 'comfortable', 'spacious']).default(D.layout.density),
  // 'why' was a tab until the answer's receipt replaced it (WY1): a saved choice of it opens Sources.
  drawerTab: z
    .preprocess((v) => (v === 'why' ? 'sources' : v), z.enum(['sources', 'tree', 'evidence', 'notes']))
    .default(D.layout.drawerTab),
  drawerWidth: z.number().int().min(280).max(560).default(D.layout.drawerWidth),
  /** Presentation mode (HM1): the start screen shows nothing from your notebooks, for a screen share. */
  presentation: z.boolean().default(D.layout.presentation),
  railWidth: z.number().int().min(200).max(360).default(D.layout.railWidth),
  /** SK1 (ST2): Essentials shows each group's essential rows; Everything shows all three levels. */
  settingsLevel: z.enum(['essentials', 'everything']).default(D.layout.settingsLevel),
  /** CC1: how the sidebar groups threads. Auto: engine threads by status, chat threads by notebook and date. */
  railGroup: z.enum(['auto', 'status', 'notebook']).default(D.layout.railGroup),
  /** CC1: the items a sidebar row's one quiet line may carry. Which ones apply depends on the row. */
  railMeta: z
    .object({
      project: z.boolean().default(D.layout.railMeta.project),
      branch: z.boolean().default(D.layout.railMeta.branch),
      changes: z.boolean().default(D.layout.railMeta.changes),
      notebook: z.boolean().default(D.layout.railMeta.notebook),
      time: z.boolean().default(D.layout.railMeta.time),
    })
    .default({ ...D.layout.railMeta }),
  status: z
    .object({
      /** Claude Code's plan limits (or Usage), opening Settings → Usage. */
      usage: z.boolean().default(D.layout.status.usage),
      node: z.boolean().default(D.layout.status.node),
      approvals: z.boolean().default(D.layout.status.approvals),
      health: z.boolean().default(D.layout.status.health),
      clock: z.boolean().default(D.layout.status.clock),
    })
    .default({ ...D.layout.status }),
});

export const ReadingPrefs = z.object({
  size: z.number().min(13).max(20).default(D.reading.size),
  lineHeight: z.enum(['tight', 'normal', 'loose']).default(D.reading.lineHeight),
  width: z.enum(['narrow', 'normal', 'wide', 'full']).default(D.reading.width),
  codeSize: z.number().min(11).max(17).default(D.reading.codeSize),
  citations: z.enum(['inline', 'superscript', 'hover']).default(D.reading.citations),
  /** CMP1: both (a pre-made kind first, a custom card when none fits), premade only, or custom only. */
  surfaceCards: z.enum(['both', 'premade', 'custom']).default(D.reading.surfaceCards),
  /** CMP1b: a model may draw a live card (a page that moves or turns, run in the artifact sandbox). Not offered in "pre-made" only. */
  liveCanvas: z.boolean().default(D.reading.liveCanvas),
  cost: z.boolean().default(D.reading.cost),
  timestamps: z.enum(['relative', 'absolute', 'hidden']).default(D.reading.timestamps),
  /** Tool steps start folded to one line. */
  collapseTools: z.boolean().default(D.reading.collapseTools),
  /** "live" shows the answer as it is written; "whole" waits and shows it finished.
   *  Older files said smooth or raw: both read as live. */
  streaming: z.enum(['live', 'whole']).catch(D.reading.streaming),
  /** What Copy puts on the clipboard until another is picked in a message's menu. Was a hidden browser key. */
  copyFormat: z.enum(['markdown', 'plain', 'rich', 'sources']).catch(D.reading.copyFormat),
  /** How the panel of models that worked on an answer starts. Was a hidden browser key. */
  teamwork: z.enum(['flow', 'open', 'collapsed', 'hidden']).catch(D.reading.teamwork),
});

export const Snippet = z.object({
  trigger: z.string().regex(/^;[a-z0-9-]{1,24}$/),
  text: z.string().max(20_000),
});

export const ComposerPrefs = z.object({
  send: z.enum(['enter', 'mod-enter']).default(D.composer.send),
  spellcheck: z.boolean().default(D.composer.spellcheck),
  pastePlain: z.boolean().default(D.composer.pastePlain),
  menus: z.boolean().default(D.composer.menus),
  snippets: z
    .array(Snippet)
    .max(200)
    .default([...D.composer.snippets]),
});

export const KeyboardPrefs = z.object({
  singleKeys: z.boolean().default(D.keyboard.singleKeys),
  hintFlash: z.boolean().default(D.keyboard.hintFlash),
  sequenceMs: z.number().int().min(300).max(2000).default(D.keyboard.sequenceMs),
  /** binding id → key string, e.g. { "palette.open": "mod+p" }. */
  overrides: z.record(z.string(), z.string()).default({ ...D.keyboard.overrides }),
  /** Move the few defaults a browser keeps (Opera): auto turns it on where needed. */
  browserSafe: z.enum(['auto', 'on', 'off']).default(D.keyboard.browserSafe),
  /**
   * K2a: trigger words in Keystone, folded word → the result it opens ("thread:thr_1", "command:new",
   * "setting:appearance.grain"). At most 200; a word is one or two words of up to 24 characters.
   */
  triggers: z
    .record(z.string().min(1).max(24), z.string().min(3).max(200))
    .refine((r) => Object.keys(r).length <= 200, 'at most 200 trigger words')
    .default({ ...D.keyboard.triggers }),
  /**
   * K4a: commands Keystone asks more of, on top of the gate: command id → hold Enter, or type its name.
   * At most 100; honoured when the command runs alone and in every step of a chain.
   */
  friction: KeystoneFrictionMap.default({ ...D.keyboard.friction }),
});

/**
 * toast: pops up in the app. centre: only the notification centre. off: nothing.
 * desktop: pops up in the app, and also reaches you outside it (a native
 * notification in the desktop app, a browser notification in a tab) while
 * NVX Ancile is not the window in front.
 */
export const NotifyCategory = z.enum(['desktop', 'toast', 'centre', 'off']);

export const NotificationPrefs = z.object({
  position: z.enum(['bottom-right', 'top-right', 'bottom-centre']).default(D.notifications.position),
  durationMs: z.number().int().min(2000).max(60_000).nullable().default(D.notifications.durationMs),
  maxStacked: z.number().int().min(1).max(6).default(D.notifications.maxStacked),
  sound: z.boolean().default(D.notifications.sound),
  /**
   * Do not disturb: nothing pops up or sounds except an approval; everything still reaches the centre.
   * A switch, or (NT2) a timer or hours of the day too: read it with dndActive() from ./dnd.
   */
  dnd: Dnd.default(D.notifications.dnd),
  categories: z
    .object({
      approvals: NotifyCategory.default(D.notifications.categories.approvals),
      runs: NotifyCategory.default(D.notifications.categories.runs),
      sources: NotifyCategory.default(D.notifications.categories.sources),
      health: NotifyCategory.default(D.notifications.categories.health),
      memory: NotifyCategory.default(D.notifications.categories.memory),
    })
    .default({ ...D.notifications.categories }),
});

export const AccessibilityPrefs = z.object({
  motion: z.enum(['system', 'reduced', 'full']).default(D.accessibility.motion),
  transparency: z.enum(['system', 'reduced']).default(D.accessibility.transparency),
  focus: z.enum(['standard', 'thick']).default(D.accessibility.focus),
  underlineLinks: z.boolean().default(D.accessibility.underlineLinks),
  announce: z.enum(['sentences', 'paragraphs', 'off']).default(D.accessibility.announce),
  largeTargets: z.boolean().default(D.accessibility.largeTargets),
  readableFont: z.boolean().default(D.accessibility.readableFont),
  letterSpacing: z.enum(['standard', 'wide', 'wider']).default(D.accessibility.letterSpacing),
  vision: z.enum(['standard', 'red-green', 'blue-yellow']).default(D.accessibility.vision),
});

export const AdvancedPrefs = z.object({
  css: z.string().max(50_000).default(D.advanced.css),
  developer: z.boolean().default(D.advanced.developer),
  // FG1: one system. Auto, or one of the three modes. The two older words fold in: lite is Performance, full is Beautiful.
  performance: z
    .preprocess(
      (v) => (v === 'lite' ? 'performance' : v === 'full' ? 'beautiful' : v),
      z.enum(['auto', 'performance', 'balanced', 'beautiful']),
    )
    .default(D.advanced.performance),
  hints: z.boolean().default(D.advanced.hints),
  toolResultKb: z.number().int().min(0).max(64).default(D.advanced.toolResultKb),
  // TX1: the Saver for this workspace; a notebook or a thread may choose its own.
  saver: z.enum(['off', 'balanced', 'max']).default(D.advanced.saver),
  // RF1a: the stuck check on every turn, and leaving unused tools out of a notebook's new threads.
  stuckCheck: z.boolean().default(D.advanced.stuckCheck),
  leanContext: z.boolean().default(D.advanced.leanContext),
  // RF1b: planned compaction, and project facts proposed as memory lessons.
  plannedCompaction: z.boolean().default(D.advanced.plannedCompaction),
  projectFacts: z.boolean().default(D.advanced.projectFacts),
  // RF1c: off-peak waits, the weekly suggestions, history lookup.
  offPeak: z.boolean().default(D.advanced.offPeak),
  retro: z.boolean().default(D.advanced.retro),
  historyRecall: z.boolean().default(D.advanced.historyRecall),
  // C2: the memory and disk guards on this computer, and their lines in GB.
  hostGuard: z.boolean().default(D.advanced.hostGuard),
  memoryLowGb: z.number().min(0.5).max(64).default(D.advanced.memoryLowGb),
  memoryCriticalGb: z.number().min(0.25).max(32).default(D.advanced.memoryCriticalGb),
  diskWarnGb: z.number().min(0.5).max(500).default(D.advanced.diskWarnGb),
  diskPauseGb: z.number().min(0.25).max(250).default(D.advanced.diskPauseGb),
});

/** K5: lookups the bar answers by asking a public service, with no model (the weather). */
export const LookupPrefs = z.object({
  /** Only the place's name leaves this computer. Always off in a private notebook, whatever this says. */
  online: z.boolean().default(D.lookups.online),
});

/** NW1: who searches the web for a thread. Native: the model's provider searches by itself, where the model can. */
export const WEB_SEARCH_MODES = ['native', 'ancile', 'off'] as const;
export type WebSearchMode = (typeof WEB_SEARCH_MODES)[number];
/** A stored value read as a mode; anything else is the default, native. */
export const asWebSearchMode = (v: unknown): WebSearchMode => (v === 'ancile' || v === 'off' ? v : 'native');
export const WebPrefs = z.object({
  search: z.enum(WEB_SEARCH_MODES).default(D.web.search),
});

export const Preferences = z.object({
  version: z.literal(1).default(1),
  appearance: AppearancePrefs.default(AppearancePrefs.parse({})),
  layout: LayoutPrefs.default(LayoutPrefs.parse({})),
  reading: ReadingPrefs.default(ReadingPrefs.parse({})),
  composer: ComposerPrefs.default(ComposerPrefs.parse({})),
  keyboard: KeyboardPrefs.default(KeyboardPrefs.parse({})),
  notifications: NotificationPrefs.default(NotificationPrefs.parse({})),
  accessibility: AccessibilityPrefs.default(AccessibilityPrefs.parse({})),
  advanced: AdvancedPrefs.default(AdvancedPrefs.parse({})),
  lookups: LookupPrefs.default(LookupPrefs.parse({})),
  web: WebPrefs.default(WebPrefs.parse({})),
});
export type Preferences = z.infer<typeof Preferences>;
export type PrefGroup = Exclude<keyof Preferences, 'version'>;

export const DEFAULT_PREFERENCES: Preferences = Preferences.parse({});

/**
 * Settings that belong to this device, not to you: they depend on its
 * screen, hardware or browser, or (custom CSS) could change how another
 * computer shows a permission request. They stay in this browser: never
 * sent to Core, synced to another computer, or written to an export.
 */
export const DEVICE_PREFS = {
  appearance: ['zoom', 'place'],
  layout: ['railWidth', 'drawerWidth', 'presentation'],
  reading: ['copyFormat', 'teamwork'],
  keyboard: ['browserSafe'],
  advanced: ['css', 'performance'],
} as const satisfies { [G in PrefGroup]?: readonly (keyof Preferences[G])[] };

/**
 * Device settings whose value is never sent to Core, not even as history: custom CSS could change how
 * another computer shows a permission request, and a place is where the person is. Core is told only
 * that it changed.
 */
export const NEVER_SENT = ['advanced.css', 'appearance.place'] as const;

type DeviceGroup = keyof typeof DEVICE_PREFS;
const deviceGroups = Object.keys(DEVICE_PREFS) as DeviceGroup[];

/** Whether one setting is device-only (DEVICE_PREFS). */
export function isDevicePref(group: string, key: string): boolean {
  const keys = (DEVICE_PREFS as Record<string, readonly string[]>)[group];
  return keys?.includes(key) ?? false;
}

/**
 * The preferences that may leave this device: every device-only setting
 * taken out. Accepts anything (an old server copy, an import) and never
 * throws; what is not an object is returned as it is.
 */
export function withoutDevicePrefs<T>(prefs: T): T {
  if (!prefs || typeof prefs !== 'object') return prefs;
  const out: Record<string, unknown> = { ...(prefs as Record<string, unknown>) };
  for (const g of deviceGroups) {
    const group = out[g];
    if (!group || typeof group !== 'object') continue;
    const copy = { ...(group as Record<string, unknown>) };
    for (const k of DEVICE_PREFS[g] as readonly string[]) delete copy[k];
    out[g] = copy;
  }
  return out as T;
}

/**
 * Preferences from somewhere else (Core's copy, another computer, a file),
 * with this device's own settings kept: nothing device-only is ever taken
 * from outside.
 */
export function keepDevicePrefs(incoming: Preferences, local: Preferences): Preferences {
  const out = { ...incoming } as Record<string, unknown>;
  for (const g of deviceGroups) {
    const keep: Record<string, unknown> = {};
    for (const k of DEVICE_PREFS[g] as readonly string[]) keep[k] = (local[g] as Record<string, unknown>)[k];
    out[g] = { ...(incoming[g] as Record<string, unknown>), ...keep };
  }
  return out as Preferences;
}

/* ---- leaves: the unit a change, a row and the history all use (ST1 §5.2) --------------- */

/** Objects whose own keys are settings: `layout.status.usage` is a leaf, `layout.status` is not. */
export const PREF_NESTED = ['layout.status', 'layout.railMeta', 'notifications.categories'] as const;

const isPlain = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Every setting in `prefs` by its dotted path: `appearance.zoom`, `layout.status.usage`. A map or a
 * list (`keyboard.overrides`, `composer.snippets`) is one setting. Never throws.
 */
export function prefLeaves(prefs: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!isPlain(prefs)) return out;
  for (const [g, group] of Object.entries(prefs)) {
    if (g === 'version' || !isPlain(group)) continue;
    for (const [k, v] of Object.entries(group)) {
      const path = `${g}.${k}`;
      if ((PREF_NESTED as readonly string[]).includes(path) && isPlain(v))
        for (const [sub, x] of Object.entries(v)) out[`${path}.${sub}`] = x;
      else out[path] = v;
    }
  }
  return out;
}

/** A copy of `prefs` with one leaf set. The result is not validated: parse it with Preferences. */
export function withPrefLeaf(prefs: Preferences, path: string, value: unknown): Preferences {
  const parts = path.split('.');
  const g = parts[0] as PrefGroup;
  const next = { ...prefs } as Record<string, unknown>;
  const group = { ...(prefs[g] as Record<string, unknown>) };
  if (parts.length === 3) {
    const key = parts[1] as string;
    group[key] = { ...(group[key] as Record<string, unknown>), [parts[2] as string]: value };
  } else group[parts[1] as string] = value;
  next[g] = group;
  return next as Preferences;
}

export interface PrefDiff {
  path: string;
  from: unknown;
  to: unknown;
}

/** The leaves that differ between two preferences, in path order. */
export function diffPrefs(before: unknown, after: unknown): PrefDiff[] {
  const a = prefLeaves(before);
  const b = prefLeaves(after);
  const out: PrefDiff[] = [];
  for (const path of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (JSON.stringify(a[path]) !== JSON.stringify(b[path])) out.push({ path, from: a[path], to: b[path] });
  }
  return out.sort((x, y) => (x.path < y.path ? -1 : 1));
}

/** Help and onboarding progress, kept beside preferences. */
export const HelpProgress = z.object({
  tours: z.record(z.string(), z.enum(['done', 'skipped'])).default({}),
  checklist: z.record(z.string(), z.boolean()).default({}),
  hintsSeen: z.array(z.string()).max(500).default([]),
  lastSeenVersion: z.string().nullable().default(null),
  /** H4: where a stopped tour was, by tour id, so Help and the palette can offer to carry on. */
  progress: z.record(z.string(), z.number().int().min(0).max(200)).default({}),
  /** H4: asked once, changeable; the tours that branch on it read this. */
  experience: z.enum(['beginner', 'experienced']).nullable().default(null),
  /** H4: when the last unprompted offer was made (ms), so there is at most one an hour. */
  lastOfferAt: z.number().nullable().default(null),
});
export type HelpProgress = z.infer<typeof HelpProgress>;
