/**
 * ------------------------------------------------------------------
 *  Title    |  Acting on a finished tool step
 *  Ref      |  CH8 · CX1 (the step's menu) · DESIGN.md §5.3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a finished tool or MCP step can do besides be
 *           |  read: copy its output, run it again, save its output
 *           |  as a source in the thread's notebook.
 *  How      |  Copy and Save use the paths the app already has
 *           |  (menus/help.ts copyText, lib/notebooks.ts addText: a
 *           |  source made this way is the same as one pasted in
 *           |  Add sources). Run again does not run anything: it puts
 *           |  the request in the thread's box, unsent, with the
 *           |  tool's name and the input it had. When you send it,
 *           |  the agent's call goes through permissions/decide on
 *           |  its real arguments at execution time like any other
 *           |  call, and asks again wherever the rules say so. There
 *           |  is no path here that runs a tool or makes a grant.
 *  Note     |  Output from a tool is data. Saving it as a source is
 *           |  your act, and it is kept as text, never run.
 * ------------------------------------------------------------------
 */

import { copyText } from '../menus/help';
import { notify } from '../state/notify';
import { addText } from './notebooks';
import { insertInComposer } from './selectionActions';

/** Longest input put back in the box; a longer one is left to the thread, which still holds it. */
export const REPEAT_ARGS_MAX = 2_000;
/** Longest output kept as a source. */
export const SOURCE_TEXT_MAX = 400_000;

/** The request Run again writes into the box. */
export function repeatRequest(tool: string, args: unknown): string {
  const shown = args === undefined || args === null ? '' : JSON.stringify(args, null, 2);
  if (!shown || shown === '{}') return `Run ${tool} again.`;
  if (shown.length > REPEAT_ARGS_MAX) return `Run ${tool} again with the same input as the step above.`;
  return `Run ${tool} again with the same input:\n\n\`\`\`json\n${shown}\n\`\`\`\n`;
}

/** A source's title for a step's output. */
export function outputTitle(tool: string): string {
  const name = tool
    .replace(/^mcp__/, '')
    .replace(/__/g, ' ')
    .replace(/_/g, ' ')
    .trim();
  const t = `Output of ${name || 'a tool'}`;
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
}

/** Copy output. */
export function copyOutput(text: string): void {
  if (!text.trim()) {
    notify({ level: 'info', title: 'This step has no output to copy' });
    return;
  }
  void copyText(text, 'the output');
}

/** Run again: write the request in the thread's box. It is never sent for you. */
export function runAgain(threadId: string | null, tool: string, args: unknown): void {
  if (!threadId) {
    notify({ level: 'info', title: 'Open the thread to run this again' });
    return;
  }
  insertInComposer(threadId, repeatRequest(tool, args));
  notify({
    level: 'info',
    title: 'The request is in the box',
    body: 'Send it when you are ready. The agent asks again wherever your rules say so.',
  });
}

/** Save output as a source in the thread's notebook, through the same call as Add sources → Text. */
export async function saveOutputAsSource(
  notebookId: string | null,
  tool: string,
  text: string,
): Promise<boolean> {
  if (!notebookId) {
    notify({
      level: 'info',
      title: 'Sources live in notebooks',
      body: 'Move this thread into a notebook (right-click it in the sidebar), then save the output.',
    });
    return false;
  }
  if (!text.trim()) {
    notify({ level: 'info', title: 'This step has no output to save' });
    return false;
  }
  const cut = text.length > SOURCE_TEXT_MAX;
  const s = await addText(notebookId, cut ? text.slice(0, SOURCE_TEXT_MAX) : text, outputTitle(tool));
  if (s)
    notify({
      level: 'success',
      title: 'Saved as a source',
      body: cut ? 'The output was long, so the start of it is kept.' : 'It is in this notebook’s Sources.',
    });
  return !!s;
}
