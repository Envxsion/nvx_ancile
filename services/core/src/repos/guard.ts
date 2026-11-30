/**
 * ------------------------------------------------------------------
 *  Title    |  Fixed rules for outward repository actions
 *  Ref      |  DESIGN.md §5.3, §17 · CT1 · docs/permissions.md
 *           |  (Repositories for agents)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Pushing, opening or merging a pull request, starting
 *           |  a workflow and re-running one reach other people. An
 *           |  agent says why, and a few things are checked before
 *           |  the person is even asked: a force push to the main
 *           |  branch never happens, a second pull request for a
 *           |  branch is not opened, a pull request with failing
 *           |  checks is not merged.
 *  How      |  A FixedCheck (permissions/fixed.ts) over the real
 *           |  arguments and the repository itself. A block refuses
 *           |  in every preset; an ask asks every time, critical, and
 *           |  is never remembered. If GitHub cannot be asked, the
 *           |  call asks rather than passes.
 * ------------------------------------------------------------------
 */

import type { FloorHit } from '../permissions/auto/floors';
import type { FixedCall, FixedCheck } from '../permissions/fixed';
import { reasonProblem } from '../permissions/reason';
import type { ToolScope } from '../tools/registry';
import type { GitHubClient } from './github';
import { describeFindings } from './prepush';
import type { RepoService } from './service';

/** The actions that reach outside this computer and so need a reason. */
export const OUTWARD_ACTIONS = new Set([
  'git.push',
  'git.push_force',
  'github.pr_create',
  'github.pr_merge',
  'github.workflow_dispatch',
  'github.run_rerun',
]);

/** Branches that others build on: no force push, and a plain push asks. */
const SHARED_BRANCH = /^(main|master|trunk|production|prod|release(\/.*)?)$/i;

const block = (rule: string, reason: string): FloorHit => ({ verdict: 'block', rule, reason });
const ask = (rule: string, reason: string): FloorHit => ({ verdict: 'ask', rule, reason });

export class RepoGuard implements FixedCheck {
  constructor(
    private readonly repos: Pick<RepoService, 'resolve' | 'status' | 'nameOf'> &
      Partial<Pick<RepoService, 'pushCheck'>>,
    private readonly github: Pick<GitHubClient, 'prs' | 'pr'>,
  ) {}

  async evaluate(call: FixedCall): Promise<FloorHit | null> {
    if (!OUTWARD_ACTIONS.has(call.action)) return null;
    const args = call.args && typeof call.args === 'object' ? (call.args as Record<string, unknown>) : {};
    const asks: FloorHit[] = [];
    const problem = reasonProblem(args.reason);
    if (problem)
      asks.push(
        ask('repo.reason', `${problem}. Check why it wants to ${verb(call.action)} before you allow it.`),
      );

    const scope: ToolScope = {
      threadId: call.scope.threadId ?? null,
      notebookId: call.scope.notebookId ?? null,
    };
    let id: string;
    let branch: string | null = null;
    let slug: { owner: string; repo: string } | null = null;
    try {
      id = (await this.repos.resolve(args.repo, scope)).id;
      const s = await this.repos.status(id);
      branch = s.branch;
      slug = (s.github as { owner: string; repo: string } | null) ?? null;
    } catch {
      // The tool itself will say which repository could not be found; the rules below need it.
      return asks[0] ?? null;
    }

    if (call.action === 'git.push_force' && branch && SHARED_BRANCH.test(branch))
      return block(
        'repo.force_shared_branch',
        `A force push to ${branch} would overwrite what other people build on, so it is never done by an agent. Push to a branch of its own and open a pull request.`,
      );
    if (call.action === 'git.push' && branch && SHARED_BRANCH.test(branch))
      asks.push(
        ask(
          'repo.push_shared_branch',
          `It pushes straight to ${branch}, which others build on. A pull request is the usual way.`,
        ),
      );

    // RP1a: what the commits to push hold. A secret or a file over 50 MB asks, with the findings; a check that
    // cannot be made asks too, rather than letting a push through unread.
    if ((call.action === 'git.push' || call.action === 'git.push_force') && this.repos.pushCheck) {
      try {
        const check = await this.repos.pushCheck(id);
        if (check.findings.length)
          asks.push(
            ask(
              'repo.push_findings',
              `The commits to push hold ${check.findings.length === 1 ? 'something' : `${check.findings.length} things`} to look at first: ${describeFindings(check.findings)}.`,
            ),
          );
      } catch {
        asks.push(
          ask('repo.push_unchecked', 'The commits to push could not be checked for secrets and large files.'),
        );
      }
    }

    if (call.action === 'github.pr_create' && slug && branch) {
      try {
        const open = await this.github.prs(slug, { state: 'open' });
        const mine = open.find((p) => p.head === branch);
        if (mine)
          return block(
            'repo.pr_exists',
            `Pull request #${mine.number} is already open for ${branch} ("${mine.title.slice(0, 80)}"). Push to ${branch} to update it instead of opening another.`,
          );
      } catch {
        asks.push(
          ask(
            'repo.pr_unchecked',
            'GitHub could not be asked whether a pull request is already open for this branch.',
          ),
        );
      }
    }

    if (call.action === 'github.pr_merge' && slug) {
      const n = Number(args.number);
      try {
        const pr = await this.github.pr(slug, n);
        if (pr.draft)
          return block(
            'repo.pr_draft',
            `Pull request #${n} is a draft, so it is not merged. Mark it ready for review first.`,
          );
        if (pr.checks === 'failing')
          return block(
            'repo.checks_failing',
            `Pull request #${n} has failing checks, so it is not merged. Fix them, or ask the person to merge it.`,
          );
        if (pr.checks === 'pending')
          asks.push(ask('repo.checks_pending', `Pull request #${n} still has checks running.`));
      } catch {
        asks.push(ask('repo.pr_unchecked', `GitHub could not be asked about pull request #${n}'s checks.`));
      }
    }

    const first = asks[0];
    return first ? { ...first, reason: asks.map((a) => a.reason).join(' ') } : null;
  }
}

function verb(action: string): string {
  switch (action) {
    case 'git.push':
    case 'git.push_force':
      return 'push';
    case 'github.pr_create':
      return 'open a pull request';
    case 'github.pr_merge':
      return 'merge a pull request';
    case 'github.workflow_dispatch':
      return 'start a workflow';
    default:
      return 're-run a workflow';
  }
}
