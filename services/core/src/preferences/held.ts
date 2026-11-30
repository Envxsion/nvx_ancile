/**
 * ------------------------------------------------------------------
 *  Title    |  Held settings
 *  Ref      |  ST1 §5.2 and §12 (ST1b) (spec ST1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Some settings keep their value in Core's own stores, not
 *           |  in a Preferences document: how memory learns, Claude
 *           |  Code's switches, the permission preset, the private
 *           |  notebook policy, and a few more. The registry marks
 *           |  them `held`. Every change to one, from any surface, is
 *           |  recorded with its author and can be undone from the
 *           |  changes list.
 *  How      |  An adapter per row: `read` answers the value the row's
 *           |  control shows, `write` puts a value back by calling the
 *           |  SAME module method the row's route calls, so its
 *           |  checks and side effects run again (a cache, a kick, a
 *           |  policy reload, the Pro check on the Beta channel).
 *           |  HELD_ROUTES lists the routes that write held rows; the
 *           |  recorder (heldRoutes.ts) watches them, and a row's
 *           |  undo needs the paired browser whenever every route that
 *           |  writes it does (the one table, http/localAuth.ts).
 *  Note     |  Nothing here is a new way to change a value: write is
 *           |  only reached from undo, after canChange and the
 *           |  session rule have passed. Where a module refuses, its
 *           |  own error comes back and nothing is recorded.
 *           |  TODO(phase-6): the desktop shell's own close choice from
 *           |  the tray (PUT /internal/v1/desktop/close, service
 *           |  token) is not watched yet: it has no browser cookie to
 *           |  name its author by. ST1c may record it as the device.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type ChangeAuthor,
  type ClaudeCodeSettings,
  type CloseBehaviour,
  entryById,
  formatJobChoice,
  JOBS,
  type JobId,
  type ModelDefaults,
  OcrSettings,
  type PermissionPreset,
  type PrivacyPolicy,
  type PutModelDefaults,
  parseJobChoice,
  type SettingEntry,
  type SwitchableCapability,
  type telemetry,
} from '@nvx/contracts';
import { accessFor } from '../http/localAuth';
import type { OwnerAction } from '../http/owner';
import { same } from './service';

export interface HeldAdapter {
  /** The value the row's control shows: a boolean, a choice, a number or null. */
  read(): Promise<unknown>;
  /** Put a value back by calling the module method the row's route calls. */
  write(value: unknown, by: ChangeAuthor, owner?: OwnerAction): Promise<void>;
}

/* ---- the routes that write held rows ---------------------------------------------- */

export interface HeldRoute {
  method: string;
  /** An example path, so the one access table can say whether the route is the browser's alone. */
  path: string;
  /** Matches the path with /api/v1 and doubled slashes already removed. */
  pattern: RegExp;
  /** The rows the route may change. */
  rows: readonly string[];
}

/** SK1: one row per background job (contracts/jobs.ts). */
const JOB_ROWS = JOBS.map((j) => `models.job.${j.id}`);

const PRIVATE_ROWS = [
  'privacy.privateHelper',
  'privacy.privatePassive',
  'privacy.privateVerdicts',
  'privacy.privateWeb',
  'privacy.privateSignals',
] as const;

/**
 * Every route that writes a held row. A row listed here has its changes recorded whoever makes them (the
 * Settings page, a panel, the palette, a script). The routes keep every check they have: this only watches.
 */
