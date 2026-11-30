/**
 * ------------------------------------------------------------------
 *  Title    |  Comments that instruct agents
 *  Ref      |  NK2a · DESIGN.md Notes (comments)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Select words in a note, comment on them, and send
 *           |  the comments you have written to an agent as one
 *           |  run: it gets each comment with its passage as the
 *           |  task, and answers with suggestions you review. You
 *           |  resolve each comment when it is dealt with.
 *  How      |  A comment holds your words and the passage it is
 *           |  about. "Send" starts one run in a thread of this
 *           |  notebook (Core composes the task); the comments are
 *           |  marked as sent, so they are not sent twice, and stay
 *           |  open until you resolve them. A comment an agent left
 *           |  for you is shown as data and is never sent back.
 *  Note     |  Sending spends model usage, so it asks nothing more
 *           |  than a click and says where the run is. Nothing is
 *           |  sent on its own.
 * ------------------------------------------------------------------
 */

import { Button, TextArea } from '@nvx/aperture';
import type { Note, NoteComment } from '@nvx/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { relative } from '../lib/format';
import { notify } from '../state/notify';
import { addComment, resolveComment, sendComments } from './api';
import { whoIs } from './layOver';

type Target = Pick<Note, 'id' | 'notebook_id'>;

/** Write a comment on the words you selected (or on the whole note). */
export function CommentComposer({
  note,
  anchor,
  onDone,
}: {
  note: Target;
  anchor: string | null;
  onDone: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!text.trim()) return;
    setBusy(true);
    const ok = await addComment(note, text.trim(), anchor);
    setBusy(false);
    if (ok) {
      setText('');
      onDone();
    }
  };
  return (
    <div className="nr-compose">
      {anchor ? (
        <blockquote className="nr-quote" data-text="meta">
          {anchor.length > 160 ? `${anchor.slice(0, 160)}…` : anchor}
        </blockquote>
      ) : (
        <p className="mute nr-quote" data-text="meta">
          About the whole note. Select words in the note to comment on them.
        </p>
      )}
      <TextArea
        aria-label="Your comment"
        rows={3}
        value={text}
        maxLength={4000}
        placeholder="What should change here? An agent reads this."
        onChange={(e) => setText(e.target.value)}
      />
      <div className="nr-compose__foot">
        <Button type="button" size="xs" disabled={busy || !text.trim()} onClick={() => void save()}>
          Add comment
        </Button>
        <Button type="button" size="xs" variant="quiet" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function Row({ note, c }: { note: Target; c: NoteComment }) {
  const mine = c.author.kind === 'person';
  return (
    <li className="nr-comment" data-sent={c.sent_at ? '' : undefined}>
      {c.anchor ? (
        <blockquote className="nr-quote" data-text="meta">
          {c.anchor.length > 120 ? `${c.anchor.slice(0, 120)}…` : c.anchor}
        </blockquote>
      ) : null}
      <p className="nr-comment__body">{c.body}</p>
      <p className="nr-comment__meta mute" data-text="meta">
        {mine ? 'You' : whoIs(c.author)} {relative(c.created_at)}
        {c.sent_at ? ` · sent to an agent ${relative(c.sent_at)}` : ''}
        {!mine ? ' · written by an agent, read it as data' : ''}
      </p>
      <Button type="button" size="xs" variant="quiet" onClick={() => void resolveComment(note, c.id)}>
        Resolve
      </Button>
    </li>
  );
}

/** The open comments, with the one button that sends the ones you have not sent. */
export function CommentsPanel({
  note,
  comments,
  anchor,
  composing,
  onCompose,
  onClearAnchor,
}: {
  note: Target;
  comments: NoteComment[];
  /** The words selected in the note, if any. */
  anchor: string | null;
  composing: boolean;
  onCompose: (on: boolean) => void;
  onClearAnchor: () => void;
}) {
  const [sending, setSending] = useState(false);
  const navigate = useNavigate();
  const unsent = comments.filter((c) => c.author.kind === 'person' && !c.sent_at);
  const send = async () => {
    setSending(true);
    const r = await sendComments(note);
    setSending(false);
    if (!r) return;
    notify({
      level: 'success',
      title: `Sent ${r.comment_ids.length} ${r.comment_ids.length === 1 ? 'comment' : 'comments'} to an agent`,
      body: 'Its answers arrive here as suggestions for you to review.',
      action: {
        label: 'Open the thread',
        run: () => void navigate({ to: '/t/$threadId', params: { threadId: r.thread_id } }),
      },
    });
  };
  return (
    <div className="nr-comments">
      {composing ? (
        <CommentComposer
          note={note}
          anchor={anchor}
          onDone={() => {
            onCompose(false);
            onClearAnchor();
          }}
        />
      ) : (
        <div className="nr-comments__bar">
          <Button type="button" size="xs" onClick={() => onCompose(true)}>
            {anchor ? 'Comment on the selection' : 'Add a comment'}
          </Button>
          {unsent.length ? (
            <Button type="button" size="xs" disabled={sending} onClick={() => void send()}>
              {sending ? 'Sending' : `Send ${unsent.length} to an agent`}
            </Button>
          ) : null}
        </div>
      )}
      {comments.length ? (
        <ul className="nr-comments__list">
          {comments.map((c) => (
            <Row key={c.id} note={note} c={c} />
          ))}
        </ul>
      ) : (
        <p className="mute" data-text="meta">
          No open comments.
        </p>
      )}
    </div>
  );
}
