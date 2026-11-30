/**
 * ------------------------------------------------------------------
 *  Title    |  The thread's menu
 *  Ref      |  CX1 §2 (Thread)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hand the menu what a thread can do, using the handlers
 *           |  the sidebar row already had: open in a new window, pin,
 *           |  rename, move, export, copy the link, scope, instructions,
 *           |  context links and packs, sync from Claude Code, a
 *           |  hindsight pass, archive and delete.
 *  How      |  A pure function of the thread and a few callbacks from
 *           |  the screen, so the sidebar row, a header and a tab can
 *           |  ask for the same menu. Several chosen threads get the
 *           |  actions that work on several, over the same handlers
 *           |  the bulk bar uses.
 *  Note     |  "Answer the approval" opens the gate's own dialog on the
 *           |  request waiting in the thread; it answers nothing.
 * ------------------------------------------------------------------
 */

import { syncThread } from '../../claudecode/api';
import { threadLink } from '../../desktop/api';
import { openEditor } from '../../editors/store';
import { openHistory } from '../../history/open';
import { openExport } from '../../lib/exportStore';
import { openInNewWindow } from '../../lib/newWindow';
import {
  archiveThreads,
  deleteThread,
  deleteThreads,
  moveThread,
  moveThreads,
  setArchived,
  setMailWake,
  setPinned,
} from '../../lib/threads';
import type { NotebookView, ThreadSummary } from '../../lib/types';
import { runHindsight } from '../../memory/api';
import { useUi } from '../../state/ui';
import { approvalIn, copyText } from '../help';
import type { Bindings, Choice, MenuTarget } from '../model';

export interface ThreadMenuCtx {
  notebooks: readonly Pick<NotebookView, 'id' | 'title' | 'archived'>[];
  /** This is the thread on screen. */
  active: boolean;
  setRenaming: (id: string) => void;
  go: (to: string) => void;
  /** The chosen threads, when this one is among several. */
  selection?: readonly string[];
}

const moveChoices = (
  ctx: ThreadMenuCtx,
  from: string | null | undefined,
  run: (notebookId: string | null, title?: string) => unknown,
  out: string,
): Choice[] => {
  const nbs = ctx.notebooks.filter((n) => !n.archived && n.id !== from);
  return [
    ...nbs.map((n) => ({ label: n.title, icon: 'notebook' as const, run: () => run(n.id, n.title) })),
    ...(ctx.notebooks.length === 0
      ? [{ label: 'No notebooks yet', disabled: 'Make a notebook first.', run: () => {} }]
      : []),
    ...(from !== null ? [{ label: out, line: nbs.length > 0, run: () => run(null) }] : []),
  ];
};

/** What a thread's menu does. Used whole by the sidebar row and, with the same ids, anywhere a thread is shown. */
export function threadBindings(t: ThreadSummary, ctx: ThreadMenuCtx): Bindings {
  const nav = () => ctx.go(`/t/${t.id}`);
  return {
    open: nav,
    'open-new-window': () => void openInNewWindow(`/t/${t.id}`),
    pin: () => void setPinned(t.id, !t.pinned),
    rename: () => ctx.setRenaming(t.id),
    'copy-link': () => void copyText(threadLink(t.id), 'the link'),
    'thread-history': () => openHistory({ kind: 'thread', id: t.id }),
    'branch-tree': () => {
      if (!ctx.active) nav();
      useUi.getState().openDrawer('tree');
    },
    'answer-approval': () => {
      const a = approvalIn(t.id);
      if (a) useUi.getState().setApproval(true, a.id);
      else nav();
    },
    'sync-claude-code': () => void syncThread(t.id),
    hindsight: () => void runHindsight(t.id, ctx.go),
    'move-to': {
      run: () => {},
      choices: moveChoices(
        ctx,
        t.notebookId,
        (id, title) => void moveThread(t.id, id, title),
        'Out of its notebook',
      ),
    },
    export: () => openExport(t.id),
    'thread-scope': () => openEditor({ kind: 'scope', level: 'thread', id: t.id }),
    instructions: () => openEditor({ kind: 'instructions', level: 'thread', id: t.id }),
    'context-links': () =>
      openEditor({
        kind: 'links',
        level: 'thread',
        id: t.id,
        title: t.title,
        notebookId: t.notebookId ?? null,
      }),
    'context-packs': () => openEditor({ kind: 'packs', level: 'thread', id: t.id, title: t.title }),
    // AM1: whether a message from another thread may start a turn here (it only ever can in Auto).
    'mail-wake': {
      run: () => {},
      choices: [
        {
          label: 'Wait for the next turn',
          detail: 'The default',
          checked: !t.mailWake,
          run: () => void setMailWake(t.id, false),
        },
        {
          label: 'May be woken by messages',
          detail: 'Only while this thread is in Auto',
          checked: !!t.mailWake,
          run: () => void setMailWake(t.id, true),
        },
      ],
    },
    'write-handoff': () =>
      openEditor({ kind: 'handoff', threadId: t.id, title: t.title, notebookId: t.notebookId ?? null }),
    archive: () => void setArchived(t.id, true, t.title),
    'delete-thread': () =>
      deleteThread(t.id, t.title, () => {
        if (ctx.active) ctx.go('/');
      }),
  };
}

/** Several threads chosen: the actions that work on several, over the bulk bar's handlers. */
export function threadsBindings(ids: readonly string[], ctx: ThreadMenuCtx): Bindings {
  const all = [...ids];
  return {
    'move-to': {
      run: () => {},
      choices: moveChoices(
        ctx,
        undefined,
        (id, title) => void moveThreads(all, id, title),
        'Out of their notebooks',
      ),
    },
    export: () => void import('../../shell/BulkBar').then((m) => m.exportMany(all)),
    archive: () => void archiveThreads(all),
    'delete-thread': () => void deleteThreads(all, () => ctx.active && ctx.go('/')),
  };
}

/** The target for one thread, or for the chosen set when it is among several. */
export function threadTarget(t: ThreadSummary, ctx: ThreadMenuCtx): MenuTarget {
  const sel = ctx.selection;
  if (sel && sel.length > 1 && sel.includes(t.id))
    return {
      kind: 'thread',
      id: sel.join(','),
      facts: ['several'],
      count: sel.length,
      bindings: threadsBindings(sel, ctx),
    };
  const waiting = !!t.waiting;
  return {
    kind: 'thread',
    id: t.id,
    facts: [
      ...(t.live && !waiting ? (['answering'] as const) : (['idle'] as const)),
      ...(waiting ? (['waiting'] as const) : []),
      ...(t.pinned ? (['pinned'] as const) : []),
      ...(t.notebookId ? (['inNotebook'] as const) : []),
      ...(ctx.notebooks.length ? (['hasNotebooks'] as const) : []),
      ...(t.fromClaudeCode ? (['fromClaudeCode'] as const) : []),
    ],
    bindings: threadBindings(t, ctx),
  };
}