export const HELD_ROUTES: readonly HeldRoute[] = [
  {
    method: 'PUT',
    path: '/memory/settings',
    pattern: /^\/memory\/settings\/?$/,
    rows: ['knowledge.memoryLearns', 'knowledge.passive', 'knowledge.batch'],
  },
  {
    method: 'PATCH',
    path: '/claude-code/settings',
    pattern: /^\/claude-code\/settings\/?$/,
    rows: [
      'models.claudeInstall',
      'models.claudeAutoImport',
      'models.claudeJudges',
      'privacy.claudeTelemetry',
    ],
  },
  {
    method: 'PUT',
    path: '/models/watch/settings',
    pattern: /^\/models\/watch\/settings\/?$/,
    rows: ['models.priceWatch'],
  },
  {
    method: 'PUT',
    path: '/models/defaults',
    pattern: /^\/models\/defaults\/?$/,
    rows: ['models.effortDefault', 'models.thinkingDefault'],
  },
  // SK1: the model each background job uses.
  {
    method: 'PUT',
    path: '/models/jobs/factcheck',
    pattern: /^\/models\/jobs\/[^/]+\/?$/,
    rows: JOB_ROWS,
  },
  {
    method: 'PUT',
    path: '/routing/credit-first',
    pattern: /^\/routing\/credit-first\/?$/,
    rows: ['models.creditFirst'],
  },
  {
    method: 'PUT',
    path: '/decisions/settings',
    pattern: /^\/decisions\/settings\/?$/,
    rows: ['models.helperFree'],
  },
  { method: 'PUT', path: '/knowledge/ocr', pattern: /^\/knowledge\/ocr\/?$/, rows: ['knowledge.ocr'] },
  {
    method: 'PUT',
    path: '/permissions/preset',
    pattern: /^\/permissions\/preset\/?$/,
    rows: ['privacy.preset'],
  },
  // Finishing setup also sets the permission preset and how memory learns.
  {
    method: 'POST',
    path: '/setup/complete',
    pattern: /^\/setup\/complete\/?$/,
    rows: ['privacy.preset', 'knowledge.memoryLearns'],
  },
  // The memory automation's switch and mode are how memory learns, written by the same module.
  {
    method: 'PATCH',
    path: '/automations/memory_capture',
    pattern: /^\/automations\/[^/]+\/?$/,
    rows: ['knowledge.memoryLearns'],
  },
  {
    method: 'POST',
    path: '/automations/memory_capture/reset',
    pattern: /^\/automations\/[^/]+\/reset\/?$/,
    rows: ['knowledge.memoryLearns'],
  },
  { method: 'PUT', path: '/privacy/policy', pattern: /^\/privacy\/policy\/?$/, rows: PRIVATE_ROWS },
  {
    method: 'PUT',
    path: '/telemetry/consent',
    pattern: /^\/telemetry\/consent\/?$/,
    rows: ['privacy.usageStats'],
  },
  { method: 'PUT', path: '/lab/settings', pattern: /^\/lab\/settings\/?$/, rows: ['extensions.codingLab'] },
  {
    method: 'PUT',
    path: '/system/desktop',
    pattern: /^\/system\/desktop\/?$/,
    rows: ['computer.closeAction'],
  },
  {
    method: 'PUT',
    path: '/system/updates',
    pattern: /^\/system\/updates\/?$/,
    rows: ['computer.updateChannel'],
  },
];

/** The routes that may change `method path`, for the recorder. */
export const heldRoutesFor = (method: string, path: string): HeldRoute[] =>
  HELD_ROUTES.filter((r) => r.method === method.toUpperCase() && r.pattern.test(path));

/* ---- the adapters ----------------------------------------------------------------- */

/** The modules a held row lives in, as narrowly as each adapter needs them. */
export interface HeldDeps {
  memory: {
    captureMode(): Promise<'auto_confident' | 'propose_all' | 'off'>;
    setCaptureMode(mode: 'auto_confident' | 'propose_all' | 'off'): Promise<void>;
    passiveEnabled(): Promise<boolean>;
    setPassive(on: boolean): Promise<void>;
    batchEnabled(): Promise<boolean>;
    setBatch(on: boolean): Promise<void>;
  };
  claude: () => {
    settings(): Promise<ClaudeCodeSettings>;
    patchSettings(patch: Partial<ClaudeCodeSettings>): Promise<ClaudeCodeSettings>;
  };
  watch: { openrouterPrices(): Promise<boolean>; setOpenrouterPrices(on: boolean): Promise<unknown> };
  credit: {
    routingGoal(): { spend_credit_first: boolean; last_days: number };
    setRouting(next: { spend_credit_first: boolean; last_days: number }): Promise<void>;
  };
  decisions: {
    settings(): Promise<{ free_first: boolean }>;
    update(patch: { free_first: boolean }): Promise<unknown>;
  };
  /** Knowledge's OCR setting, as GET and PUT /knowledge/ocr read and write it. */
  ocr: { get(): Promise<{ enabled: boolean; language: string }>; put(s: OcrSettings): Promise<unknown> };
  /** The permission preset, as PUT /permissions/preset sets it (it reloads the policies). */
  preset: { get(): Promise<PermissionPreset>; set(next: PermissionPreset): Promise<void> };
  privacy: {
    policy(): Promise<PrivacyPolicy>;
    update(
      patch: Partial<Record<SwitchableCapability, { allowed_in_private: boolean }>>,
      owner: OwnerAction,
    ): Promise<unknown>;
  };
  telemetry: {
    status(): Promise<Pick<telemetry.TelemetryStatus, 'consent'>>;
    setConsent(share: boolean): Promise<unknown>;
  };
  labFormat: { get(): Promise<boolean>; set(on: boolean): Promise<void> };
  desktop: { close(): Promise<CloseBehaviour>; setClose(close: CloseBehaviour): Promise<void> };
  updates: { get(): Promise<'stable' | 'beta'>; set(channel: 'stable' | 'beta'): Promise<void> };
  defaults: { get(): Promise<ModelDefaults>; put(patch: PutModelDefaults): Promise<unknown> };
  /** SK1: the choice for each background job (jobs/store.ts). */
  jobs: { value(job: JobId): string; set(job: JobId, value: string): Promise<void> };
}

