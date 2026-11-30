/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the repository workspace
 *  Ref      |  RP1a · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The Repo panel's new states: the one Sync button at
 *           |  each step, a branch that cannot sync, a force push
 *           |  that is offered, switching with changes, changes left
 *           |  behind, a merge with its conflicts listed, a merge
 *           |  stopped half way, the check before a push, comparing
 *           |  branches, parts and lines of a file, and who made a
 *           |  commit with Undo on the top one.
 *  How      |  A stand-in Core answers the calls the panel makes (the
 *           |  same paths services/core/src/repos serves); each state
 *           |  is the component with its dialog open where it has one.
 * ------------------------------------------------------------------
 */

import type { FileHunks, MergePreview, RepoStatus } from '@nvx/contracts';
import { coreError, quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { BranchBar, SwitchChoice } from './BranchBar';
import { CommitLog } from './CommitLog';
import { CompareDialog } from './CompareDialog';
import { HunkPicker } from './HunkPicker';
import { MergeDialog } from './MergeDialog';
import { OperationNote } from './RepoPanel';
import { PushFindings, useRepoRun } from './run';

const ID = 'repo_story';
const noop = () => undefined;
const stage = { fill: true, at: ['tl'] } as const;

const status = (over: Partial<RepoStatus> = {}): RepoStatus => ({
  branch: 'main',
  head: 'abc1234',
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  files: [],
  operation: null,
  remotes: [{ name: 'origin', url: 'https://example.test/team/app.git' }],
  github: null,
  checked_at: '2026-11-22T00:00:00.000Z',
  ...over,
});

const sync = (over: Record<string, unknown> = {}) => ({
  action: 'fetch',
  label: 'Fetch',
  detail: 'Up to date with origin/main. Look for new commits on the remote.',
  ahead: 0,
  behind: 0,
  merge_pull: false,
  disabled_reason: null,
  force: {
    available: false,
    reason: 'Force push is only offered after NVX Ancile has rewritten this branch.',
  },
  last_fetched: null,
  ...over,
});

const branches = {
  items: [
    { name: 'main', current: true, upstream: 'origin/main', remote: false },
    { name: 'feature/login-fix', current: false, upstream: null, remote: false },
    { name: 'origin/release/1.2', current: false, upstream: null, remote: true },
  ],
};

function Bar({ s = status() }: { s?: RepoStatus }) {
  const { busy, run, dialog } = useRepoRun(ID);
  return (
    <div className="repo">
      <BranchBar repoId={ID} status={s} busy={busy} run={run} />
      {dialog}
    </div>
  );
}

function bar(c: StoryCtx, reply: unknown, s: RepoStatus = status(), code = 200) {
  quietCore(c);
  c.api('GET', `/repos/${ID}/sync`, reply, code);
  c.api('GET', `/repos/${ID}/branches`, branches);
  c.api('GET', `/repos/${ID}/stashes`, { items: [] });
  return <Bar s={s} />;
}

const preview = (over: Partial<MergePreview> = {}): MergePreview => ({
  branch: 'feature/login-fix',
  into: 'main',
  supported: true,
  message: null,
  git_version: '2.50.0',
  state: 'clean',
  conflicts: [],
  commits: 3,
  ...over,
});

function merge(c: StoryCtx, p: MergePreview) {
  quietCore(c);
  c.api('GET', `/repos/${ID}/branches`, branches);
  c.api('GET', `/repos/${ID}/merge-preview`, p);
  return <MergeDialog repoId={ID} current="main" open busy={null} run={async () => null} onClose={noop} />;
}

const hunks = (c: StoryCtx, over: Partial<FileHunks> = {}): FileHunks => ({
  path: c.hard ? c.str.path : 'src/login.ts',
  staged: false,
  patchable: true,
  reason: null,
  truncated: false,
  digest: 'story',
  hunks: [
    {
      index: 0,
      header: '@@ -10,4 +10,5 @@',
      old_start: 10,
      old_count: 4,
      new_start: 10,
      new_count: 5,
      whole_only: false,
      lines: [
        { kind: 'context', text: 'function login(user) {', old_no: 10, new_no: 10 },
        { kind: 'del', text: '  return check(user);', old_no: 11, new_no: null },
        { kind: 'add', text: '  const ok = check(user);', old_no: null, new_no: 11 },
        { kind: 'add', text: '  return ok;', old_no: null, new_no: 12 },
        { kind: 'context', text: '}', old_no: 13, new_no: 13 },
      ],
    },
  ],
  ...over,
});

function picker(c: StoryCtx, h: FileHunks | 'never') {
  quietCore(c);
  if (h === 'never') c.api('GET', `/repos/${ID}/hunks`, never);
  else c.api('GET', `/repos/${ID}/hunks`, h);
  const P = () => {
    const { busy, run } = useRepoRun(ID);
    return (
      <HunkPicker
        repoId={ID}
        path="src/login.ts"
        staged={false}
        run={run}
        busy={busy}
        fallback={<p className="mute">The plain diff is shown here.</p>}
      />
    );
  };
  return (
    <div className="repo">
      <P />
    </div>
  );
}

function commits(c: StoryCtx, top: boolean) {
  quietCore(c);
  c.api('GET', `/repos/${ID}/log`, {
    items: [
      {
        sha: 'a'.repeat(40),
        short: 'aaaaaaa',
        subject: c.hard ? c.str.title : 'fix: handle an empty login',
        author: 'T',
        at: c.ago(20 * 60_000),
        authorship: {
          author: 'agent:run_01HABCDEF',
          run: 'run_01HABCDEF',
          model: c.hard ? c.str.model : 'claude-sonnet-5-5',
          proposed_by: null,
        },
      },
      {
        sha: 'b'.repeat(40),
        short: 'bbbbbbb',
        subject: 'feat: add the login page',
        author: 'T',
        at: c.ago(3 * 3_600_000),
      },
    ],
  });
  c.api('GET', `/repos/${ID}/undo-commit`, {
    available: top,
    reason: top
      ? null
      : 'This commit has been pushed. Undo only works while a commit is on this computer alone.',
    sha: top ? 'a'.repeat(40) : null,
    subject: top ? 'fix: handle an empty login' : null,
  });
  const L = () => {
    const { busy, run } = useRepoRun(ID);
    return (
      <div className="repo">
        <CommitLog repoId={ID} run={run} busy={busy} />
      </div>
    );
  };
  return <L />;
}

export default defineStories({
  id: 'repos.workspace',
  title: 'Repository workspace',
  minTile: [320, 160],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'medium', loaded: 'fetch' },
  states: {
    loading: { render: (c) => bar(c, never), stage },
    empty: na(
      'A repository always has a branch to show; with none linked the panel offers the list of repositories.',
    ),
    error: {
      render: (c) =>
        bar(
          c,
          coreError(
            'repo.unavailable',
            'That repository cannot be read now',
            'The folder may have moved.',
            false,
          ),
          status(),
          409,
        ),
      stage,
    },
    partial: {
      render: (c) =>
        bar(
          c,
          sync({
            action: 'pull',
            label: 'Pull',
            behind: 2,
            ahead: 1,
            merge_pull: true,
            detail: 'Both sides have new commits.',
          }),
          status({ ahead: 1, behind: 2 }),
        ),
      stage,
    },
    cancelled: na('Each step is one git command that finishes or fails; there is no run to cancel.'),
    offline: na(
      'With Core away the whole panel gives way to the Core-away screen, not a state of the branch bar.',
    ),
    private: na(
      'The branch bar reads the same in a private notebook; keeping that repository from a cloud model is TODO(phase-5).',
    ),
    noKey: na('Git does not use a provider key.'),
    overBudget: na('Git spends nothing.'),
    modelUnavailable: na('Git does not call a model.'),

    fetch: { render: (c) => bar(c, sync()), stage },
    pull: {
      render: (c) =>
        bar(
          c,
          sync({ action: 'pull', label: 'Pull', behind: 3, detail: 'Bring in 3 commits from origin/main.' }),
          status({ behind: 3 }),
        ),
      stage,
    },
    push: {
      render: (c) =>
        bar(
          c,
          sync({ action: 'push', label: 'Push', ahead: 2, detail: 'Send 2 commits to origin/main.' }),
          status({ ahead: 2 }),
        ),
      stage,
    },
    publish: {
      render: (c) =>
        bar(
          c,
          sync({
            action: 'publish',
            label: 'Publish branch',
            detail: 'Push main to origin and keep it in step with the remote.',
          }),
          status({ upstream: null }),
        ),
      stage,
    },
    noRemote: {
      render: (c) =>
        bar(
          c,
          sync({
            action: 'none',
            label: 'Sync',
            detail: 'This repository has no remote. Add one to sync.',
            disabled_reason: 'This repository has no remote. Add one to sync.',
          }),
          status({ remotes: [], upstream: null }),
        ),
      stage,
    },
    forceOffered: {
      render: (c) =>
        bar(
          c,
          sync({
            action: 'pull',
            label: 'Pull',
            behind: 1,
            ahead: 1,
            merge_pull: true,
            force: { available: true, reason: null },
          }),
          status({ ahead: 1, behind: 1 }),
        ),
      stage,
    },
    switchAsk: {
      render: (c) => {
        quietCore(c);
        return (
          <SwitchChoice
            to={c.hard ? c.str.slug : 'feature/login-fix'}
            from="main"
            files={3}
            onChoose={noop}
            onClose={noop}
          />
        );
      },
      stage,
    },
    leftBehind: {
      render: (c) => {
        quietCore(c);
        c.api('GET', `/repos/${ID}/sync`, sync());
        c.api('GET', `/repos/${ID}/branches`, branches);
        c.api('GET', `/repos/${ID}/stashes`, {
          items: [
            { sha: 'deadbee', branch: 'main', at: c.ago(3_600_000), files: ['src/login.ts', 'README.md'] },
          ],
        });
        return <Bar />;
      },
      stage,
    },
    mergeClean: { render: (c) => merge(c, preview()), stage },
    mergeConflicts: {
      render: (c) =>
        merge(
          c,
          preview({
            state: 'conflicts',
            conflicts: c.list({ normal: 2, hard: 12 }, (i) =>
              i === 0 ? 'src/login.ts' : `${c.str.path}-${i}`,
            ),
            commits: 2,
          }),
        ),
      stage,
    },
    mergeOldGit: {
      render: (c) =>
        merge(
          c,
          preview({
            supported: false,
            message: 'Update Git to preview conflicts',
            git_version: '2.37.1',
            state: 'unknown',
          }),
        ),
      stage,
    },
    mergeNothing: {
      render: (c) =>
        merge(
          c,
          preview({
            state: 'up_to_date',
            commits: 0,
            message: 'main already has everything in feature/login-fix.',
          }),
        ),
      stage,
    },
    mergeStopped: {
      render: (c) => {
        quietCore(c);
        return (
          <div className="repo">
            <OperationNote
              status={status({
                operation: 'merge',
                files: [{ path: 'src/login.ts', staged: 'U', unstaged: 'U' }],
              })}
              busy={null}
              run={async () => null}
            />
          </div>
        );
      },
      stage,
    },
    pushCheck: {
      render: (c) => {
        quietCore(c);
        c.api('GET', `/repos/${ID}/push-check`, {
          commits: 2,
          incomplete: false,
          findings: [
            {
              kind: 'secret',
              path: c.hard ? c.str.path : 'src/config.ts',
              commit: 'abc1234',
              detail: 'Looks like a key or token on line 12.',
            },
            {
              kind: 'large_file',
              path: 'assets/demo.mov',
              commit: 'def5678',
              detail: '212 MB, over the 50 MB limit.',
            },
          ],
        });
        return <PushFindings repoId={ID} open onClose={noop} onPushAnyway={noop} />;
      },
      stage,
    },
    compare: {
      render: (c) => {
        quietCore(c);
        c.api('GET', `/repos/${ID}/branches`, branches);
        c.api('GET', `/repos/${ID}/compare`, {
          base: 'main',
          head: 'feature/login-fix',
          ahead: 2,
          behind: 1,
          commits_ahead: [
            {
              sha: 'a'.repeat(40),
              short: 'aaaaaaa',
              subject: 'fix: handle an empty login',
              author: 'T',
              at: c.ago(3_600_000),
            },
          ],
          commits_behind: [
            {
              sha: 'b'.repeat(40),
              short: 'bbbbbbb',
              subject: 'chore: bump the lockfile',
              author: 'T',
              at: c.ago(7_200_000),
            },
          ],
          files: [
            { path: 'src/login.ts', status: 'M', additions: 6, deletions: 2 },
            { path: 'src/login.test.ts', status: 'A', additions: 24, deletions: 0 },
          ],
          truncated: false,
        });
        return <CompareDialog repoId={ID} current="main" open onClose={noop} />;
      },
      stage,
    },
    parts: { render: (c) => picker(c, hunks(c)), stage },
    partsLoading: { render: (c) => picker(c, 'never'), stage },
    goesInWhole: {
      render: (c) =>
        picker(c, hunks(c, { patchable: false, reason: 'A binary file goes in whole.', hunks: [] })),
      stage,
    },
    madeByAnAgent: { render: (c) => commits(c, true), stage },
    pushedCommit: { render: (c) => commits(c, false), stage },
  },
});
