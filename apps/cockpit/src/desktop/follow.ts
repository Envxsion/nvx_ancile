/**
 * ------------------------------------------------------------------
 *  Title    |  Follow a checkout: what the Cockpit asks Core, and the words
 *  Ref      |  BA1 · contracts/follow.ts · docs/desktop.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The desktop app can run a local nvx_ancile checkout
 *           |  instead of its installed code. The setting is saved in
 *           |  Core (a file the shell reads at its next start), and
 *           |  the shell reports what it did at the last one. This is
 *           |  that conversation and the plain words for it.
 *  How      |  One query (GET /system/desktop/follow), one save (PUT)
 *           |  and the shell's own command (follow.restart, through
 *           |  desktop/api.ts). `pendingOf` says what a restart would
 *           |  change, so the button says what happens; `rebuiltLine`
 *           |  says what the last start rebuilt. Nothing here does
 *           |  anything in a browser tab: the query is off unless the
 *           |  shell set window.__NVX_DESKTOP__.
 *  Note     |  Quiet by default (QU1): nothing is said while the
 *           |  setting is off and nothing was reported.
 * ------------------------------------------------------------------
 */

import type { FollowPatch, FollowState, FollowStatus, FollowStep } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { isDesktop } from '../lib/runtime';

export const followKeys = { state: ['desktop-follow'] as const };

export function useFollow() {
  return useQuery({
    queryKey: followKeys.state,
    queryFn: () => api.get<FollowState>('/system/desktop/follow'),
    enabled: isDesktop(),
    // The shell writes what it did once, at start: a short wait keeps the status bar and the setting in step.
    staleTime: 10_000,
  });
}

export async function saveFollow(patch: FollowPatch): Promise<FollowState> {
  const next = await api.put<FollowState>('/system/desktop/follow', patch);
  queryClient.setQueryData(followKeys.state, next);
  return next;
}

/**
 * What a restart would change: start following (saved on, never tried), stop (saved off, still running), take
 * the latest (saved on and already tried: running, or could not be used and fixed since), or nothing (off and
 * not running).
 */
export type Pending = 'none' | 'start' | 'stop' | 'again';

export function pendingOf(
  state: Pick<FollowState, 'enabled'> & { status: Pick<FollowStatus, 'mode'> | null },
): Pending {
  const mode = state.status?.mode ?? 'off';
  if (state.enabled) return mode === 'off' ? 'start' : 'again';
  return mode === 'following' ? 'stop' : 'none';
}

/** The button that restarts the app, saying what the restart does. Null when there is nothing to restart for. */
export function restartWords(p: Pending): string | null {
  switch (p) {
    case 'start':
      return 'Restart to follow the checkout';
    case 'stop':
      return 'Restart on the installed version';
    case 'again':
      return 'Restart on the latest checkout';
    case 'none':
      return null;
  }
}

/** "the Cockpit (41 s) and Core (12 s)" for the steps that were rebuilt; null when none was. */
export function rebuiltLine(steps: readonly FollowStep[]): string | null {
  const built = steps.filter((s) => s.state === 'built');
  if (built.length === 0) return null;
  const words = built.map((s) => (s.seconds === null ? s.name : `${s.name} (${s.seconds} s)`));
  const joined =
    words.length === 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
  return `Rebuilt ${joined}.`;
}

/** The one line that says where the running code comes from, or null while it is the installed one. */
export function runningLine(
  status: Pick<FollowStatus, 'mode' | 'branch' | 'hash'> | null | undefined,
): string | null {
  if (status?.mode !== 'following' || !status.branch || !status.hash) return null;
  return `Running ${status.branch} at ${status.hash}.`;
}

/** Said once while following: nothing from nvx.sh is offered over a build that is not a release. */
export const UPDATES_PAUSED = 'Updates from nvx.sh are paused while this is on.';
