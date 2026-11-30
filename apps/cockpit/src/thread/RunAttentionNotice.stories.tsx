/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: a run that stalled or was interrupted
 *  Ref      |  SB17 (item 2, the states SB16 left) · HO2d · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The notice above the composer, in every state it has:
 *           |  quiet for a while, cut off with nothing done, cut off
 *           |  after some work, held by the resume check, and Retry
 *           |  after review with its lines showing: lines that ask
 *           |  (Retry anyway) and a line that blocks (Check again).
 *  How      |  The notice is given the attention a thread carries and
 *           |  the check it would hold after one press, so the lines
 *           |  show without a request. Nothing here calls Core.
 * ------------------------------------------------------------------
 */

import { ResumeCheck, type RunAttention } from '@nvx/contracts';
import { defineStories, fixture, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { RunAttentionNotice } from './RunAttentionNotice';

const RUN = 'run_gallery';

const attention = (c: StoryCtx, over: Partial<RunAttention>): RunAttention => ({
  run_id: RUN,
  message_id: null,
  state: 'interrupted',
  since: c.ago(4 * 60_000),
  ...over,
});

const line = (
  code: ResumeCheck['lines'][number]['code'],
  severity: 'blocks' | 'asks',
  text: string,
  todo: string,
  subject: string | null,
) => ({ code, severity, text, todo, subject });

const check = (c: StoryCtx, over: Record<string, unknown>): ResumeCheck =>
  fixture(ResumeCheck, {
    run_id: RUN,
    thread_id: 'thr_gallery',
    checked_at: c.ago(30_000),
    status: 'interrupted',
    clear: false,
    lines: [],
    may_have_run: [],
    regated: [],
    can_resume: true,
    needs_folder: false,
    ...over,
  });

const effects = (c: StoryCtx) => [
  {
    kind: 'file' as const,
    step: 1,
    tool: 'fs.write',
    label: c.hard ? c.str.path : 'Wrote src/login.ts',
    state: 'done' as const,
    approved: true,
  },
  {
    kind: 'tool' as const,
    step: 2,
    tool: 'shell.run',
    label: 'Ran the login tests',
    state: 'started' as const,
    approved: true,
  },
];

function notice(c: StoryCtx, a: RunAttention, held?: ResumeCheck) {
  return (
    <div className="thread" style={{ padding: 8, minWidth: 0 }}>
      <RunAttentionNotice attention={a} check={held ?? null} />
    </div>
  );
}

export default defineStories({
  id: 'thread.run-attention',
  title: 'A run that stalled or was cut off',
  minTile: [260, 160],
  maturity: 'draft',
  meta: { layer: 3, intent: 'inspect', attention: 'high' },
  states: {
    loading: na('The notice is drawn from the thread that is already loaded; it never waits.'),
    empty: na('With nothing to say the notice draws nothing.'),
    error: na('Retry after review answers with the check again, not an error screen.'),
    partial: {
      // Cut off after some work: what it had done sits behind a disclosure.
      render: (c) =>
        notice(c, attention(c, { effects: effects(c), effects_total: c.hard ? 12 : 2 }), undefined),
    },
    cancelled: na('Stop ends the run, and the notice goes with it.'),
    offline: na('The buttons report their own failure; the notice stays as it is.'),
    private: na('The notice names steps, not their content, so a private thread reads the same.'),
    noKey: na('Retrying uses the model the run already had.'),
    overBudget: na('The notice does not show spend.'),
    modelUnavailable: na('The resume check names a model that changed as one of its lines.'),

    // RL7: no progress for a while. Wait or Stop.
    stalled: (c) => notice(c, attention(c, { state: 'stalled', idle_s: 240 })),
    // Cut off before anything was done: safe to try again.
    nothingDone: (c) => notice(c, attention(c, { effects: [], effects_total: 0 })),
    // SB16: the resume check held the run back after a restart.
    held: (c) => notice(c, attention(c, { effects: effects(c), effects_total: 2, held: 1 })),
    // HO2d: Retry after review was pressed. The lines ask: a second press says Retry anyway.
    retryLinesAsk: (c) =>
      notice(
        c,
        attention(c, { effects: effects(c), effects_total: 2 }),
        check(c, {
          clear: false,
          can_resume: true,
          lines: [
            line(
              'file_changed',
              'asks',
              c.hard
                ? `${c.str.unbroken} is not the file the run left. It was changed after the run.`
                : 'src/login.ts is not the file the run left. It was changed after the run.',
              'The file on disk wins. Read it again before the run builds on it.',
              'src/login.ts',
            ),
            line(
              'may_have_run',
              'asks',
              'Ran the login tests may have run before it was cut off.',
              'Look at what it did, then decide whether to run it again.',
              'shell.run',
            ),
          ],
        }),
      ),
    // A line that blocks: nothing goes on until it is dealt with, and the button says Check again.
    retryLineBlocks: (c) =>
      notice(
        c,
        attention(c, { effects: effects(c), effects_total: 2 }),
        check(c, {
          clear: false,
          can_resume: false,
          lines: [
            line(
              'thread_busy',
              'blocks',
              'Something else is writing in this thread right now.',
              'Stop it or wait for it to finish, then check again.',
              null,
            ),
            line(
              'file_changed',
              'asks',
              'src/session.ts is not the file the run left. It was changed after the run.',
              'The file on disk wins. Read it again before the run builds on it.',
              'src/session.ts',
            ),
          ],
        }),
      ),
  },
});
