/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Repositories: Sync, merging and conflicts
 *  Ref      |  H5a (spec H5a) · RP1a, RP1bc
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The repository panel: Sync, merge preview, the branch tree and conflicts.
 *  How      |  One guided walk, as data. help/tours.ts collects it;
 *           |  the engine (TourOverlay) runs it. test/tours.test.ts
 *           |  checks every target is drawn by the screen the step is
 *           |  on; the What is new page (help/whatsNew.ts) lists it.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const repoWorkspace: Tour = {
  id: 'repo-workspace',
  title: 'Repositories: Sync, merging and conflicts',
  minutes: 3,
  start: { route: '/n/$notebookId', needs: 'notebook' },
  steps: [
    {
      target: 'drawer-repo',
      tab: 'repo',
      absent: 'The Repo tab appears once this place is linked to a folder that is a git repository.',
      title: 'Your repository beside the work',
      body: 'The Repo tab shows the folder’s changes, a place to commit, and its history. It appears when this notebook or thread is linked to a repository.',
      placement: 'left',
    },
    {
      target: 'repo-branch',
      tab: 'repo',
      absent: 'Link a repository to this notebook to see its branch here.',
      title: 'Which branch, and how far',
      body: 'The branch you are on, with the commits to push and to pull. Switching branch with changes in the folder asks first: bring them with you, or leave them here and get them back when you return.',
      placement: 'bottom',
    },
    {
      target: 'repo-sync',
      also: ['repo-more'],
      tab: 'repo',
      absent: 'Link a repository to this notebook to see Sync.',
      title: 'One button for the next step',
      body: 'Sync always shows the one step that is next: Fetch, Pull, Push or Publish branch. The menu beside it merges a branch in, after showing which files would conflict, and compares two branches.',
      placement: 'bottom',
    },
    {
      target: 'branch-tree',
      tab: 'branches',
      absent:
        'The branch tree opens from the Repo panel’s menu or from Keystone, once a repository is linked.',
      title: 'The branch tree',
      body: 'History as lanes, one colour for each branch, with merges drawn as joins. Zoom from an overview to a tall row with who and when. Enter opens one commit.',
      placement: 'left',
    },
    {
      target: 'conflicts',
      absent:
        'This opens when a merge, rebase or stash stops on conflicts. Nothing is stopped at the moment.',
      title: 'Conflicts, side by side',
      body: 'Each conflicting part shows both sides next to each other. Choose Keep mine, Keep theirs, Keep both or write your own. Nothing is written until Continue, and it says how many parts are left.',
      placement: 'top',
    },
  ],
};