/** The capability each private-notebook row switches (privacy/policy.ts SWITCHABLE_CAPABILITIES). */
export const PRIVATE_CAPABILITY: Record<(typeof PRIVATE_ROWS)[number], SwitchableCapability> = {
  'privacy.privateHelper': 'decisions_off_machine',
  'privacy.privatePassive': 'passive_memory',
  'privacy.privateVerdicts': 'verdict_cache_global',
  'privacy.privateWeb': 'factcheck_web',
  'privacy.privateSignals': 'signals_shared',
};

/** The Claude Code setting each of its rows writes (PATCH /claude-code/settings). */
const CLAUDE_FIELD = {
  'models.claudeInstall': 'auto_install',
  'models.claudeAutoImport': 'auto_import',
  'models.claudeJudges': 'factcheck_judges',
  'privacy.claudeTelemetry': 'claude_telemetry',
} as const satisfies Record<string, keyof ClaudeCodeSettings>;

export function heldAdapters(d: HeldDeps): Record<string, HeldAdapter> {
  const out: Record<string, HeldAdapter> = {
    'knowledge.memoryLearns': {
      read: () => d.memory.captureMode(),
      write: (v) => d.memory.setCaptureMode(v as 'auto_confident' | 'propose_all' | 'off'),
    },
    'knowledge.passive': {
      read: () => d.memory.passiveEnabled(),
      write: (v) => d.memory.setPassive(v as boolean),
    },
    'knowledge.batch': {
      read: () => d.memory.batchEnabled(),
      write: (v) => d.memory.setBatch(v as boolean),
    },
    'models.priceWatch': {
      read: () => d.watch.openrouterPrices(),
      write: async (v) => void (await d.watch.setOpenrouterPrices(v as boolean)),
    },
    'models.creditFirst': {
      read: async () => d.credit.routingGoal().spend_credit_first,
      // Only the switch moves; the days stay as they are, as the route would leave them.
      write: (v) => d.credit.setRouting({ ...d.credit.routingGoal(), spend_credit_first: v as boolean }),
    },
    'models.helperFree': {
      read: async () => (await d.decisions.settings()).free_first,
      write: async (v) => void (await d.decisions.update({ free_first: v as boolean })),
    },
    'knowledge.ocr': {
      read: async () => (await d.ocr.get()).enabled,
      // Only the switch moves; the saved language stays.
      write: async (v) => {
        const now = await d.ocr.get();
        await d.ocr.put(OcrSettings.parse({ enabled: v as boolean, language: now.language }));
      },
    },
    'privacy.preset': {
      read: () => d.preset.get(),
      write: (v) => d.preset.set(v as PermissionPreset),
    },
    'privacy.usageStats': {
      read: async () => (await d.telemetry.status()).consent === 'granted',
      write: async (v) => void (await d.telemetry.setConsent(v as boolean)),
    },
    'extensions.codingLab': {
      read: () => d.labFormat.get(),
      write: (v) => d.labFormat.set(v as boolean),
    },
    'computer.closeAction': {
      read: () => d.desktop.close(),
      write: (v) => d.desktop.setClose(v as CloseBehaviour),
    },
    'computer.updateChannel': {
      read: () => d.updates.get(),
      write: (v) => d.updates.set(v as 'stable' | 'beta'),
    },
    'models.effortDefault': {
      read: async () => (await d.defaults.get()).effort,
      write: async (v) => void (await d.defaults.put({ effort: v as PutModelDefaults['effort'] })),
    },
    'models.thinkingDefault': {
      read: async () => (await d.defaults.get()).thinking,
      write: async (v) => void (await d.defaults.put({ thinking: v as boolean })),
    },
  };
  for (const job of JOBS)
    out[`models.job.${job.id}`] = {
      read: async () => d.jobs.value(job.id),
      write: (v) => d.jobs.set(job.id, v as string),
    };
  for (const [row, field] of Object.entries(CLAUDE_FIELD))
    out[row] = {
      read: async () => (await d.claude().settings())[field],
      // The same method the route calls: turning auto-import back on starts a sync, as it does there.
      write: async (v) => void (await d.claude().patchSettings({ [field]: v })),
    };
  for (const [row, capability] of Object.entries(PRIVATE_CAPABILITY))
    out[row] = {
      read: async () => (await d.privacy.policy())[capability].allowed_in_private,
      // What a private notebook may do is the person's to change: undoing it needs their own session too.
      write: async (v, _by, owner) =>
        void (await d.privacy.update(
          { [capability]: { allowed_in_private: v as boolean } },
          owner as OwnerAction,
        )),
    };
  return out;
}

