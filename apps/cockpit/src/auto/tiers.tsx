/**
 * ------------------------------------------------------------------
 *  Title    |  Autonomy tiers in the thread and the scope editor
 *  Ref      |  spec R1 §2 · packages/contracts/src/
 *           |  autonomy.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The thread says which tier it runs under, quietly, and
 *           |  why on hover ("Auto, set for this notebook"). The
 *           |  notebook's and thread's scope editors set their own tier
 *           |  (Inherit first).
 *  How      |  GET /permissions/autonomy for the thread (the resolver,
 *           |  with the private notebook rule); PUT /permissions/
 *           |  autonomy/{notebooks|threads}/:id to set or clear (null).
 *           |  A change is the person's (the paired browser); Core
 *           |  refuses a script with the key.
 *  Note     |  QU1: the chip shows only when the thread is not on
 *           |  Balanced for everywhere (the default says nothing new).
 *           |  It reuses the scope chip's look: no new material.
 * ------------------------------------------------------------------
 */

import { Segmented } from '@nvx/aperture';
import { AUTONOMY_WORDS, AutonomyResolution, AutonomySettings, type AutonomyTier } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { Icon } from '../ui/Icon';
import { Tip } from '../ui/primitives';

export const AUTONOMY_KEY = ['permissions', 'autonomy'] as const;

const ThreadTier = AutonomyResolution.extend({ private: z.boolean() });

/** The tier a thread runs under, and the scope that decided it. */
export function useThreadTier(threadId: string | null) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: [...AUTONOMY_KEY, 'thread', threadId],
    // What Core answers is read, not trusted: an older Core that says something else shows nothing.
    queryFn: async () =>
      ThreadTier.parse(
        await api.get<unknown>(`/permissions/autonomy?thread_id=${encodeURIComponent(threadId ?? '')}`),
      ),
    enabled: !!threadId && !demo,
    staleTime: 30_000,
  });
}

/** Every tier setting (Settings, and the scope editors' current value). */
export function useAutonomySettings() {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: [...AUTONOMY_KEY, 'settings'],
    queryFn: async () => AutonomySettings.parse(await api.get<unknown>('/permissions/autonomy/settings')),
    enabled: !demo,
    staleTime: 30_000,
  });
}

/** Set or clear (null) the tier for every private notebook, a notebook or a thread. */
export function useSetTier() {
  return useMutation({
    mutationFn: (v: { scope: 'private' | 'notebooks' | 'threads'; id?: string; tier: AutonomyTier | null }) =>
      api.put<AutonomySettings>(
        v.scope === 'private'
          ? '/permissions/autonomy/private'
          : `/permissions/autonomy/${v.scope}/${encodeURIComponent(v.id ?? '')}`,
        { tier: v.tier },
      ),
    onSuccess: (s, v) => {
      queryClient.setQueryData([...AUTONOMY_KEY, 'settings'], s);
      void queryClient.invalidateQueries({ queryKey: [...AUTONOMY_KEY, 'thread'] });
      notify({
        level: 'success',
        title: v.tier ? `${AUTONOMY_WORDS[v.tier].name} is on here` : 'This follows the wider setting again',
        body: v.tier ? AUTONOMY_WORDS[v.tier].line : 'The narrowest setting that is set decides.',
      });
    },
    onError: () =>
      notify({ level: 'error', title: 'The tier did not change', body: 'Nothing was changed. Try again.' }),
  });
}

/** Words for the chip and its hover. */
export function tierWords(r: AutonomyResolution): { label: string; tip: string } {
  return { label: AUTONOMY_WORDS[r.tier].name, tip: `${r.reason}. ${AUTONOMY_WORDS[r.tier].line}` };
}

/** Is there anything to say? Balanced for everywhere is the default and says nothing (QU1). */
export const tierWorthShowing = (r: AutonomyResolution | undefined): r is AutonomyResolution =>
  !!r && !(r.tier === 'balanced' && r.scope === 'global');

/** The thread's tier, drawn from what was read (the stories draw this on its own). */
export function TierChipView({ tier, onOpen }: { tier: AutonomyResolution; onOpen?: () => void }) {
  const w = tierWords(tier);
  return (
    <Tip label={w.tip}>
      <button
        type="button"
        className="scope-chip"
        data-tier={tier.tier}
        onClick={onOpen}
        aria-label={`Tier: ${w.tip}`}
      >
        <Icon name={tier.tier === 'auto' ? 'check' : 'shield'} size={11} />
        {w.label}
      </button>
    </Tip>
  );
}

/** In the thread's header beside the scope chip: its tier, only when it says something. */
export function TierChip({ threadId, onOpen }: { threadId: string; onOpen?: () => void }) {
  const tier = useThreadTier(threadId).data;
  if (!tierWorthShowing(tier)) return null;
  return <TierChipView tier={tier} {...(onOpen && { onOpen })} />;
}

type Pick4 = 'inherit' | AutonomyTier;

const OPTIONS: { value: Pick4; label: string }[] = [
  { value: 'inherit', label: 'Inherit' },
  { value: 'manual', label: 'Manual' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'auto', label: 'Auto' },
];

/** The tier field, from what was read (the stories draw this on its own). */
export function TierFieldView({
  level,
  value,
  saving,
  onChange,
}: {
  level: 'notebook' | 'thread';
  value: AutonomyTier | null;
  saving?: boolean;
  onChange: (next: AutonomyTier | null) => void;
}) {
  const current: Pick4 = value ?? 'inherit';
  return (
    <fieldset className="scope-ed__group" disabled={saving}>
      <legend>Tier</legend>
      <Segmented<Pick4>
        label={
          level === 'thread'
            ? 'How much agents do on their own in this thread'
            : 'How much agents do on their own in this notebook'
        }
        size="sm"
        value={current}
        onChange={(next) => next !== current && onChange(next === 'inherit' ? null : next)}
        options={OPTIONS}
      />
      <span className="field__hint">
        {value
          ? AUTONOMY_WORDS[value].line
          : level === 'thread'
            ? 'Follows the notebook, or the setting for everywhere.'
            : 'Follows the setting for every private notebook, or for everywhere.'}
      </span>
    </fieldset>
  );
}

/** In the scope editor: this notebook's or thread's own tier. Saved at once, with its own toast. */
export function TierField({ level, id }: { level: 'notebook' | 'thread'; id: string }) {
  const settings = useAutonomySettings();
  const set = useSetTier();
  if (!settings.data) return null;
  const value = (level === 'thread' ? settings.data.threads[id] : settings.data.notebooks[id]) ?? null;
  return (
    <TierFieldView
      level={level}
      value={set.isPending ? (set.variables?.tier ?? null) : value}
      saving={set.isPending}
      onChange={(tier) => set.mutate({ scope: level === 'thread' ? 'threads' : 'notebooks', id, tier })}
    />
  );
}
