/**
 * ------------------------------------------------------------------
 *  Title    |  Where an answer's context receipt is kept
 *  Ref      |  M11 · migration 0087 · docs/api.md (Context receipts)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep, per answer, what the compiler decided for each
 *           |  read of the turn, and put the parts together into one
 *           |  receipt when it is asked for.
 *  How      |  A turn reads memory twice (the notes that do not
 *           |  depend on the question, then those that do), the
 *           |  sources once, and the task state once. Each read is
 *           |  written as it happens, replacing its own earlier
 *           |  write, so a retried step never counts twice and a
 *           |  turn that stops half way still has its first reads.
 *           |  `assembleReceipt` is pure: it joins the parts, counts
 *           |  every line, then keeps the lines that matter (all that
 *           |  went in, up to a cap, and the best of the rest).
 *  Note     |  Never the text of a note or a passage. Deleted with
 *           |  its thread (threads/purge-plan.ts).
 *           |  TODO(phase-5): drop receipts older than 90 days.
 * ------------------------------------------------------------------
 */

import {
  type ContextItem,
  type ContextPart,
  type ContextPartWrite,
  type ContextReceipt,
  type ContextSection,
  type ContextSectionLine,
  MAX_RECEIPT_INCLUDED,
  MAX_RECEIPT_LEFT_OUT,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import { pgSafe } from '../db/json';
import { SECTIONS } from './table';

export interface ReceiptRow {
  message_id: string;
  thread_id: string;
  trace_id: string;
  parts: Partial<Record<ContextPart, ContextPartWrite>>;
  created_at: string;
  updated_at: string;
}

export interface ReceiptStore {
  /** Write one read of a turn, replacing that read's earlier write. */
  putPart(a: { messageId: string; threadId: string; traceId: string }, w: ContextPartWrite): Promise<void>;
  get(messageId: string): Promise<ReceiptRow | null>;
}

export class MemoryReceiptStore implements ReceiptStore {
  readonly rows = new Map<string, ReceiptRow>();

  async putPart(a: { messageId: string; threadId: string; traceId: string }, w: ContextPartWrite) {
    const now = new Date().toISOString();
    const row = this.rows.get(a.messageId) ?? {
      message_id: a.messageId,
      thread_id: a.threadId,
      trace_id: a.traceId,
      parts: {},
      created_at: now,
      updated_at: now,
    };
    row.parts[w.part] = structuredClone(w);
    row.updated_at = now;
    if (!row.trace_id && a.traceId) row.trace_id = a.traceId;
    this.rows.set(a.messageId, row);
  }

  async get(messageId: string) {
    const r = this.rows.get(messageId);
    return r ? structuredClone(r) : null;
  }
}

const iso = (d: Date | string) => new Date(d).toISOString();

export class PgReceiptStore implements ReceiptStore {
  constructor(private readonly sql: Sql) {}

  async putPart(a: { messageId: string; threadId: string; traceId: string }, w: ContextPartWrite) {
    // One statement: two reads of a turn that finish together each replace only their own key.
    await this.sql`
      insert into core.context_receipts (message_id, thread_id, trace_id, parts)
      values (${a.messageId}, ${a.threadId}, ${a.traceId},
        jsonb_build_object(${w.part}::text, ${this.sql.json(pgSafe(w) as never)}))
      on conflict (message_id) do update set
        parts = core.context_receipts.parts || excluded.parts,
        trace_id = case when core.context_receipts.trace_id = '' then excluded.trace_id
                        else core.context_receipts.trace_id end,
        updated_at = now()`;
  }

  async get(messageId: string) {
    const [r] = await this.sql<
      {
        message_id: string;
        thread_id: string;
        trace_id: string;
        parts: ReceiptRow['parts'];
        created_at: Date;
        updated_at: Date;
      }[]
    >`select message_id, thread_id, trace_id, parts, created_at, updated_at
      from core.context_receipts where message_id = ${messageId}`;
    return r ? { ...r, created_at: iso(r.created_at), updated_at: iso(r.updated_at) } : null;
  }
}

/**
 * The parts of a turn as one receipt. When a turn read its memory in two parts (the frozen start and the
 * notes for the question) those are what went in; a turn that read it whole (an older layout, a flow) has the
 * one read.
 */
export function assembleReceipt(row: ReceiptRow): ContextReceipt {
  const parts = Object.values(row.parts).filter((p): p is ContextPartWrite => !!p);
  const header =
    row.parts.evidence ??
    row.parts.memory ??
    row.parts.ranked ??
    row.parts.task ??
    row.parts.retrieval ??
    parts[0];
  const all: ContextItem[] = parts.flatMap((p) => p.items);
  const budgets: Record<ContextSection, number> = { rules: 0, facts: 0, recent: 0, evidence: 0 };
  for (const p of parts) for (const s of SECTIONS) budgets[s] += p.budgets[s] ?? 0;

  const sections: ContextSectionLine[] = SECTIONS.map((section) => {
    const own = all.filter((i) => i.section === section);
    return {
      section,
      budget: budgets[section],
      used: own.filter((i) => i.included).reduce((n, i) => n + i.tokens, 0),
      included: own.filter((i) => i.included).length,
      left_out: own.filter((i) => !i.included).length,
    };
  });
  const by_reason: Record<string, number> = {};
  for (const i of all) if (!i.included && i.reason) by_reason[i.reason] = (by_reason[i.reason] ?? 0) + 1;

  // Authority first; kept lines, then the left-out ones by score.
  const rank = (i: ContextItem) => SECTIONS.indexOf(i.section);
  const kept = all.filter((i) => i.included).sort((a, b) => rank(a) - rank(b));
  const out = all
    .filter((i) => !i.included)
    .sort((a, b) => rank(a) - rank(b) || (b.score ?? 0) - (a.score ?? 0));
  const items = [...kept.slice(0, MAX_RECEIPT_INCLUDED), ...out.slice(0, MAX_RECEIPT_LEFT_OUT)];
  return {
    message_id: row.message_id,
    thread_id: row.thread_id,
    trace_id: row.trace_id,
    mode: header?.mode ?? 'balanced',
    mode_reason: header?.mode_reason ?? 'default',
    window: header?.window ?? 0,
    room: header?.room ?? 0,
    sections,
    items,
    counts: { included: kept.length, left_out: out.length, by_reason },
    not_listed: all.length - items.length,
    // RX1: which stores were asked, which were left out and why (older answers have none).
    ...(row.parts.retrieval?.retrieval && { retrieval: row.parts.retrieval.retrieval }),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
