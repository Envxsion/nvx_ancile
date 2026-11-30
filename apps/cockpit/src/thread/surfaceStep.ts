/**
 * ------------------------------------------------------------------
 *  Title    |  The surface_emit step, in plain words
 *  Ref      |  roadmap DI1 · PX3 item 3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The step for the tool that draws a card reads as one
 *           |  plain line ("Drew a chart", "Asked a question", "Showed
 *           |  a plan"), never the tool's own answer ("ok: true ·
 *           |  block: ```ancile-surface"), which is for the model.
 *  How      |  surfaceStepVerb() maps the kind in the call's arguments
 *           |  and the step's state to the line; ToolSteps.describe
 *           |  uses it and ToolSteps.resultLine says nothing under it.
 *  Note     |  The card itself sits right under the step in the
 *           |  thread, so the step needs no second line.
 * ------------------------------------------------------------------
 */

export const SURFACE_TOOL = 'surface_emit';

/** [done, doing, what it is, for "Tried ..."] by kind. */
const WORDS: Record<string, [string, string, string]> = {
  chart: ['Drew a chart', 'Drawing a chart', 'a chart'],
  table: ['Drew a table', 'Drawing a table', 'a table'],
  timeline: ['Drew a timeline', 'Drawing a timeline', 'a timeline'],
  figures: ['Showed figures', 'Working out figures', 'figures'],
  diagram: ['Drew a diagram', 'Drawing a diagram', 'a diagram'],
  choices: ['Asked a question', 'Asking a question', 'a question'],
  form: ['Showed a form', 'Setting out a form', 'a form'],
  compare: ['Showed a comparison', 'Setting out a comparison', 'a comparison'],
  action: ['Suggested an action', 'Suggesting an action', 'an action'],
  plan: ['Showed a plan', 'Writing a plan', 'a plan'],
  changes: ['Showed the changes', 'Reading the changes', 'the changes'],
  schedule: ['Proposed a schedule', 'Proposing a schedule', 'a schedule'],
  memory: ['Proposed something to remember', 'Proposing something to remember', 'something to remember'],
};

type State = 'running' | 'waiting' | 'ok' | 'failed' | 'declined';

/** The one plain line for a surface_emit step. */
export function surfaceStepVerb(args: unknown, state: State): string {
  const a = (args && typeof args === 'object' ? args : {}) as { kind?: unknown; spec?: unknown };
  // GEN2: a call still being written arrives as the text so far; its kind reads as soon as it is named.
  const named = typeof args === 'string' ? /"kind"\s*:\s*"([a-z0-9_-]{1,24})"/i.exec(args)?.[1] : undefined;
  const kind = typeof a.kind === 'string' ? a.kind : (named?.toLowerCase() ?? '');
  if (kind === '?') return state === 'running' ? 'Checking what can be drawn' : 'Checked what can be drawn';
  const w = WORDS[kind];
  const what = w?.[2] ?? 'a card';
  if (w && a.spec === undefined && state === 'ok') return `Read how to draw ${what}`;
  switch (state) {
    case 'running':
      return w?.[1] ?? 'Drawing a card';
    case 'waiting':
      return `Waiting on ${what}`;
    case 'failed':
      return `Tried ${what}`;
    case 'declined':
      return `Did not draw ${what}`;
    default:
      return w?.[0] ?? 'Drew a card';
  }
}
