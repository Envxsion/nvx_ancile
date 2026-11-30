/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the branch tree
 *  Ref      |  RP1bc items 1 and 2 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The tree tile in its states: a small repository with a
 *           |  branch merged back, a very long history collapsed to
 *           |  dots, a detached HEAD, ghost commits above HEAD, the
 *           |  tall one-commit-at-a-time rows, and an opened commit.
 *  How      |  A stand-in Core answers the calls the tile makes (the
 *           |  same paths services/core/src/repos/treeRoutes.ts
 *           |  serves). Hue is the branch's identity hue; both worlds
 *           |  and the hard strings come from the gallery.
 * ------------------------------------------------------------------
 */

import type { GhostCommit, GraphCommit, GraphPage } from '@nvx/contracts';
import { coreError, quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { BranchTree } from './BranchTree';

const ID = 'repo_tree';
const stage = { fill: true, at: ['tl'] } as const;

const sha = (k: string) => k.padEnd(40, '0');
const at = (c: StoryCtx, min: number) => c.ago(min * 60_000);

/** Newest first, a parent always after its children: a branch forked, worked on and merged back. */
function small(c: StoryCtx): GraphCommit[] {
  const mk = (
    k: string,
    parents: string[],
    subject: string,
    min: number,
    refs: GraphCommit['refs'] = [],
    extra: Partial<GraphCommit> = {},
  ): GraphCommit => ({
    sha: sha(k),
    short: k.slice(0, 7).padEnd(7, '0'),
    parents: parents.map(sha),
    subject: c.hard ? `${subject} ${c.str.sentence}` : subject,
    author: c.hard ? c.str.person : 'Test',
    at: at(c, min),
    refs,
    ...extra,
  });
  return [
    mk('a10', ['a9', 'f2'], 'Merge feature/login-fix', 12, [
      { name: 'main', kind: 'branch', current: true },
      { name: 'origin/main', kind: 'remote' },
      { name: c.hard ? c.str.slug : 'v1.2', kind: 'tag' },
    ]),
    mk('f2', ['f1'], 'fix: handle an empty login', 30, [{ name: 'feature/login-fix', kind: 'branch' }], {
      authorship: {
        author: 'agent:run_01HABCDEF',
        run: 'run_01HABCDEF',
        model: 'claude-sonnet-5-5',
        proposed_by: null,
      },
    }),
    mk('f1', ['a8'], 'feat: add the login page', 95),
    mk('a9', ['a8'], 'chore: bump the lockfile', 140),
    mk('r1', ['a7'], 'fix: patch the release build', 260, [{ name: 'origin/release/1.1', kind: 'remote' }]),
    mk('a8', ['a7'], 'docs: describe the sign-in', 300),
    mk('a7', ['a6'], 'feat: the first version', 900, [{ name: 'v1.0', kind: 'tag' }]),
    mk('a6', [], 'Initial commit', 1_400),
  ];
}

/** A long run of work: a main line with a branch forked, worked on and merged back every few commits. */
function busy(c: StoryCtx, blocks: number): GraphCommit[] {
  const out: GraphCommit[] = [];
  let base = 'root';
  const mk = (k: string, parents: string[], subject: string, i: number, refs: GraphCommit['refs'] = []) =>
    out.push({
      sha: sha(k),
      short: k.slice(0, 7).padEnd(7, '0'),
      parents: parents.map(sha),
      subject,
      author: c.hard ? c.str.person : 'Test',
      at: at(c, 20_000 - i * 12),
      refs,
    });
  for (let b = 0; b < blocks; b++) {
    const [f1, f2, f3, m1, mm] = ['f1', 'f2', 'f3', 'm1', 'mm'].map((s) => `${s}x${b}`);
    mk(f1 as string, [base], `feat: work on branch ${b}, first`, b * 5);
    mk(f2 as string, [f1 as string], `feat: work on branch ${b}, second`, b * 5 + 1);
    mk(
      f3 as string,
      [f2 as string],
      `feat: work on branch ${b}, last`,
      b * 5 + 2,
      b > blocks - 4 ? [{ name: `feature/${b}`, kind: 'branch' }] : [],
    );
    mk(m1 as string, [base], `chore: on main during branch ${b}`, b * 5 + 3);
    mk(
      mm as string,
      [m1 as string, f3 as string],
      `Merge feature/${b}`,
      b * 5 + 4,
      b === blocks - 1 ? [{ name: 'main', kind: 'branch', current: true }] : [],
    );
    base = mm as string;
  }
  // Built oldest first; the tree is newest first, and the merge comes before the commits it merges.
  return out.reverse();
}

const page = (commits: GraphCommit[], over: Partial<GraphPage> = {}): GraphPage => ({
  commits,
  next: null,
  total: commits.length,
  tip: 'story',
  head: commits[0]?.sha ?? null,
  detached: false,
  ...over,
});

const ghost = (c: StoryCtx, over: Partial<GhostCommit> = {}): GhostCommit => ({
  id: 'run_01HABCDEF',
  kind: 'checkpoint',
  at: at(c, 4),
  title: 'Agent work, not committed',
  run: 'run_01HABCDEF',
  engine: 'native',
  model: c.hard ? c.str.model : 'claude-sonnet-5-5',
  steps: 3,
  files: [
    { path: c.hard ? c.str.path : 'src/login.ts', change: 'changed' },
    { path: 'src/login.test.ts', change: 'added' },
    { path: 'old/notes.txt', change: 'deleted' },
  ],
  files_total: 3,
  ...over,
});

function tree(
  c: StoryCtx,
  p: GraphPage | 'never' | Error,
  ghosts: GhostCommit[] = [],
  zoom: 'overview' | 'tree' | 'detail' = 'tree',
) {
  quietCore(c);
  if (p === 'never') c.api('GET', `/repos/${ID}/graph`, never);
  else if (p instanceof Error)
    c.api(
      'GET',
      `/repos/${ID}/graph`,
      coreError(
        'repo.unavailable',
        'That repository cannot be read now',
        'The folder may have moved.',
        false,
      ),
      409,
    );
  else c.api('GET', `/repos/${ID}/graph`, p);
  c.api('GET', `/repos/${ID}/ghosts`, { items: ghosts, head: null });
  c.api('GET', `/repos/${ID}/commits/*`, {
    sha: sha('f2'),
    short: 'f200000',
    subject: 'fix: handle an empty login',
    body: 'An empty field no longer reaches the check.',
    author: 'Test',
    at: at(c, 30),
    parents: [sha('f1')],
    files: [
      { path: 'src/login.ts', status: 'M', additions: 6, deletions: 2 },
      { path: 'src/login.test.ts', status: 'A', additions: 24, deletions: 0 },
    ],
    truncated: false,
  });
  return (
    <div style={{ height: 360 }}>
      <BranchTree repoId={ID} initialZoom={zoom} />
    </div>
  );
}

export default defineStories({
  id: 'repos.tree',
  title: 'Branch tree',
  minTile: [240, 200],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'low', loaded: 'small' },
  states: {
    loading: { render: (c) => tree(c, 'never'), stage },
    empty: { render: (c) => tree(c, page([], { head: null, total: 0 })), stage },
    error: { render: (c) => tree(c, new Error('x')), stage },
    partial: {
      render: (c) => tree(c, page(small(c), { next: 8, total: 5_400 })),
      stage,
    },
    cancelled: na('Reading the tree is a plain read; there is no run to cancel.'),
    offline: na('With Core away the whole panel gives way to the Core-away screen, not a state of the tree.'),
    private: na(
      'The tree reads the same in a private notebook; it never sends repository content to a model. The suggestion for a conflict is the part that does, and it has its own story.',
    ),
    noKey: na('Git does not use a provider key.'),
    overBudget: na('Git spends nothing.'),
    modelUnavailable: na('The tree does not call a model.'),

    // Own states.
    small: { render: (c) => tree(c, page(small(c))), stage },
    smallDetail: { render: (c) => tree(c, page(small(c)), [], 'detail'), stage },
    hugeCollapsed: {
      render: (c) => tree(c, page(busy(c, 40), { next: 200, total: 214_903 }), [], 'overview'),
      stage,
    },
    hugeTree: { render: (c) => tree(c, page(busy(c, 40), { next: 200, total: 214_903 })), stage },
    detachedHead: {
      render: (c) => {
        const commits = small(c).map((x) => ({
          ...x,
          refs: x.refs.filter((r) => r.kind !== 'branch' || r.name !== 'main'),
        }));
        const head = commits[2];
        if (head) head.refs = [{ name: 'HEAD', kind: 'head' }];
        return tree(c, page(commits, { head: head?.sha ?? null, detached: true }));
      },
      stage,
    },
    ghostCommits: {
      render: (c) =>
        tree(c, page(small(c)), [
          ghost(c),
          ghost(c, {
            id: 'work',
            kind: 'work',
            title: 'Changes in the folder',
            run: null,
            engine: null,
            model: null,
            steps: 0,
            files: [{ path: 'README.md', change: 'changed' }],
            files_total: 1,
          }),
        ]),
      stage,
    },
    ghostCommitsOverview: { render: (c) => tree(c, page(small(c)), [ghost(c)], 'overview'), stage },
    openedCommit: {
      render: (c) => tree(c, page(small(c))),
      play: [
        { do: 'focus', target: '[role=listbox]' },
        { do: 'press', key: 'ArrowDown' },
        { do: 'press', key: 'ArrowDown' },
        { do: 'press', key: 'Enter' },
      ],
      stage,
    },
  },
});
