/**
 * ------------------------------------------------------------------
 *  Title    |  Held settings: read and write
 *  Ref      |  ST1 §5.2 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A held row is a setting whose value lives in Core, in
 *           |  its own store, with its own route. The Settings page,
 *           |  search results and a panel all show the same value and
 *           |  change it through the route it always had, so nothing
 *           |  about what is checked moves with the screen. Core
 *           |  records every change to it, from any surface, and the
 *           |  changes list can undo it.
 *  How      |  HELD maps a registry row to how its value is read from
 *           |  and written to Core. useHeld reads it with one query
 *           |  per row and writes with one mutation; a write also
 *           |  refreshes the query keys the panels of the same
 *           |  setting use, and Core's setting.changed event does the
 *           |  same for a change made elsewhere (an undo, an agent).
 *  Note     |  A write that fails says so and leaves the value as it
 *           |  was. The registry says which rows are held; a test
 *           |  checks every one has a binding here.
 * ------------------------------------------------------------------
 */

import type { ClaudeCodeStatus, CreditRouting, DecisionStatus, MemorySettings } from '@nvx/contracts';
import { JOBS, type JobsStatus } from '@nvx/contracts/jobs';
import type { PermissionPreset } from '@nvx/contracts/permissions';
import type { SettingEntry } from '@nvx/contracts/settings-registry';
import { useQuery } from '@tanstack/react-query';
import { CC_KEYS } from '../../claudecode/api';
import { api } from '../../lib/api';
import { useConnection } from '../../lib/connection';
import { queryClient } from '../../lib/query';
import { memoryKeys } from '../../memory/api';
import { listenForHeld } from '../../settings/sync';
import { notify } from '../../state/notify';
import { useSectionSeen } from './context';

export interface HeldBinding {
  read: () => Promise<unknown>;
  write: (value: unknown) => Promise<unknown>;
  /** Other query keys that show the same setting, refreshed after a write. */
  also?: readonly (readonly unknown[])[];
  /** What was being changed, for the line that says it did not save ("How memory learns"). */
  what: string;
}

const claude = (field: keyof ClaudeCodeStatus['settings'], what: string): HeldBinding => ({
  read: () => api.get<ClaudeCodeStatus>('/claude-code/status').then((s) => s.settings[field]),
  write: (value) => api.patch('/claude-code/settings', { [field]: value }),
  also: [CC_KEYS.status],
  what,
});

const policy = (capability: string, what: string): HeldBinding => ({
  read: () =>
    api
      .get<{ policy: Record<string, { allowed_in_private: boolean } | undefined> }>('/privacy/policy')
      .then((r) => r.policy[capability]?.allowed_in_private === true),
  write: (value) => api.put('/privacy/policy', { policy: { [capability]: { allowed_in_private: value } } }),
  also: [['privacy', 'policy']],
  what,
});

/** SK1: one binding per background job; the status (what Automatic picks now) is refreshed with it. */
const jobBinding = (id: string, what: string): HeldBinding => ({
  read: () =>
    api.get<JobsStatus>('/models/jobs').then((s) => s.jobs.find((j) => j.id === id)?.value ?? 'auto'),
  write: (value) => api.put(`/models/jobs/${id}`, { value }),
  also: [['models', 'jobs']],
  what,
});

const JOB_BINDINGS: Record<string, HeldBinding> = Object.fromEntries(
  JOBS.map((j) => [`models.job.${j.id}`, jobBinding(j.id, `The ${j.label.toLowerCase()} model`)]),
);

