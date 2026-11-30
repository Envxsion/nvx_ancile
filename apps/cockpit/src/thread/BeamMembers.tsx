/**
 * ------------------------------------------------------------------
 *  Title    |  Beam results under the fused answer
 *  Ref      |  DESIGN.md §9 (Beam, B2) · contracts proai.ts BeamResultMember
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Under a fused answer, one quiet line says how many
 *           |  answers it was made from. Opened, each answer is a row
 *           |  (who, how long, what it cost, how it ended); a row opens
 *           |  to that answer, written out like every other answer, with
 *           |  "Branch from this answer". A member that failed opens to
 *           |  why, and one a spend cap stopped says so.
 *  How      |  Core writes the members on the fused answer's provenance
 *           |  when the fusing turn starts, so this only reads them. A
 *           |  member's words are fetched when its row opens (its own
 *           |  message, one call), never with the thread. Older beams
 *           |  have no members and show nothing here: their answers
 *           |  stay versions of the reply and in Beam's own dialog.
 *  Note     |  Quiet (QU1): closed, the whole thing is one line the
 *           |  height of a button. A failure's reason is Core's own
 *           |  words (title and hint), never a provider's raw text.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { proai, type ThreadPath } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api } from '../lib/api';
import { branchHere } from '../lib/branching';
import { keys } from '../lib/data';
import { modelName, usd } from '../lib/format';
import { queryClient } from '../lib/query';
import type { ThreadView } from '../lib/types';
import { secondsWords } from '../receipt/figures';
import { Icon } from '../ui/Icon';
import { Parts } from './Parts';

type Member = proai.BeamResultMember;

/** The members Core wrote on a fused answer; nothing for any other message or for an older beam. */
export function beamMembersOf(provenance: unknown): Member[] {
  const raw = (provenance as { beam?: { members?: unknown } } | undefined)?.beam;
  // Almost every message has no beam: leave before parsing anything.
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.members) || raw.members.length === 0) return [];
  const parsed = proai.BeamProvenance.safeParse(raw);
  if (!parsed.success || parsed.data.role !== 'fused') return [];
  return parsed.data.members ?? [];
}

