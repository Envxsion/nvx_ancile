/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: comments that instruct agents
 *  Ref      |  NK2a · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two comments written and not yet sent (with the one
 *           |  button that sends them to an agent), a batch sent
 *           |  (each marked, still open until you resolve it), the
 *           |  composer open on selected words, and a note with
 *           |  no comments.
 *  How      |  CommentsPanel is drawn from the comments it is given.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { CommentsPanel } from './Comments';
import { agent, comment, NOTE_ID, NOTEBOOK_ID } from './notes.fixtures';

const target = { id: NOTE_ID, notebook_id: NOTEBOOK_ID };

function panel(
  comments: ReturnType<typeof comment>[],
  opts: { anchor?: string | null; composing?: boolean } = {},
) {
  return (
    <div style={{ padding: 12, minWidth: 0, fontSize: 'var(--t-small)' }}>
      <CommentsPanel
        note={target}
        comments={comments}
        anchor={opts.anchor ?? null}
        composing={opts.composing ?? false}
        onCompose={() => undefined}
        onClearAnchor={() => undefined}
      />
    </div>
  );
}

const two = (c: StoryCtx, sent: boolean) => [
  comment(c, sent ? { run_id: 'run_gallery_2', sent_at: c.ago(60_000) } : {}),
  comment(c, {
    id: 'ncm_2',
    body: c.hard ? c.str.paragraph : 'Is 9 the right reading for this pump?',
    anchor: 'gauge reads 9',
    ...(sent ? { run_id: 'run_gallery_2', sent_at: c.ago(60_000) } : {}),
  }),
];

export default defineStories({
  id: 'notes.comments',
  title: 'Comments that instruct agents',
  minTile: [300, 400],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'medium', loaded: 'unsent' },
  states: {
    loading: na('The comments come with the note’s briefing; the panel is drawn once it is read.'),
    empty: (c) => {
      void c;
      return panel([]);
    },
    error: na('A comment that Core refuses is reported in a toast, with what to do; the panel is unchanged.'),
    partial: na('A comment is whole text.'),
    cancelled: na('Cancel closes the composer and keeps nothing; sending is one call.'),
    offline: na('Offline the comment you wrote stays in the box and the toast says Core did not answer.'),
    private: na('Notes stay on this computer; a comment is sent to a model only when you press Send.'),
    noKey: na('Sending uses the default model route; with no key the toast says which model needs one.'),
    overBudget: na('Sending asks the budget like any run does (see the budget stories).'),
    modelUnavailable: na('Sending names the model that is not ready, like every message.'),
    unsent: (c) => panel(two(c, false)),
    commentBatchSent: (c) => panel(two(c, true)),
    composing: (c) => panel(two(c, false), { anchor: 'check the seal', composing: true }),
    fromAnAgent: (c) =>
      panel([
        comment(c, { id: 'ncm_ag', author: agent(), body: 'This step may be missing a safety check.' }),
      ]),
  },
});
