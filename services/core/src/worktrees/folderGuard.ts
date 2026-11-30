/**
 * ------------------------------------------------------------------
 *  Title    |  Fixed rule: a run with its own copy and the main folder
 *  Ref      |  RP2c items 1 and 2 · permissions/fixed.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two things about a run that works in its own worktree,
 *           |  decided on the real arguments of the call:
 *           |  1. The dedicated tool that reaches the main project
 *           |     folder (`git_in_project_folder`, repos/projectFolder.ts)
 *           |     asks, naming that folder, the run's own copy and the
 *           |     tool it wants to run there. A run alone in its
 *           |     folder has nothing to protect and is not asked (the
 *           |     tool then refuses and names the tool to call).
 *           |  2. A command that installs dependencies, or an edit to
 *           |     a manifest or lockfile, makes the run's linked
 *           |     dependency folder its own before it runs.
 *  How      |  A FixedCheck (permissions/fixed.ts). The ask is
 *           |  critical and never remembered. The second part never
 *           |  objects: it prepares the folder when the call is
 *           |  decided and again before an approved call runs (it
 *           |  is idempotent), so a call that is then refused has
 *           |  cost nothing but a folder of the run's own.
 *  Note     |  No grant, tier or floor is changed; this only makes a
 *           |  call stricter or tidies the run's own folder.
 * ------------------------------------------------------------------
 */

import { logFor } from '../obs/logger';
import type { FloorHit } from '../permissions/auto/floors';
import type { FixedCall, FixedCheck } from '../permissions/fixed';
import type { RepoService } from '../repos/service';
import type { WorktreeService } from './service';

const log = logFor('worktrees');

export class WorktreeFolderGuard implements FixedCheck {
  constructor(
    private readonly service: Pick<WorktreeService, 'folderOfRun' | 'copyOfFolder' | 'unshareFor'>,
    private readonly repos: Pick<RepoService, 'resolve'>,
  ) {}

  async evaluate(call: FixedCall): Promise<FloorHit | null> {
    if (!call.runId) return null;
    const args = call.args && typeof call.args === 'object' ? (call.args as Record<string, unknown>) : {};
    if (call.action === 'git.project_folder') {
      const own = await this.service.folderOfRun(call.runId).catch(() => null);
      return own ? this.mainFolder(call, args, own) : null;
    }
    // Never objects: it prepares the run's own folder, and a failure to do so is logged, not raised.
    await this.service
      .unshareFor(call.runId, call)
      .catch((err: unknown) =>
        log.warn(
          { run_id: call.runId, err: String(err).slice(0, 200) },
          'a dependency folder could not be made the run’s own',
        ),
      );
    return null;
  }

  private async mainFolder(
    call: FixedCall,
    args: Record<string, unknown>,
    own: string,
  ): Promise<FloorHit | null> {
    let main: string;
    try {
      main = (
        await this.repos.resolve(args.repo, {
          threadId: call.scope.threadId ?? null,
          notebookId: call.scope.notebookId ?? null,
        })
      ).root;
    } catch {
      return null;
    }
    // Only when this run's own copy is of that repository.
    if (!(await this.service.copyOfFolder(own, main))) return null;
    return {
      verdict: 'ask',
      rule: 'worktree.project_folder',
      reason: `This run has its own copy of the project, in ${own}. It is asking to run ${typeof args.tool === 'string' ? args.tool : 'a git tool'} on your main project folder, ${main}, instead.`,
    };
  }
}
