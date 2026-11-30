/**
 * ------------------------------------------------------------------
 *  Title    |  Wake now: reads, the click, and the words
 *  Ref      |  roadmap CM3, CM2 · contracts/wake.ts · services/core/src/compute/wake.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a thread knows about the sleeping node its model
 *           |  runs on, and what the "Wake now" button says.
 *  How      |  useWakeLine asks Core for the lines of the thread's
 *           |  model (asked again when compute changes, and every 20 s
 *           |  while a wake is in flight). wakeWords turns a line into
 *           |  the button's words; a number Core did not know is left
 *           |  out, never replaced by a guess. wakeNode is the click:
 *           |  nothing in the Cockpit wakes a node any other way.
 * ------------------------------------------------------------------
 */

import type { WakeLine, WakeSettingsBody, WakeSettingsView } from '@nvx/contracts/wake';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { computeKeys, failed, watchOperation } from './data';

export type { WakeLine, WakeSettingsBody, WakeSettingsView };

export const wakeKey = (threadId: string, modelId: string) =>
  [...computeKeys.all, 'wake', threadId, modelId] as const;

/** The sleeping nodes a thread's model runs on. Empty for a model that is not on a node. */
export const useWakeLines = (threadId: string, modelId: string | undefined) =>
  useQuery({
    enabled: !!modelId && modelId.startsWith('node/'),
    queryKey: wakeKey(threadId, modelId ?? ''),
    queryFn: () =>
      api
        .get<{ items: WakeLine[] }>(
          `/compute/wake?thread=${encodeURIComponent(threadId)}&model=${encodeURIComponent(modelId ?? '')}`,
        )
        .then((r) => r.items),
    refetchInterval: (q) => (q.state.data?.some((l) => l.state === 'waking') ? 20_000 : false),
    staleTime: 10_000,
  });

/** "about 2 min" or "about 40 s". */
export function startWords(seconds: number): string {
  if (seconds < 60) return `about ${Math.max(5, Math.round(seconds / 5) * 5)} s`;
  return `about ${Math.round(seconds / 60)} min`;
}

/** "about $0.02", rounded up to a cent, never "$0.00" for a rented node. */
export function costWords(usd: number): string {
  return `about $${Math.max(0.01, usd).toFixed(2)}`;
}

/**
 * The words in the brackets: time from this node's own starts, cost from its rate and idle rule.
 * A machine on your network is free. What Core did not know is not mentioned.
 */
export function wakeWords(line: Pick<WakeLine, 'local' | 'start_s' | 'estimate_usd'>): string {
  const parts: string[] = [];
  if (line.start_s !== null) parts.push(startWords(line.start_s));
  if (line.local) parts.push('free');
  else if (line.estimate_usd !== null) parts.push(`${costWords(line.estimate_usd)} until idle`);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

/** The click. Returns whether the node is now starting. */
export async function wakeNode(
  line: Pick<WakeLine, 'node_id' | 'name'>,
  threadId: string,
  nearCapOk: boolean,
): Promise<boolean> {
  try {
    const r = await api.post<{ operation_id: string }>(`/compute/nodes/${line.node_id}/wake`, {
      thread_id: threadId,
      ...(nearCapOk ? { near_cap_ok: true } : {}),
    });
    watchOperation(r.operation_id);
    return true;
  } catch (error) {
    failed(error, `Waking ${line.name}`);
    return false;
  }
}

export const useWakeSettings = (nodeId: string, enabled = true) =>
  useQuery({
    enabled,
    queryKey: [...computeKeys.all, 'wake-settings', nodeId] as const,
    queryFn: () => api.get<WakeSettingsView>(`/compute/nodes/${nodeId}/wake-settings`),
  });

export async function saveWake(nodeId: string, name: string, body: WakeSettingsBody): Promise<boolean> {
  try {
    await api.put(`/compute/nodes/${nodeId}/wake-settings`, body);
    void queryClient.invalidateQueries({ queryKey: computeKeys.all });
    notify({ level: 'success', title: `Saved wake settings for ${name}` });
    return true;
  } catch (error) {
    failed(error, `Saving wake settings for ${name}`);
    return false;
  }
}
