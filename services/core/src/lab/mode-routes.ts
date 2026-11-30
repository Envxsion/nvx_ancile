/**
 * ------------------------------------------------------------------
 *  Title    |  The Plan and Build switch: routes
 *  Ref      |  ROADMAP LB4 · docs/lab.md (Plan and Build)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  GET and PUT /threads/:id/lab-mode: read and set the
 *           |  thread's mode, and say when a change takes effect.
 *  How      |  The mode is a thread setting (`lab_mode`). While a run
 *           |  is working in the thread the change applies from the
 *           |  next step (the bridge reads it at each ask), and the
 *           |  run gets a warning line saying so. On a Claude Code
 *           |  thread Plan is Claude Code's own plan mode: the live
 *           |  session is told (claudecode/plan-mode.ts) and a session
 *           |  that opens later starts in it.
 *  Note     |  Setting a mode never writes a grant or a permission
 *           |  value: it narrows what the gate allows, for the thread.
 * ------------------------------------------------------------------
 */

import { type LabMode, LabModeRequest, type LabModeState } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { notFound } from '../obs/errors';
import { logFor } from '../obs/logger';
import type { RunStore } from '../runs/engine';
import type { RunEventLog } from '../runs/events';
import type { ThreadRecord, ThreadRepo } from '../threads/repo';

const log = logFor('lab');

export interface LabModeDeps {
  repo: ThreadRepo;
  runs: Pick<RunStore, 'activeForThread'>;
  events: Pick<RunEventLog, 'append'>;
  /** A Claude Code thread: put the live session in or out of Claude Code's own plan mode. Null: nothing is open. */
  claudePlan?: { set(threadId: string, plan: boolean): Promise<string | null> };
  workspaceId?: string;
  /** Is this thread linked to a repository? (A coding thread shows the switch even before its first lab run.) */
  coding?: (t: ThreadRecord) => Promise<boolean>;
}

const isClaudeCode = (t: ThreadRecord) => !!t.settings.claude_code;

/** The sentence the composer shows for a mode, where the thread is, and whether a run is working. */
export function modeWords(a: { mode: LabMode; claudeCode: boolean; running: boolean }): string {
  const when = a.running ? ' applies from the next step; the step in progress keeps the old mode' : '';
  if (a.claudeCode)
    return a.mode === 'plan'
      ? `Plan is Claude Code's own plan mode: it reads and plans, and edits only after you approve its plan${a.running ? ' (from its next step)' : ''}.`
      : `Build: Claude Code works as it did, asking where its settings and your permissions say${a.running ? ' (from its next step)' : ''}.`;
  if (a.mode === 'plan')
    return a.running ? `Plan${when}.` : 'Plan: reads run, and every edit and command asks.';
  return a.running
    ? `Build${when}.`
    : "Build: edits and commands follow this notebook's permissions, as they always did.";
}

export function labModeRoutes(deps: LabModeDeps) {
  const r = new Hono<AppEnv>();

  const threadOf = async (id: string) => {
    const t = await deps.repo.getThread(id);
    if (!t || (deps.workspaceId && t.workspace_id !== deps.workspaceId)) throw notFound('That thread');
    return t;
  };

  const stateOf = async (t: ThreadRecord, changed: boolean, planSet = true): Promise<LabModeState> => {
    const mode: LabMode = (t.settings as { lab_mode?: string }).lab_mode === 'plan' ? 'plan' : 'build';
    const running = (await deps.runs.activeForThread(t.id)).length > 0;
    const claudeCode = isClaudeCode(t);
    const applies: LabModeState['applies'] = !planSet ? 'next_run' : running && changed ? 'next_step' : 'now';
    const coding =
      claudeCode || !!(t.settings as { lab_session?: string }).lab_session || !!(await deps.coding?.(t));
    return {
      mode,
      engine: claudeCode ? 'claude_code' : 'lab',
      running,
      coding,
      applies,
      says: modeWords({ mode, claudeCode, running: running && changed }),
    };
  };

  r.get('/threads/:id/lab-mode', async (c) =>
    c.json(await stateOf(await threadOf(c.req.param('id')), false)),
  );

  r.put('/threads/:id/lab-mode', async (c) => {
    const t = await threadOf(c.req.param('id'));
    const { mode } = await body(c, LabModeRequest);
    await deps.repo.patchThread(t.id, { settings: { lab_mode: mode } as never });
    let planSet = true;
    if (isClaudeCode(t) && deps.claudePlan)
      planSet = await deps.claudePlan
        .set(t.id, mode === 'plan')
        .then(() => true)
        .catch((err: unknown) => {
          // The choice is kept; a session that opens later starts in it.
          log.warn({ err: (err as Error).message, thread: t.id }, 'Claude Code was not told the mode now');
          return false;
        });
    const fresh = (await deps.repo.getThread(t.id)) ?? t;
    const state = await stateOf(fresh, true, planSet);
    if (state.running)
      for (const run of await deps.runs.activeForThread(t.id))
        await deps.events
          .append(run.id, { type: 'warning', code: 'lab.mode_changed', message: state.says })
          .catch(() => undefined);
    return c.json(state);
  });

  return r;
}
