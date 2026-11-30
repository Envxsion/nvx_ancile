/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: tonight's fixes, built outside main.ts
 *  Ref      |  QF15b, QF15c
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the small factories main.ts calls for the project
 *           |  folder (file tools, the terminal), the task-state notes
 *           |  of a turn, and an automation's Test run preview, so
 *           |  main.ts stays small.
 *  How      |  Each factory takes what main.ts already holds and
 *           |  returns the hook the conductor, the tool registry or
 *           |  the automations module expects (the same pattern as
 *           |  `prefApplier` in efficiency/retro.ts).
 *  Note     |  Moved out of main.ts unchanged. The preview is read
 *           |  only: no grant is used, nothing is recorded, nobody is
 *           |  asked.
 * ------------------------------------------------------------------
 */

import type { GateAsk } from '../automations/actionJobs';
import type { ConductorDeps } from '../conductor/pipeline';
import type { ProjectFolders } from '../notebooks/folder';
import { type DecideDeps, decide as decidePermission, refusalForModel } from '../permissions/decide';
import { isOwnNoteAppend } from '../permissions/ownNote';
import { type ProjectFolder, posixOf } from '../permissions/project';
import { mergeLinked } from '../reach/finder';
import { personMessage } from '../reach/hooks';
import type { TurnWork } from '../taskstate/work';

/** QF15b: file tools and the terminal work in the notebook's project folder when it has a usable one. */
export function projectFolderFor(
  folders: () => ProjectFolders,
): (notebookId: string) => Promise<ProjectFolder | null> {
  return async (notebookId) => {
    const f = await folders()
      .resolveProjectFolder({ notebookId })
      .catch(() => null);
    if (f?.state !== 'ready') return null;
    const own = { dir: f.path, roots: f.reach === 'limited' ? f.allowed_inside : [f.path] };
    // RP2b: the folders linked beside it are more roots (read only ones are marked, so the gate asks for a change).
    return mergeLinked(
      own,
      (await folders()
        .linkedFor?.(notebookId)
        .catch(() => [])) ?? [],
    );
  };
}

/**
 * QF15e: the gate of an engine that runs in a folder (Claude Code, the native engines) reads that folder as its
 * root already. When the folder is the notebook's project folder, the gate also needs the folder's reach, so a
 * limited folder's excluded parts stay out of every tier. A notebook whose project folder is elsewhere gets none.
 */
export function projectAt(
  folders: () => ProjectFolders,
  root: string,
): NonNullable<ConductorDeps['projectFolder']> {
  const find = projectFolderFor(folders);
  return async (notebookId) => {
    const p = await find(notebookId);
    // The engine's folder is the project folder or inside it (a root at project/excluded is still checked).
    const r = posixOf(root).toLowerCase();
    const d = posixOf(p?.dir ?? '').toLowerCase();
    return p && (r === d || r.startsWith(`${d}/`)) ? p : null;
  };
}

/** QF15c: the plan, decisions, next step and files fill in as the work happens, with no model call. */
export function taskWorkHooks(turnWork: TurnWork): NonNullable<ConductorDeps['taskWork']> {
  return {
    answered: (a) => {
      // RP2b: the words the person typed (and only those: a turn nobody typed has none) can name a folder.
      personMessage.heard({
        notebookId: a.notebookId ?? '',
        threadId: a.threadId ?? '',
        runId: a.runId,
        text: a.userText,
      });
      return turnWork.afterAnswer(a);
    },
    toolSettled: (a) => turnWork.toolSettled(a),
  };
}

/**
 * QF15b: Test run asks permissions/decide the question the real run will ask, read only (no grant is used,
 * nothing is recorded, nobody is asked).
 */
export function testRunPreview(
  workspaceId: string,
  deps: DecideDeps,
): (a: GateAsk) => Promise<{ outcome: 'allow' | 'ask' | 'deny'; reason?: string }> {
  return async (a) => {
    // QF15e: the one thing an automation may do without asking, so the preview says the same as the run.
    const call = {
      principal: `automation:${a.automationId}`,
      action: a.action,
      resource: a.resource,
      tool: a.tool,
      automation: true,
      scope: { notebookId: a.notebookId },
      args: a.args,
      ownNotebookId: a.ownNotebookId ?? null,
    };
    const d = await decidePermission(
      {
        principal: `automation:${a.automationId}`,
        action: a.action,
        resource: a.resource,
        toolTier: 'gated',
        destructive: a.destructive,
        scope: { notebookId: a.notebookId, workspaceId },
        automation: true,
        args: a.args,
      },
      deps,
    );
    if (d.outcome === 'ask' && isOwnNoteAppend(call)) return { outcome: 'allow' };
    return d.outcome === 'deny' ? { outcome: 'deny', reason: refusalForModel(d) } : { outcome: d.outcome };
  };
}
