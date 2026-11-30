/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: a run in its own folder
 *  Ref      |  RP2a · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The states of the finished-run card as a person meets
 *           |  them: still working, finished, nothing changed,
 *           |  stopped half way, merged, kept, a copy of a folder
 *           |  without git, the changes opened, and each question
 *           |  (a file changed in your folder meanwhile, work in no
 *           |  other branch, a merge that will stop on conflicts),
 *           |  a merge that stopped, and the setup command waiting
 *           |  or failed.
 *  How      |  The card is drawn from the answer Core would send.
 * ------------------------------------------------------------------
 */

import type { WorktreeCard, WorktreeReview } from '@nvx/contracts';
import { WORKTREE_NOT_SANDBOX } from '@nvx/contracts';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import worktreesContract from '../contracts/worktrees.contract';
import { SharedOfferView, WorktreeCardView, type WorktreeCardViewProps } from './WorktreeCard';

const noop = () => undefined;

const card = (over: Partial<WorktreeCard> = {}): WorktreeCard => ({
  id: 'wt_gallery01',
  run_id: 'run_gallery',
  engine: 'claude-code',
  model: 'anthropic/claude-sonnet',
  mode: 'worktree',
  status: 'finished',
  branch: 'ancile/gallry-fix-the-login-page',
  base_branch: 'main',
  base_sha: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0',
  path: 'C:/Users/me/AppData/Roaming/nvx-ancile/worktrees/gallry-ab12',
  rel: '',
  project_dir: 'C:/work/project',
  created_at: '2026-11-23T01:00:00.000Z',
  ended_at: '2026-11-23T01:20:00.000Z',
  setup: { state: 'none', command: null, exit_code: null, output_tail: null, reason: null },
  notes: ['Linked node_modules', 'Copied .env.local'],
  changes: {
    files: 3,
    additions: 42,
    deletions: 7,
    commits: 1,
    uncommitted: false,
    unmerged: true,
    overlap: [],
  },
  layout: {
    kind: 'split',
    on: null,
    why: 'It works on different files from the other run, so it has its own folder.',
  },
  resources: [],
  overlaps: [],
  queue: null,
  offers: ['review', 'merge', 'keep', 'discard'],
  not_sandbox: WORKTREE_NOT_SANDBOX,
  ...over,
});

const review: WorktreeReview = {
  id: 'wt_gallery01',
  files: [
    { path: 'src/login.ts', status: 'M', additions: 30, deletions: 5 },
    { path: 'src/session.ts', status: 'M', additions: 10, deletions: 2 },
    { path: 'src/login.test.ts', status: 'A', additions: 2, deletions: 0 },
  ],
  more: 0,
  commits: [{ sha: 'a1b2c3d4e5f6', subject: 'Run work: fix the login page', who: 'agent:run_gallery' }],
};

function view(_c: StoryCtx, p: Partial<WorktreeCardViewProps> & { card: WorktreeCard }) {
  return (
    <div className="thread" style={{ padding: 8 }}>
      <WorktreeCardView onAct={noop} onCancelAsk={noop} {...p} card={p.card} />
    </div>
  );
}

