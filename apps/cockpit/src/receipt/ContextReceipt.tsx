/**
 * ------------------------------------------------------------------
 *  Title    |  What went into this answer (M11)
 *  Ref      |  docs/api.md (Context receipts) · DESIGN.md §6.5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The Why panel's quiet account of how the context was
 *           |  packed: the mode and the room, then each section
 *           |  (your rules, facts, recent work, passages from
 *           |  sources) with what went in and what was left out and
 *           |  why. Counts are always shown; the lines open on
 *           |  request.
 *  How      |  Reads GET /messages/:id/context. A note is shown in its
 *           |  own words, read from its file as it reads now (a
 *           |  receipt never stores the words); a passage by its
 *           |  source and page. An answer with no receipt (written
 *           |  before this, or by Claude Code in a terminal) shows
 *           |  nothing: the section is simply absent.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import {
  type ContextItem,
  type ContextLeftOut,
  type ContextMode,
  type ContextModeReason,
  type ContextReceipt,
  ContextReceipt as ContextReceiptShape,
  type ContextSection,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { useMemoryFile } from '../memory/api';

export const contextKeys = { receipt: (id: string) => ['context-receipt', id] as const };

/** The receipt of one answer; an answer with none (a 404) is not an error here, just nothing to show. */
export function useContextReceipt(messageId: string | null | undefined) {
  return useQuery({
    queryKey: contextKeys.receipt(messageId ?? 'none'),
    enabled: Boolean(messageId),
    staleTime: 60_000,
    retry: false,
    queryFn: () => api.get<ContextReceipt>(`/messages/${messageId}/context`, ContextReceiptShape),
  });
}

const n = (v: number) => v.toLocaleString('en-GB');

const MODE_WORDS: Record<ContextMode, string> = {
  minimal: 'Minimal',
  balanced: 'Balanced',
  deep: 'Deep',
  handoff: 'Handover',
};

const WHY_MODE: Record<ContextModeReason, string> = {
  default: '',
  deep_job: ', for a harder question',
  handoff: ', because this thread was handed over',
  small_window: ', because this model’s window is small',
};

const SECTION_WORDS: Record<ContextSection, string> = {
  rules: 'Your rules',
  facts: 'Facts',
  recent: 'Recent work',
  evidence: 'Passages from your sources',
};

export const LEFT_OUT_WORDS: Record<ContextLeftOut, string> = {
  budget: 'Did not fit',
  low_score: 'Scored far below the best',
  scope: 'A scope keeps it out',
  private: 'This notebook is private',
  state: 'Out of date or contradicted',
  duplicate: 'Already said',
};

/** The line the section's fold shows before it is opened. */
export function contextLabel(r: ContextReceipt): string {
  const out = r.counts.left_out;
  return `${n(r.counts.included)} used${out ? `, ${n(out)} left out` : ''}`;
}

