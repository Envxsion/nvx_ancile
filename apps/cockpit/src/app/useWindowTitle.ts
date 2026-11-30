/**
 * ------------------------------------------------------------------
 *  Title    |  The page's title
 *  Ref      |  ROADMAP W1 · lib/windowTitle.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Set document.title to the thread or notebook on screen,
 *           |  by the rule in lib/windowTitle.ts: a private notebook's
 *           |  name, and the name of a thread in one, stay out of it,
 *           |  and so does anything before the app is unlocked.
 *  How      |  The names come from the lists the rail already holds;
 *           |  "is it private" from the scope queries, which resolve
 *           |  to true or false only once Core has answered.
 * ------------------------------------------------------------------
 */

import { useEffect } from 'react';
import { useNotebooks, useThread, useThreads } from '../lib/data';
import { windowTitle } from '../lib/windowTitle';
import { feedPrivacy } from '../runtime/signalFeed';
import { useNotebookScope, useThreadScope } from '../scopes/api';
import { usePrivateOpen } from '../settings/privateOpen';

export function useWindowTitle(pathname: string, locked: boolean): string {
  const [, kind, id, rest] = pathname.split('/');
  const threadId = !locked && kind === 't' ? id : undefined;
  const notebookId = !locked && kind === 'n' && !rest ? id : undefined;
  const threads = useThreads();
  const open = useThread(threadId);
  const notebooks = useNotebooks();
  const threadScope = useThreadScope(threadId);
  const notebookScope = useNotebookScope(notebookId);

  const title = windowTitle(
    threadId
      ? {
          locked,
          kind: 'thread',
          name: threads.data?.find((t) => t.id === threadId)?.title ?? open.data?.title,
          private: threadScope.data?.effective.private,
        }
      : notebookId
        ? {
            locked,
            kind: 'notebook',
            name: notebooks.data?.find((n) => n.id === notebookId)?.title,
            private: notebookScope.data?.effective.private,
          }
        : { locked, kind: null, name: undefined, private: undefined },
  );

  useEffect(() => {
    document.title = title;
  }, [title]);

  // Settings says what a private notebook changes while one was the last in play (ST1 §5.7).
  const priv = threadId
    ? threadScope.data?.effective.private
    : notebookId
      ? notebookScope.data?.effective.private
      : undefined;
  useEffect(() => {
    if (priv !== undefined) usePrivateOpen.getState().set(priv, notebookId ?? open.data?.notebookId ?? null);
  }, [priv, notebookId, open.data?.notebookId]);
  // UR2: a private notebook in view is a signal, and the one that never leaves the window.
  useEffect(() => {
    if (priv !== undefined) feedPrivacy(priv);
  }, [priv]);
  return title;
}
