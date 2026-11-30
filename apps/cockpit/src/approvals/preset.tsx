/**
 * ------------------------------------------------------------------
 *  Title    |  Permission preset
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Which preset is on (Careful, Balanced, Hands-off), and
 *           |  a compact picker to change it after setup.
 *  How      |  GET/PUT /permissions/preset. Core reloads the policies
 *           |  at once; the approval dialog reads it to offer only the
 *           |  scopes the preset allows (Careful: thread at most).
 *  Note     |  The words match docs/permissions.md and Setup.
 * ------------------------------------------------------------------
 */

import { Segmented } from '@nvx/aperture';
import type { PermissionPreset } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { LoadFailed } from '../ui/LoadFailed';
import { Skeleton } from '../ui/primitives';

const KEY = ['permissions', 'preset'] as const;

// R1: the presets are the autonomy tiers now (careful = Manual). Hands-off folded into Auto; its old
// id still reads, with Auto's words, and is no longer offered.
export const PRESET_WORDS: Record<PermissionPreset, { name: string; line: string }> = {
  careful: {
    name: 'Manual',
    line: 'Everything beyond reading asks or is proposed first, and an answer covers that one call.',
  },
  balanced: {
    name: 'Balanced',
    line: 'Reading is free. Writing asks until you remember an answer or allow similar steps. Deleting, sending and spending always ask.',
  },
  hands_off: {
    name: 'Auto',
    line: 'A reviewer decides each step. Spending, sending outside and deleting for good still ask.',
  },
  auto: {
    name: 'Auto',
    line: 'A reviewer decides each step. Spending, sending outside and deleting for good still ask.',
  },
};

/** The presets offered: the three tiers. */
const OFFERED: PermissionPreset[] = ['careful', 'balanced', 'auto'];

export function usePermissionPreset() {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: KEY,
    queryFn: () => api.get<{ preset: PermissionPreset }>('/permissions/preset').then((r) => r.preset),
    enabled: !demo,
    staleTime: 60_000,
  });
}

/** One row: the three presets and what the chosen one means. */
export function PresetPicker() {
  const preset = usePermissionPreset();
  const change = useMutation({
    mutationFn: (next: PermissionPreset) =>
      api.put<{ preset: PermissionPreset }>('/permissions/preset', { preset: next }),
    onSuccess: (r) => {
      queryClient.setQueryData(KEY, r.preset);
      notify({
        level: 'success',
        title: `${PRESET_WORDS[r.preset].name} is on`,
        body: PRESET_WORDS[r.preset].line,
      });
    },
    onError: () =>
      notify({ level: 'error', title: 'The preset did not change', body: 'Nothing was changed. Try again.' }),
  });
  const raw = change.isPending ? change.variables : (preset.data ?? 'balanced');
  const value: PermissionPreset = raw === 'hands_off' ? 'auto' : raw;
  // Until Core says which preset is on, "Balanced" would be a guess shown as fact. (Demo data
  // never asks, isLoading stays false, and the sample shows Balanced.)
  if (preset.isLoading)
    return (
      <section className="preset-pick" aria-label="Permission preset">
        <Skeleton lines={2} label="Loading the permission preset" />
      </section>
    );
  if (preset.isError && preset.data === undefined)
    return (
      <section className="preset-pick" aria-label="Permission preset">
        <LoadFailed
          compact
          error={preset.error}
          what="The permission preset"
          onRetry={() => preset.refetch()}
        />
      </section>
    );
  return (
    <section className="preset-pick" aria-label="Permission preset">
      <Segmented<PermissionPreset>
        label="Permission preset"
        size="sm"
        value={value}
        onChange={(next) => next !== value && change.mutate(next)}
        options={OFFERED.map((id) => ({
          value: id,
          label: PRESET_WORDS[id].name,
        }))}
      />
      <p className="mute preset-pick__line">{PRESET_WORDS[value].line}</p>
    </section>
  );
}
