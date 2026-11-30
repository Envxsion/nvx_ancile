/**
 * ------------------------------------------------------------------
 *  Title    |  The conversation list
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every loaded message of the path, in order, costing
 *           |  only what is near the screen.
 *  How      |  Each row is a LazyRow: the last few, anything live and
 *           |  the message jumped to are drawn at once; the rest as
 *           |  plain text until they come near (LazyRow.tsx). Rows are
 *           |  memoised on the message object, which React Query keeps
 *           |  the same while the message is unchanged, so a streaming
 *           |  answer re-renders itself and not the thread.
 * ------------------------------------------------------------------
 */

import { Fragment, memo, type RefObject, useMemo } from 'react';
import { CcEventRow } from '../claudecode/ThreadMarker';
import { useRuns } from '../lib/run';
import type { MessageView } from '../lib/types';
import { MailRow, useMailRows, WaitingRow } from '../mail/MailRows';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { useAnswerPublisher } from './answerInView';
import { LazyRoot, LazyRow } from './LazyRow';
import { overlay } from './liveOverlay';
import { Message } from './Message';
import { ModelFilterBar } from './ModelSeam';
import { useModelFilter } from './modelFilter';
import { hiddenUnder, seamsOf } from './modelSeams';
import { ToolCwd } from './ToolSteps';

/** Messages at the end that are always drawn in full (where you read and where it streams). */
export const EAGER_TAIL = 6;

/**
 * One message of the thread. It reads its own run from the store, so a token redraws this row
 * and nothing else (ROADMAP P2); the rest of the list is untouched.
 */
const ListRow = memo(function ListRow({
  m,
  threadId,
  tail,
  selected,
  onSelect,
  jump,
  flash,
  showModel,
  seam,
}: {
  showModel: boolean;
  /** The answering model changed here (MI1): the header carries the seam. */
  seam: boolean;
  flash: boolean;
  m: MessageView;
  threadId: string;
  tail: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
  jump: boolean;
}) {
  const live = useRuns((s) => s.turns[m.id]);
  const row = useMemo(() => overlay(m, live), [m, live]);
  const waiting = !!live && !live.done && (!!live.approvalId || live.status === 'waiting_approval');
  const eager = tail || !!live || row.status === 'streaming' || row.status === 'pending' || selected || jump;
  return (
    <LazyRow m={row} eager={eager}>
      {() => (
        <ErrorBoundary scope="message" label={row.role}>
          <Message
            m={row}
            threadId={threadId}
            selected={selected}
            onSelect={onSelect}
            waiting={waiting}
            liveModelName={live?.modelName ?? null}
            approvalId={live?.approvalId ?? null}
            approvals={live?.approvals}
            showModel={showModel}
            seam={seam}
            flash={flash}
          />
        </ErrorBoundary>
      )}
    </LazyRow>
  );
});

export const MessageList = memo(function MessageList({
  messages,
  threadId,
  selected,
  onSelect,
  jumpTo,
  flash = null,
  cwd,
  scroller,
}: {
  messages: MessageView[];
  threadId: string;
  selected: string | null;
  onSelect: (id: string) => void;
  jumpTo: string | null;
  /** The message the address pointed at, marked for a moment. */
  flash?: string | null;
  cwd: string | null;
  scroller: RefObject<HTMLElement | null>;
}) {
  const eagerFrom = messages.length - EAGER_TAIL;
  // UX1a: the side space follows the answer in view while a pane beside the thread asks it to.
  useAnswerPublisher(messages, threadId, scroller);
  // MI1: "Show only <model>" hides the other models' answers (and the questions only they answered).
  const only = useModelFilter((s) => s.byThread[threadId] ?? null);
  const hidden = useMemo(() => hiddenUnder(messages, only), [messages, only]);
  // A seam line where the answering model changes; none while a filter shows one model.
  const seams = useMemo(() => (only ? new Map() : seamsOf(messages, hidden)), [messages, hidden, only]);
  // AM1: what other threads' agents left for this one: each message just before the question that read it.
  const mail = useMailRows(threadId);
  // The model is named only on the first answer and where it changes.
  let lastModel: string | null | undefined;
  return (
    <LazyRoot scroller={scroller}>
      <ToolCwd.Provider value={cwd}>
        <ol className="thread__messages" aria-label="Conversation">
          {only ? <ModelFilterBar threadId={threadId} modelId={only} /> : null}
          {messages.map((m, i) => {
            // Tool results already drawn in the answer before them.
            if (m.folded || hidden.has(m.id)) return null;
            // Claude Code's commands, notices and compactions: quiet rows, not bubbles.
            if (m.cc)
              return (
                <li key={m.id} data-mid={m.id} data-cc={m.cc.kind}>
                  <CcEventRow e={m.cc} />
                </li>
              );
            const showModel = m.role !== 'assistant' || lastModel === undefined || lastModel !== m.modelId;
            if (m.role === 'assistant') lastModel = m.modelId;
            return (
              <Fragment key={m.id}>
                {mail.before.get(m.id)?.map((x) => (
                  <MailRow key={x.id} m={x} />
                ))}
                <ListRow
                  showModel={showModel}
                  seam={seams.has(m.id)}
                  m={m}
                  threadId={threadId}
                  tail={i >= eagerFrom}
                  selected={selected === m.id}
                  onSelect={onSelect}
                  jump={jumpTo === m.id}
                  flash={flash === m.id}
                />
              </Fragment>
            );
          })}
          <WaitingRow items={mail.waiting} />
        </ol>
      </ToolCwd.Provider>
    </LazyRoot>
  );
});