export default defineStories({
  id: 'worktrees.card',
  title: 'A run in its own folder: review, merge, keep or discard',
  minTile: [260, 140],
  maturity: 'draft',
  contract: worktreesContract,
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: na('The card is drawn once Core has answered; until then nothing shows.'),
    // A run that finished and changed nothing: only Review and Discard.
    empty: (c) =>
      view(c, {
        card: card({
          changes: {
            files: 0,
            additions: 0,
            deletions: 0,
            commits: 0,
            uncommitted: false,
            unmerged: false,
            overlap: [],
          },
          offers: ['review', 'discard'],
        }),
      }),
    error: na('A failed action is a notice, not drawn in the card.'),
    // A run stopped or killed half way: its partial work is kept on the branch.
    partial: (c) => view(c, { card: card({ status: 'interrupted' }) }),
    cancelled: na('Stopping a run is the interrupted state above.'),
    offline: na('The card works from what Core last said; an action reports its own error.'),
    private: na('A private notebook changes what is sent, not how the card looks.'),
    noKey: na('A worktree needs no model or key.'),
    overBudget: na('The card does not show spend.'),
    modelUnavailable: na('A worktree needs no model.'),

    running: (c) => view(c, { card: card({ status: 'running', changes: null, ended_at: null, offers: [] }) }),
    finished: (c) => view(c, { card: card() }),
    merged: (c) =>
      view(c, {
        card: card({
          status: 'merged',
          offers: [],
          changes: {
            files: 3,
            additions: 42,
            deletions: 7,
            commits: 1,
            uncommitted: false,
            unmerged: false,
            overlap: [],
          },
        }),
      }),
    kept: (c) => view(c, { card: card({ status: 'kept', offers: ['review', 'merge', 'discard'] }) }),
    copy: (c) =>
      view(c, {
        card: card({
          mode: 'snapshot',
          branch: null,
          base_branch: null,
          notes: ['This folder has no git, so the run works on a copy. Merge copies its changes back.'],
          changes: {
            files: 2,
            additions: null,
            deletions: null,
            commits: 0,
            uncommitted: true,
            unmerged: true,
            overlap: [],
          },
        }),
      }),
    reviewOpen: (c) => view(c, { card: card(), review }),
    overlapAsk: (c) =>
      view(c, {
        card: card({
          changes: {
            files: 3,
            additions: 42,
            deletions: 7,
            commits: 1,
            uncommitted: false,
            unmerged: true,
            overlap: ['src/login.ts'],
          },
        }),
        ask: { kind: 'overlap', files: ['src/login.ts'] },
      }),
    unmergedAsk: (c) =>
      view(c, {
        card: card(),
        ask: {
          kind: 'unmerged',
          words:
            'This run has 1 commit that is in no other branch. Merge them first, or choose Keep to leave the branch as it is.',
        },
      }),
    conflictsAsk: (c) =>
      view(c, { card: card(), ask: { kind: 'conflicts', files: ['src/login.ts', 'src/session.ts'] } }),
    stoppedOnConflicts: (c) => view(c, { card: card(), stoppedOn: ['src/login.ts'] }),
    setupWaiting: (c) =>
      view(c, {
        card: card({
          status: 'running',
          changes: null,
          offers: ['setup'],
          setup: {
            state: 'needs_approval',
            command: 'pnpm install --offline',
            exit_code: null,
            output_tail: null,
            reason: 'It needs your yes first.',
          },
        }),
      }),
    // Started from another run's work, and why.
    stacked: (c) =>
      view(c, {
        card: card({
          layout: {
            kind: 'stacked',
            on: 'run_other',
            why: "It names src/lib.ts, which only the other run has made so far, so it starts from that run's work.",
          },
        }),
      }),
    // Two live runs heading for the same lines, found by the watch.
    overlapping: (c) =>
      view(c, {
        card: card({
          status: 'running',
          changes: null,
          ended_at: null,
          overlaps: [{ run_id: 'run_other', branch: 'ancile/other-fix', files: ['src/login.ts'] }],
          offers: ['pause', 'stack'],
        }),
      }),
    queueWaiting: (c) =>
      view(c, {
        card: card({
          offers: ['review', 'discard'],
          queue: {
            state: 'waiting',
            position: null,
            joins: [],
            conflicts: [],
            approval: null,
            output_tail: null,
            note: null,
          },
        }),
      }),
    // Both sides only added lines: joined by code, shown, and waiting for a yes.
    queueJoins: (c) =>
      view(c, {
        card: card({
          offers: ['review', 'discard', 'confirm'],
          queue: {
            state: 'needs_confirm',
            position: null,
            joins: [{ path: 'src/index.ts', hunks: 1, preview: '1 place where both sides added lines' }],
            conflicts: [],
            approval: null,
            output_tail: null,
            note: 'Both sides added lines in the same place. Both are kept, with the branch you are merging into first.',
          },
        }),
      }),
    // Any other conflict: left for the side-by-side resolver, nothing resolved.
    queueConflict: (c) =>
      view(c, {
        card: card({
          offers: ['review', 'discard', 'queue'],
          queue: {
            state: 'needs_resolution',
            position: null,
            joins: [],
            conflicts: ['src/login.ts'],
            approval: null,
            output_tail: null,
            note: 'src/login.ts conflicts with main. Merge it from the repository panel to resolve it side by side.',
          },
        }),
      }),
    queueChecksFailed: (c) =>
      view(c, {
        card: card({
          offers: ['review', 'discard', 'queue'],
          queue: {
            state: 'checks_failed',
            position: null,
            joins: [],
            conflicts: [],
            approval: null,
            output_tail: 'FAIL src/login.test.ts: 1 test failed',
            note: 'pnpm test failed (exit 1).',
          },
        }),
      }),
    // RP2c: the folder is on another branch now; Merge asks which.
    mergeTarget: (c) =>
      view(c, { card: card({ merge_target: { started_on: 'main', now_on: 'feature-login' } }) }),
    // RP2c: a merge, rebase, cherry-pick or revert is half done in the folder: Merge waits, and says why.
    mergeBlocked: (c) =>
      view(c, {
        card: card({
          merge_blocked:
            'A merge is half done in your folder. Finish or abort it in the repository panel, then merge again.',
        }),
      }),
    // AB1: the merge queue asks which branch too, when the folder has moved since the run started.
    queueTarget: (c) =>
      view(c, {
        card: card({
          offers: ['review', 'merge', 'queue'],
          merge_target: { started_on: 'main', now_on: 'feature-x' },
          queue: {
            state: 'needs_resolution',
            position: null,
            joins: [],
            conflicts: [],
            approval: null,
            output_tail: null,
            note: 'Merge into main, where it started, or feature-x, where you are now? Your folder is on feature-x, not on main any more.',
          },
        }),
      }),
    // RP2c: a copy a Claude Code session was continued in, waiting for the next message.
    continuedInCopy: (c) =>
      view(c, {
        card: card({
          status: 'running',
          changes: null,
          ended_at: null,
          offers: [],
          seam: 'Continued in a copy · from a handoff written at 2:10 pm on 23 Nov',
        }),
      }),
    // RP2c: a resumed Claude Code session sharing its folder with a run that is writing there.
    sharedFolderOffer: (c) => (
      <div className="thread" style={{ padding: 8 }}>
        <SharedOfferView
          offer={{
            run_id: 'run_gallery',
            thread_id: 'thr_gallery',
            other_run_id: 'run_other',
            engine: 'claude-code',
            folder: 'C:/work/project',
            message:
              'This session is bound to its folder, and another run is writing in this folder. Continue in a copy, and what either of you writes cannot overwrite the other.',
          }}
          onContinue={noop}
        />
      </div>
    ),
    // RP2c: a list proposed from what the project already shows: Use it, Edit, Not now.
    proposedList: (c) =>
      view(c, {
        card: card({
          proposal: {
            config: {
              copy: [],
              link: [],
              checks: [],
              resources: {
                ports: [{ env: 'PORT', from: 3001, to: 3099 }],
                names: [{ env: 'DB_NAME', prefix: 'appdb_' }],
                folders: [],
                exclusive: [],
              },
            },
            text: '{\n  "resources": {\n    "ports": [{ "env": "PORT", "from": 3001, "to": 3099 }],\n    "names": [{ "env": "DB_NAME", "prefix": "appdb_" }]\n  }\n}\n',
            reasons: [
              '.env.example sets PORT to 3000, so each run gets its own port after it.',
              'docker-compose.yml starts a service on port 5432, which only one run can have.',
            ],
          },
        }),
      }),
    // RP2c: a discarded run whose folder a program still holds: it finishes on the next daily pass.
    finishingLater: (c) =>
      view(c, {
        card: card({
          status: 'kept',
          finishing_later:
            'Some files in this run\u2019s folder are still in use, so NVX Ancile will finish removing it on the next daily pass.',
        }),
      }),
    setupFailed: (c) =>
      view(c, {
        card: card({
          setup: {
            state: 'failed',
            command: 'npm ci',
            exit_code: 1,
            output_tail: 'npm ERR! network request failed',
            reason: null,
          },
        }),
      }),
  },
});
