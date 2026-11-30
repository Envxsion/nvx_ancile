/**
 * ------------------------------------------------------------------
 *  Title    |  Reach: the person's own message, heard after a turn
 *  Ref      |  RP2b item 2 · wiring/qf15.ts taskWorkHooks
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the person typed names folders and repositories.
 *           |  The conductor already hands the words of a turn the
 *           |  person typed (and only those) to the task state when
 *           |  the answer is saved; this lets reach hear them too.
 *  How      |  `personMessage.set` is called once by wiring/rp2b.ts;
 *           |  `personMessage.heard` is called by taskWorkHooks with
 *           |  the notebook, thread and run of the turn and the
 *           |  person's words. A turn nobody typed (an automation, a
 *           |  flow test) has no words, so nothing is heard.
 *  Note     |  The offer appears once the answer is saved: the first
 *           |  turn may meet the one-tap fix instead (a tool that could
 *           |  not reach the folder), and the next turn reaches it.
 *           |  It never throws and never waits for anything.
 * ------------------------------------------------------------------
 */

export interface HeardMessage {
  notebookId: string;
  threadId: string;
  runId: string;
  text: string;
}

let listener: ((m: HeardMessage) => void) | null = null;

export const personMessage = {
  set(fn: ((m: HeardMessage) => void) | null): void {
    listener = fn;
  },
  heard(m: Partial<HeardMessage>): void {
    if (!listener || !m.notebookId || !m.threadId || !m.runId || !m.text?.trim()) return;
    try {
      listener({ notebookId: m.notebookId, threadId: m.threadId, runId: m.runId, text: m.text });
    } catch {
      // Hearing a message must never touch the turn.
    }
  },
};
