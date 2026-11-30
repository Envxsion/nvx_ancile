/**
 * ------------------------------------------------------------------
 *  Title    |  The message's menu
 *  Ref      |  CX1 §2 (Message)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hand the menu what an answer, or something you wrote,
 *           |  can do: copy it (as Markdown, plain text, rich text or
 *           |  with sources), edit it, regenerate it (with another
 *           |  model), branch from it, fact-check it, compare it, save
 *           |  it as a note, quote it, open its sources and receipt,
 *           |  export the thread, copy its ids, delete from here.
 *  How      |  The message's action bar (thread/MessageActions.tsx)
 *           |  owns the handlers, and one `run(id)` does what its
 *           |  buttons and keys do, so the menu calls that and does
 *           |  nothing the buttons do not. The bar registers how to
 *           |  build its menu here; the message asks for it when it
 *           |  is right-clicked, long-pressed or given the menu key.
 *  Note     |  Branch, regenerate, edit and delete wait while the
 *           |  answer is still being written, and say so.
 * ------------------------------------------------------------------
 */

import type { Fact } from '@nvx/contracts';
import { useEffect, useRef } from 'react';
import type { Bindings, Choice, MenuTarget } from '../model';

export type MessageRun =
  | 'copy'
  | 'cite'
  | 'why'
  | 'note'
  | 'factcheck'
  | 'regenerate'
  | 'edit'
  | 'lab'
  | 'beam'
  | 'branch'
  | 'delete';

export interface MessageMenuCtx {
  id: string;
  role: 'user' | 'assistant';
  /** Still being written. */
  answering: boolean;
  /** Sample data: nothing here is real. */
  demo: boolean;
  runId: string | null;
  developer: boolean;
  cloudBlocked: boolean;
  /** What the bar's buttons and keys do. */
  run: (id: MessageRun) => void;
  copyForms: readonly { id: string; label: string }[];
  copyAs: (format: string) => void;
  /** The models that can answer again, as the bar's model button lists them. */
  models: readonly Choice[];
  compareWithStandard: () => void;
  exportThread: () => void;
  quote: () => void;
  copyId: () => void;
  copyRunId: () => void;
  copyJson: () => void;
  /**
   * The question before and after this one (TH1). Absent where the thread cannot move (sample data,
   * a message not in a thread on screen): the two rows then say so instead of doing nothing.
   */
  questions?: { has: (dir: -1 | 1) => boolean; go: (dir: -1 | 1) => void };
}

export function messageBindings(c: MessageMenuCtx): Bindings {
  const mine = c.role === 'user';
  const step = (dir: -1 | 1) => {
    const q = c.questions;
    if (!q) return { run: () => {}, disabled: 'Not available here.' };
    return q.has(dir)
      ? { run: () => q.go(dir) }
      : { run: () => {}, disabled: dir < 0 ? 'This is your first question.' : 'This is your last question.' };
  };
  return {
    'previous-question': step(-1),
    'next-question': step(1),
    copy: () => c.run('copy'),
    export: c.exportThread,
    'edit-message': () => c.run('edit'),
    regenerate: () => c.run('regenerate'),
    'regenerate-with': { run: () => {}, choices: [...c.models] },
    'branch-here': () => c.run('branch'),
    'run-in-lab': () => c.run('lab'),
    'fact-check': () => c.run('factcheck'),
    beam: () => c.run('beam'),
    'show-sources': () => c.run('cite'),
    'open-receipt': () => c.run('why'),
    'compare-standard': c.compareWithStandard,
    'save-as-note': () => c.run('note'),
    'quote-in-reply': c.quote,
    'copy-message-id': c.copyId,
    'copy-run-id': c.copyRunId,
    'copy-raw-json': c.copyJson,
    'delete-from-here': () => c.run('delete'),
    // Copy as… is one action with a one-level list of the four forms.
    ...(!mine && {
      'copy-as': {
        run: () => {},
        choices: c.copyForms.map((f) => ({ label: f.label, run: () => c.copyAs(f.id) })),
      },
    }),
  } as Bindings;
}

export function messageTarget(c: MessageMenuCtx): MenuTarget {
  const facts: Fact[] = [
    c.role,
    c.answering ? 'answering' : 'idle',
    ...(c.demo ? (['demo'] as const) : []),
    ...(c.runId ? (['hasRunId'] as const) : []),
    ...(c.developer ? (['developer'] as const) : []),
    ...(c.cloudBlocked ? (['cloudBlocked'] as const) : []),
  ];
  return { kind: 'message', id: c.id, facts, bindings: messageBindings(c) };
}

/** How the message's own bar builds its menu: registered while it is on screen. */
const live = new Map<string, () => MenuTarget>();

/** The menu for a message that is on screen, or null. */
export const messageMenuFor = (id: string): MenuTarget | null => live.get(id)?.() ?? null;

/** The bar says how its message builds its menu; the latest closure is always the one asked. */
export function useRegisterMessageMenu(id: string, build: () => MenuTarget): void {
  const ref = useRef(build);
  ref.current = build;
  useEffect(() => {
    live.set(id, () => ref.current());
    return () => {
      live.delete(id);
    };
  }, [id]);
}
