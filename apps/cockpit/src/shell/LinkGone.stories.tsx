/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: a link that leads nowhere
 *  Ref      |  W1 · LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a link to a thread or notebook shows when it
 *           |  cannot be opened (LinkGone.tsx): the deleted object's
 *           |  Recently deleted entry with Restore; the same for an
 *           |  object from a private notebook, named without its
 *           |  title; the plain message for something you cannot
 *           |  see; and the moment while Recently deleted is read.
 *  How      |  A stage. Core's Recently deleted list is stood in for,
 *           |  and each state asks the component the way the thread
 *           |  and notebook screens do.
 * ------------------------------------------------------------------
 */

import type { RecentlyDeletedList, TrashEntry } from '@nvx/contracts';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { LinkGone } from './LinkGone';

const entry = (c: StoryCtx, extra: Partial<TrashEntry> = {}): TrashEntry => ({
  kind: 'thread',
  id: 'thr_gone',
  title: c.str.title,
  notebook: null,
  private: false,
  deleted_at: c.ago(3 * 86_400_000),
  purge_at: new Date(Date.parse(c.ago(0)) + 27 * 86_400_000).toISOString(),
  contents: null,
  caution: null,
  legacy: false,
  bytes: null,
  ...extra,
});

const list = (items: TrashEntry[]): RecentlyDeletedList => ({
  items,
  retention_days: 30,
  limit_gb: 2,
  unavailable: [],
});

function link(
  c: StoryCtx,
  items: TrashEntry[] | 'never',
  status = 404,
  kind: 'thread' | 'notebook' = 'thread',
) {
  quietCore(c);
  c.api('GET', '/trash', items === 'never' ? never : list(items));
  return <LinkGone kind={kind} id="thr_gone" status={status} />;
}

// The page fills the window and centres its own 420 px column, as the screen does: a fixed 560 px box ran 160 px out of a 400 px window.
const stage = { fill: true, at: ['centre', 'tl'] } as const;

export default defineStories({
  id: 'shell.link-gone',
  title: 'A link that leads nowhere',
  minTile: [320, 280],
  maturity: 'draft',
  meta: { layer: 1, intent: 'read', attention: 'medium' },
  states: {
    loading: { render: (c) => link(c, 'never'), stage },
    empty: {
      render: (c) => link(c, []),
      stage,
    },
    error: {
      // A "not allowed" answer: never looked up, never named.
      render: (c) => link(c, [entry(c)], 403),
      stage,
    },
    partial: {
      // Deleted, and a title with no place to break.
      render: (c) => link(c, [entry(c, { title: c.str.unbroken })]),
      stage,
    },
    cancelled: na('There is nothing to cancel: Restore is one press, with Undo in the notice it raises.'),
    offline: na('A link is read once Core answers; while it does not, the connection banner speaks.'),
    private: {
      // Deleted from a private notebook: named without its title.
      render: (c) => link(c, [entry(c, { private: true })]),
      stage,
    },
    noKey: na('Opening a link does not use a provider key.'),
    overBudget: na('Opening a link does not spend anything.'),
    modelUnavailable: na('Opening a link does not use a model.'),

    notebook: { render: (c) => link(c, [entry(c, { kind: 'notebook' })], 404, 'notebook'), stage },
  },
});