export const HELD: Readonly<Record<string, HeldBinding>> = {
  ...JOB_BINDINGS,
  'knowledge.memoryLearns': {
    read: () => api.get<MemorySettings>('/memory/settings').then((m) => m.capture),
    write: (capture) => api.put('/memory/settings', { capture }),
    also: [memoryKeys.settings],
    what: 'How memory learns',
  },
  'knowledge.passive': {
    read: () => api.get<MemorySettings>('/memory/settings').then((m) => m.passive !== false),
    write: async (passive) => {
      const now = await api.get<MemorySettings>('/memory/settings');
      return api.put('/memory/settings', { capture: now.capture, passive });
    },
    also: [memoryKeys.settings],
    what: 'What memory notices',
  },
  'knowledge.batch': {
    read: () => api.get<MemorySettings>('/memory/settings').then((m) => m.batch !== false),
    write: async (batch) => {
      const now = await api.get<MemorySettings>('/memory/settings');
      return api.put('/memory/settings', { capture: now.capture, batch });
    },
    also: [memoryKeys.settings],
    what: 'When memory learns',
  },
  'models.claudeInstall': claude('auto_install', 'Installing Claude Code'),
  'models.claudeAutoImport': claude('auto_import', 'Bringing sessions in'),
  'models.claudeJudges': claude('factcheck_judges', 'Fact-check judges'),
  'privacy.claudeTelemetry': claude('claude_telemetry', 'Claude Code’s usage reporting'),
  'models.priceWatch': {
    read: () =>
      api.get<{ openrouter_prices: boolean }>('/models/watch').then((r) => r.openrouter_prices !== false),
    write: (on) => api.put('/models/watch/settings', { openrouter_prices: on }),
    also: [['models', 'watch']],
    what: 'Checking prices',
  },
  'models.creditFirst': {
    read: () => api.get<CreditRouting>('/routing/credit-first').then((r) => r.spend_credit_first),
    write: async (on) => {
      const now = await api.get<CreditRouting>('/routing/credit-first');
      return api.put('/routing/credit-first', { ...now, spend_credit_first: on });
    },
    also: [['routing', 'credit-first']],
    what: 'Spending credit first',
  },
  'models.helperFree': {
    read: () => api.get<DecisionStatus>('/decisions').then((d) => d.settings.free_first),
    write: (free_first) => api.put('/decisions/settings', { free_first }),
    also: [['decisions', 'status']],
    what: 'Free allowances first',
  },
  'knowledge.ocr': {
    read: () => api.get<{ enabled: boolean }>('/knowledge/ocr').then((o) => o.enabled),
    write: async (enabled) => {
      const now = await api.get<{ enabled: boolean; language: string }>('/knowledge/ocr');
      return api.put('/knowledge/ocr', { enabled, language: now.language });
    },
    also: [['knowledge', 'ocr']],
    what: 'Reading scanned pages',
  },
  'privacy.preset': {
    read: () => api.get<{ preset: PermissionPreset }>('/permissions/preset').then((r) => r.preset),
    write: (preset) => api.put('/permissions/preset', { preset }),
    also: [['permissions', 'preset']],
    what: 'How careful agents are',
  },
  'privacy.privateHelper': policy('decisions_off_machine', 'Helper models in private notebooks'),
  'privacy.privatePassive': policy('passive_memory', 'Passive memory in private notebooks'),
  'privacy.privateVerdicts': policy('verdict_cache_global', 'Shared fact-check verdicts'),
  'privacy.privateWeb': policy('factcheck_web', 'Fact-checking on the web in private notebooks'),
  'privacy.privateSignals': policy('signals_shared', 'Sharing what NVX Ancile learns from private notebooks'),
  'privacy.usageStats': {
    read: () => api.get<{ consent: string }>('/telemetry').then((t) => t.consent === 'granted'),
    write: (share) => api.put('/telemetry/consent', { share }),
    also: [['telemetry']],
    what: 'Sharing usage stats',
  },
  'extensions.codingLab': {
    read: () => api.get<{ format_on_edit: boolean }>('/lab/settings').then((l) => l.format_on_edit),
    write: (format_on_edit) => api.put('/lab/settings', { format_on_edit }),
    also: [['lab', 'settings']],
    what: 'Formatting after a run',
  },
  'computer.closeAction': {
    read: () => api.get<{ close: string }>('/system/desktop').then((d) => d.close),
    write: (close) => api.put('/system/desktop', { close }),
    also: [['desktop']],
    what: 'What closing the window does',
  },
  'computer.updateChannel': {
    read: () => api.get<{ channel: string }>('/system/updates').then((u) => u.channel),
    write: (channel) => api.put('/system/updates', { channel }),
    also: [['update-channel']],
    what: 'The update channel',
  },
  'models.effortDefault': {
    read: () => api.get<{ effort: string | null }>('/models/defaults').then((d) => d.effort),
    write: (effort) => api.put('/models/defaults', { effort }),
    also: [['models', 'defaults']],
    what: 'The default effort',
  },
  'models.thinkingDefault': {
    read: () => api.get<{ thinking: boolean }>('/models/defaults').then((d) => d.thinking),
    write: (thinking) => api.put('/models/defaults', { thinking }),
    also: [['models', 'defaults']],
    what: 'Extended thinking',
  },
};

export const heldKey = (id: string) => ['settings', 'held', id] as const;

/** Whether a row's value is held in Core (and so cannot be changed while Core is away). */
export const isHeld = (e: Pick<SettingEntry, 'id' | 'held'>): boolean => e.held && e.id in HELD;

/** Core's `setting.changed` event for a held row: its value is read again, and so are the panels' keys. */
export function refreshHeld(settingId: string): void {
  const binding = HELD[settingId];
  if (!binding) return;
  void queryClient.invalidateQueries({ queryKey: heldKey(settingId) });
  for (const key of binding.also ?? []) void queryClient.invalidateQueries({ queryKey: [...key] });
}

/**
 * Change a held setting through the route it always had. The row shows the new value at once; if Core
 * refuses, it goes back and says so. Core records the change and Undo is in the changes list.
 */
export async function writeHeld(entry: Pick<SettingEntry, 'id'>, value: unknown): Promise<boolean> {
  const binding = HELD[entry.id];
  if (!binding) return false;
  queryClient.setQueryData(heldKey(entry.id), value);
  try {
    await binding.write(value);
    return true;
  } catch {
    notify({
      level: 'error',
      title: `${binding.what} did not change`,
      body: 'Nothing was changed. Check that NVX Ancile is running, then try again.',
    });
    return false;
  } finally {
    void queryClient.invalidateQueries({ queryKey: ['settings', 'changes'] });
    refreshHeld(entry.id);
  }
}

/** The row's value now, and a way to change it. `ready` is false until Core has answered once. */
export function useHeld(entry: Pick<SettingEntry, 'id' | 'held' | 'default'>) {
  const binding = HELD[entry.id];
  const away = useConnection((s) => s.status === 'offline');
  // A folded section asks Core nothing until it is opened.
  const seen = useSectionSeen();
  // The window's one client is passed, so a row needs no provider around it (the gallery, a test).
  const q = useQuery(
    {
      queryKey: heldKey(entry.id),
      queryFn: () => (binding as HeldBinding).read(),
      enabled: entry.held && !!binding && !away && seen,
      staleTime: 30_000,
      retry: false,
    },
    queryClient,
  );
  return {
    value: q.data === undefined ? entry.default : q.data,
    ready: q.data !== undefined,
    failed: q.isError,
    set: (v: unknown) => void writeHeld(entry, v),
  };
}

// From here on, a change made elsewhere (an undo, an agent, another window) refreshes what shows it.
listenForHeld(refreshHeld);