/** The line a closed beam reads as: "Fused from 2 answers · 1 could not answer". */
export function beamSummary(members: readonly Member[]): string {
  const done = members.filter((m) => m.outcome === 'done').length;
  const failed = members.filter((m) => m.outcome === 'failed').length;
  const stopped = members.filter((m) => m.outcome === 'stopped').length;
  return [
    `Fused from ${done} ${done === 1 ? 'answer' : 'answers'}`,
    failed ? `${failed} could not answer` : null,
    stopped ? `${stopped} stopped` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** What a row says at the end: time and cost, whichever were measured. */
function figures(m: Member): string {
  return [m.ms !== null ? secondsWords(m.ms) : null, m.cost_usd !== null ? usd(m.cost_usd, 3) : null]
    .filter(Boolean)
    .join(' · ');
}

/** The tag that says how a member that did not answer ended, in a few words. */
function endWords(m: Member): string | null {
  if (m.outcome === 'done') return null;
  if (m.capped) return 'Stopped at your spend cap';
  return m.outcome === 'stopped' ? 'Stopped' : 'Could not answer';
}

function MemberBody({ threadId, m }: { threadId: string; m: Member }) {
  // A member you stopped keeps what it had written; one that failed has no words to load.
  const hasWords = m.outcome !== 'failed';
  // The member's own message, alone: the path to it, last page of one.
  const q = useQuery({
    queryKey: ['beam-member', threadId, m.message_id],
    queryFn: () =>
      api.get<ThreadPath>(
        `/threads/${threadId}/path?head=${encodeURIComponent(m.message_id)}&exact=1&limit=1`,
      ),
    enabled: hasWords,
    // A failure is said at once; the person asks again with Try again.
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const message = q.data?.messages.find((x) => x.id === m.message_id);
  const branch = () =>
    void branchHere(threadId, m.message_id, {
      previousHead: queryClient.getQueryData<ThreadView>(keys.thread(threadId))?.messages.at(-1)?.id ?? null,
    });

  if (!hasWords)
    return (
      <div className="beamres__why">
        <p className="beamres__why-title">{m.why?.title ?? 'It could not answer.'}</p>
        {m.why?.hint ? <p className="mute">{m.why.hint}</p> : null}
        {m.capped ? <p className="mute">It stopped before any money was spent on it.</p> : null}
      </div>
    );

  return (
    <div className="beamres__answer">
      {m.outcome === 'stopped' ? (
        <p className="beamres__note mute">
          You stopped this one before it finished. This is what it had written.
        </p>
      ) : null}
      {m.fell_back_from ? (
        <p className="beamres__note mute">
          {modelName(m.model_id)} answered in place of {modelName(m.fell_back_from)}.
        </p>
      ) : null}
      {q.isLoading ? (
        <p className="mute" role="status">
          Loading the answer
        </p>
      ) : null}
      {q.isError ? (
        <p className="beamres__why-title">
          This answer could not be loaded.{' '}
          <Button type="button" variant="link" onClick={() => void q.refetch()}>
            Try again
          </Button>
        </p>
      ) : null}
      {q.isSuccess && !message ? <p className="mute">This answer has been deleted.</p> : null}
      {message ? (
        <div className="beamres__text md-host" dir="auto">
          <Parts
            parts={message.parts}
            streaming={false}
            waiting={false}
            messageId={message.id}
            threadId={threadId}
          />
        </div>
      ) : null}
      {message && m.outcome === 'done' ? (
        <div className="beamres__foot">
          <Button type="button" size="sm" onClick={branch}>
            <Icon name="branch" size={12} />
            Branch from this answer
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Row({ threadId, m }: { threadId: string; m: Member }) {
  const [open, setOpen] = useState(false);
  const body = useId();
  const end = endWords(m);
  const fig = figures(m);
  return (
    <li
      className="beamres__row"
      data-open={open || undefined}
      data-outcome={m.outcome}
      data-capped={m.capped || undefined}
    >
      <button
        type="button"
        className="beamres__head"
        aria-expanded={open}
        aria-controls={body}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="beamres__label">{m.label}</span>
        <span className="beamres__meta">
          {end ? <span className="beamres__end">{end}</span> : null}
          {m.tool_calls > 0 ? (
            <span className="beamres__tools mute" data-num>
              {m.tool_calls} {m.tool_calls === 1 ? 'tool call' : 'tool calls'}
            </span>
          ) : null}
          {fig ? (
            <span className="beamres__fig mute" data-num>
              {fig}
            </span>
          ) : null}
        </span>
        <Icon name="chevronDown" size={12} className="beamres__chev" />
      </button>
      {open ? (
        <div id={body} className="beamres__body">
          <MemberBody threadId={threadId} m={m} />
        </div>
      ) : null}
    </li>
  );
}

export function BeamMembers({ provenance, threadId }: { provenance: unknown; threadId: string }) {
  const members = beamMembersOf(provenance);
  const [open, setOpen] = useState(false);
  const list = useId();
  if (!members.length) return null;
  const total = members.reduce((n, m) => n + (m.cost_usd ?? 0), 0);
  return (
    <section className="beamres" data-open={open || undefined} aria-label="The answers this was fused from">
      <button
        type="button"
        className="beamres__bar"
        aria-expanded={open}
        aria-controls={list}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="merge" size={12} />
        <span className="beamres__summary">{beamSummary(members)}</span>
        {total > 0 ? (
          <span className="beamres__fig mute" data-num data-text="meta">
            {usd(total, 3)}
          </span>
        ) : null}
        <Icon name="chevronDown" size={12} className="beamres__chev" />
      </button>
      {open ? (
        <ul id={list} className="beamres__list">
          {members.map((m) => (
            <Row key={m.message_id} threadId={threadId} m={m} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
