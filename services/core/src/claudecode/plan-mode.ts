/**
 * ------------------------------------------------------------------
 *  Title    |  Claude Code: Plan on a thread is its own plan mode
 *  Ref      |  ROADMAP LB4 · docs/claude-code.md · docs/lab.md (Plan and Build)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The Plan and Build switch is on every coding thread.
 *           |  On a Claude Code thread Plan is not NVX Ancile's own
 *           |  narrowing: it is Claude Code's public "plan" permission
 *           |  mode (it reads and plans, and edits only after its plan
 *           |  is approved), and Build is its "default" mode. Every
 *           |  tool call Claude Code still makes goes through the gate
 *           |  as before.
 *  How      |  The thread's `lab_mode` setting is the one record. A
 *           |  session opens in the mode the thread is in (live.ts
 *           |  asks openMode), and a switch while a session is open is
 *           |  one `set_permission_mode` control call (applyPlan).
 *           |  With no session open nothing is called: the next open
 *           |  reads the setting.
 *  Note     |  Never writes a grant or a permission value.
 * ------------------------------------------------------------------
 */

import type { ThreadRepo } from '../threads/repo';
import type { LiveBridge } from './bridge-protocol';

export type CcMode = 'plan' | 'default';

/** The mode a session opens in: the thread's Plan or Build. */
export async function openMode(threads: Pick<ThreadRepo, 'getThread'>, threadId: string): Promise<CcMode> {
  const t = await threads.getThread(threadId).catch(() => undefined);
  return (t?.settings as { lab_mode?: string } | undefined)?.lab_mode === 'plan' ? 'plan' : 'default';
}

/**
 * Put an open session in or out of plan mode. Returns the mode it is in now, or null when no session is open
 * (the next one opens in the thread's mode). A session already in that mode is not called again.
 */
export async function applyPlan(
  bridge: Pick<LiveBridge, 'control'>,
  live: { handle: string | null; permissionMode: string | null } | undefined,
  plan: boolean,
): Promise<CcMode | null> {
  const mode: CcMode = plan ? 'plan' : 'default';
  if (!live?.handle) return null;
  if (live.permissionMode !== mode) {
    await bridge.control(live.handle, 'set_permission_mode', { mode });
    live.permissionMode = mode;
  }
  return mode;
}