/* ---- the set ---------------------------------------------------------------------- */

const failed = (id: string, what: 'read' | 'put back', cause: unknown) =>
  new AncileError({
    code: 'settings.held_failed',
    title: what === 'read' ? 'That setting could not be read' : 'That setting could not be put back',
    hint: 'Try again from the setting itself. If it keeps failing, open Health to see what is not running.',
    status: 502,
    errorClass: 'transient',
    retryable: true,
    detail: id,
    cause,
  });

/** Whether a value is one the row's control offers (its choices, a boolean, a number inside its range). */
function accepts(entry: SettingEntry, value: unknown): boolean {
  const c = entry.control;
  if (c.kind === 'toggle') return typeof value === 'boolean';
  if (c.kind === 'choice') return c.options.some((o) => same(o.value, value));
  if (c.kind === 'range') return typeof value === 'number' && value >= c.min && value <= c.max;
  // SK1: a background job's model, as one well-formed choice string (the store checks the job takes it).
  if (c.kind === 'custom' && c.id === 'jobModel')
    return typeof value === 'string' && formatJobChoice(parseJobChoice(value)) === value;
  return false;
}

export class HeldSettings {
  constructor(private readonly adapters: Readonly<Record<string, HeldAdapter>>) {}

  has(id: string): boolean {
    return Object.hasOwn(this.adapters, id);
  }

  ids(): string[] {
    return Object.keys(this.adapters);
  }

  /** Is `value` one this row's control offers? Checked before anything is written. */
  accepts(id: string, value: unknown): boolean {
    const entry = entryById(id);
    return !!entry && accepts(entry, value);
  }

  async read(id: string): Promise<unknown> {
    const a = this.adapters[id];
    if (!a) throw failed(id, 'read', new Error('no adapter'));
    try {
      return await a.read();
    } catch (e) {
      throw e instanceof AncileError ? e : failed(id, 'read', e);
    }
  }

  /** Put a value back through the module's own method. Its own AncileError comes back as it is. */
  async write(id: string, value: unknown, by: ChangeAuthor, owner?: OwnerAction): Promise<void> {
    const a = this.adapters[id];
    if (!a) throw failed(id, 'put back', new Error('no adapter'));
    try {
      await a.write(value, by, owner);
    } catch (e) {
      throw e instanceof AncileError ? e : failed(id, 'put back', e);
    }
  }

  /**
   * Whether putting this row back needs the paired browser even for a row of normal risk: every route that
   * writes it is the browser's alone (the one table, http/localAuth.ts), so a key must not do it through undo.
   */
  needsBrowser(id: string): boolean {
    const routes = HELD_ROUTES.filter((r) => r.rows.includes(id));
    return routes.length > 0 && routes.every((r) => accessFor(r.method, r.path) === 'session');
  }
}