const clip = (t: string, max = 100) => {
  const s = t.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

/** A note in its own words, as its file reads now. */
function NoteWords({ item }: { item: ContextItem }) {
  const at = item.id.indexOf('#');
  const file = useMemoryFile(at > 0 ? item.id.slice(0, at) : null);
  const key = item.id.slice(at + 1);
  const text = file.data?.entries.find((e) => e.key === key)?.text;
  if (text) return <span dir="auto">{clip(text)}</span>;
  return <span className="mute">{file.isPending ? '…' : 'An entry since edited or removed'}</span>;
}

function Label({ item }: { item: ContextItem }) {
  if (item.part === 'task') return <span>The task state</span>;
  if (item.part === 'evidence')
    return (
      <span dir="auto" title={item.id}>
        {item.marker ? `[${item.marker}] ` : ''}
        {item.source}
        {item.page != null ? `, p. ${item.page}` : ''}
      </span>
    );
  // RX1: from another conversation, a skill or what has been learned: say where it came from.
  if (item.part === 'retrieval') return <span dir="auto">{item.source}</span>;
  // Memory was not read at all for this turn: one line says why (the reason is on the right).
  if (!item.id.includes('#')) return <span>Memory</span>;
  return <NoteWords item={item} />;
}

const STATE_WORDS: Partial<Record<ContextItem['state'], string>> = {
  suggested: 'unconfirmed',
  disputed: 'disputed',
  stale: 'out of date',
  refuted: 'taken back',
  superseded: 'replaced',
  summary: 'summary',
  linked: 'linked notebook',
};

function reasonWords(item: ContextItem): string {
  const memoryAsAWhole = !item.id.includes('#') && item.part !== 'retrieval';
  if (item.reason === 'scope' && memoryAsAWhole) return 'Memory is switched off for this thread';
  if (item.reason === 'private' && memoryAsAWhole) return 'This notebook is private, so memory stays out';
  return item.reason ? LEFT_OUT_WORDS[item.reason] : '';
}

function Line({ item }: { item: ContextItem }) {
  const state = STATE_WORDS[item.state];
  return (
    <li data-left={item.included ? undefined : ''}>
      <span className="rc-ctx__what">
        <Label item={item} />
      </span>
      <span className="mute rc-ctx__meta">
        {item.form === 'line' ? 'listed as one line' : null}
        {item.form === 'line' && state ? ', ' : null}
        {state}
        {item.score !== null ? (
          <span data-num title="The score it ranked by">
            {' '}
            {item.score.toFixed(2)}
          </span>
        ) : null}
        {item.tokens ? (
          <span data-num title="About this many tokens">
            {' '}
            {n(item.tokens)} tok
          </span>
        ) : null}
      </span>
      {item.included ? null : <span className="rc-ctx__why">{reasonWords(item)}</span>}
    </li>
  );
}

const SHOWN = 6;

function Group({
  title,
  line,
  items,
}: {
  title: string;
  line: ContextReceipt['sections'][number];
  items: ContextItem[];
}) {
  const [all, setAll] = useState(false);
  const kept = items.filter((i) => i.included);
  const left = items.filter((i) => !i.included);
  const cut = (xs: ContextItem[]) => (all ? xs : xs.slice(0, SHOWN));
  const hidden = kept.length - cut(kept).length + (left.length - cut(left).length);
  return (
    <section className="rc-ctx__group">
      <h5 className="rc-ctx__h">
        {title}
        <span className="mute" data-num>
          {' '}
          {n(line.used)}
          {line.budget ? ` of ${n(line.budget)}` : ''} tokens
        </span>
      </h5>
      <ul className="rc-ctx__items">
        {cut(kept).map((i) => (
          <Line key={`${i.part}-${i.id}`} item={i} />
        ))}
        {cut(left).map((i) => (
          <Line key={`${i.part}-${i.id}-out`} item={i} />
        ))}
      </ul>
      {hidden > 0 ? (
        <Button type="button" variant="link-quiet" onClick={() => setAll(true)}>
          Show {n(hidden)} more
        </Button>
      ) : null}
    </section>
  );
}

/** The receipt drawn from data: the mode line, then each section that has anything to say. */
export function ContextReceiptView({ receipt }: { receipt: ContextReceipt }) {
  const r = receipt;
  const groups = r.sections
    .map((line) => ({
      line,
      items: r.items.filter((i) => i.section === line.section),
    }))
    .filter((g) => g.items.length > 0 || g.line.included + g.line.left_out > 0);
  return (
    <div className="rc-ctx">
      <p className="mute rc__note">
        {MODE_WORDS[r.mode]} mode{WHY_MODE[r.mode_reason]}
        {r.window ? (
          <>
            : <span data-num>{n(r.room)}</span> of this model’s <span data-num>{n(r.window)}</span> tokens
            were set aside for notes and passages.
          </>
        ) : (
          '.'
        )}
      </p>
      {groups.length === 0 ? (
        <p className="mute rc__note">Nothing was added to this answer’s context.</p>
      ) : (
        groups.map((g) => (
          <Group key={g.line.section} title={SECTION_WORDS[g.line.section]} line={g.line} items={g.items} />
        ))
      )}
      {r.not_listed > 0 ? (
        <p className="mute rc__note">
          <span data-num>{n(r.not_listed)}</span> more are counted above but not listed.
        </p>
      ) : null}
    </div>
  );
}
