/**
 * ------------------------------------------------------------------
 *  Title    |  The thread_message step, in plain words
 *  Ref      |  AM1 · thread/surfaceStep.ts (the same idea)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The step for the tool that leaves a message for another
 *           |  thread reads as one line ("Sent a message to Writing"),
 *           |  never the tool's own answer, which is for the model.
 *           |  The note under it says where the message is now.
 *  How      |  mailStepVerb() maps the step's state to the verb;
 *           |  sentOf() reads the message id and the thread's title
 *           |  from the result, whether it arrived as an object or as
 *           |  the JSON text of one. ToolSteps.describe and resultLine
 *           |  use these, and ToolStepLazy draws the note.
 * ------------------------------------------------------------------
 */

export const MAIL_TOOL = 'thread_message';

type State = 'running' | 'waiting' | 'ok' | 'failed' | 'declined';

/** "Sent a message to", "Sending a message to", and so on; the thread follows as the step's target. */
export function mailStepVerb(state: State): string {
  switch (state) {
    case 'running':
      return 'Sending a message to';
    case 'waiting':
      return 'Waiting to send a message to';
    case 'failed':
      return 'Could not send a message to';
    case 'declined':
      return 'Did not send a message to';
    default:
      return 'Sent a message to';
  }
}

export interface Sent {
  mail_id: string | null;
  to_title: string | null;
  to_thread_id: string | null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** What a finished `thread_message` call answered with: the message's id and where it went. */
export function sentOf(result: unknown): Sent {
  let v: unknown = result;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      v = null;
    }
  }
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  return { mail_id: str(o.mail_id), to_title: str(o.to_title), to_thread_id: str(o.to_thread_id) };
}

/** Who the call was addressed to, as the model wrote it (an id or a title), for a step that has no answer yet. */
export function addressedTo(args: unknown): string | null {
  const a = args && typeof args === 'object' ? (args as { to?: unknown }) : {};
  return str(a.to);
}
