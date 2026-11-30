/**
 * ------------------------------------------------------------------
 *  Title    |  The selected text's menu
 *  Ref      |  CX1 §2 (Selected text) · roadmap FC3, AN2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hand the menu what highlighted words can do, using the
 *           |  handlers the bar beside a highlight already had:
 *           |  fact-check them, ask about them, quote them in your
 *           |  reply, save them to a note, branch from their message,
 *           |  ask another model (Pro) or copy them.
 *  How      |  A pure function of the highlight. The words are data:
 *           |  they are quoted as text and never run. Nothing is sent
 *           |  or spent until a row is chosen; fact-check and ask
 *           |  another model are cloud actions and say why they are
 *           |  off in a private notebook.
 * ------------------------------------------------------------------
 */

import type { Highlight } from '../../state/selectionCheck';
import { useSelectionCheck } from '../../state/selectionCheck';
import { cloudBlockedFor, copyText } from '../help';
import type { Bindings, MenuTarget } from '../model';

/** Run something from lib/selectionActions, which loads when first used. */
const act = (run: (m: typeof import('../../lib/selectionActions')) => unknown) => () =>
  void import('../../lib/selectionActions').then(run);

export function selectionBindings(h: Highlight): Bindings {
  return {
    'fact-check': () => useSelectionCheck.getState().openCard(h),
    'ask-about': act((m) => m.askAbout(h.threadId, h.text)),
    'quote-in-reply': act((m) => m.quoteInReply(h.threadId, h.text)),
    'save-to-note': act((m) => m.saveToNote({ threadId: h.threadId, messageId: h.messageId, text: h.text })),
    'branch-here': act((m) => m.branchFrom(h.threadId, h.messageId)),
    'ask-another-model': () =>
      void import('../../pro/SideAsk').then((m) =>
        m.openSideAsk({ threadId: h.threadId, messageId: h.messageId, text: h.text }),
      ),
    copy: () => void copyText(h.text),
  };
}

export function selectionTarget(h: Highlight): MenuTarget {
  return {
    kind: 'selection',
    id: `${h.messageId}:${h.text.slice(0, 24)}`,
    header: 'Selected text',
    facts: ['idle', ...(cloudBlockedFor(h.threadId) ? (['cloudBlocked'] as const) : [])],
    bindings: selectionBindings(h),
    keepSelection: true,
  };
}
