/**
 * ------------------------------------------------------------------
 *  Title    |  Purge plan
 *  Ref      |  DESIGN.md §8 · ROADMAP TC3 (Trash) · docs/api.md (Trash)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say, table by table, what happens to the rows that point
 *           |  at a thread when the Trash purge removes it for good.
 *  How      |  PURGE_PLAN is a reviewed list, in the order it runs:
 *           |  delete (the thread's own content), detach (keep the
 *           |  row, null the reference), keep-summary (roll the facts
 *           |  up first, then delete: usage) or keep (a plain id with
 *           |  no foreign key, left as it is). purgeThreads() runs it
 *           |  inside the caller's transaction. A test reads the
 *           |  drizzle schema and the migrations and fails when a
 *           |  table that points at threads, messages, branches or
 *           |  runs is missing here, so a new table is never wiped by
 *           |  default and never forgotten.
 *  Note     |  Nothing here is discovered from the database. Memory
 *           |  proposals carry their thread inside evidence (jsonb, no
 *           |  foreign key) and M3 shows "learned in a thread that was
 *           |  deleted", so they are not touched.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import { archiveUsage } from '../usage/archive';

export type PurgeAction = 'delete' | 'detach' | 'keep-summary' | 'keep';

/** How a table's rows are found from the thread ids being purged. */
export type PurgeBy = 'thread' | 'message' | 'run' | 'factcheck' | 'raw';

export interface PurgeEntry {
  table: string;
  action: PurgeAction;
  by: PurgeBy;
  /** The column that holds the id (not used for 'raw'). */
  column: string;
  /** detach: the columns set to null. */
  nulls?: string[];
  /** delete: rows that match this are detached instead (the `nulls` columns), never deleted. */
  except?: string;
  /** by 'raw': the whole predicate, with the thread ids as $1. */
  where?: string;
  why: string;
}

export const PURGE_PLAN: readonly PurgeEntry[] = [
  // ---- detach: history that must outlive the thread ----
  {
    table: 'core.approvals',
    action: 'detach',
    by: 'thread',
    column: 'thread_id',
    nulls: ['thread_id'],
    why: 'The audit of what was asked and decided. thread_id is only context, so it is cleared and the row stays.',
  },
  {
    table: 'core.approval_records',
    action: 'detach',
    by: 'thread',
    column: 'thread_id',
    nulls: ['thread_id'],
    why: 'The append-only record of who answered an approval, when, from which surface and for which arguments (a hash). History that outlives the thread: only thread_id is cleared, and the table allows nothing else to change.',
  },
  {
    table: 'core.auto_plans',
    action: 'detach',
    by: 'thread',
    column: 'thread_id',
    nulls: ['thread_id'],
    why: 'An approved Auto plan is a permission record; the session key stays, the thread link is cleared.',
  },
  {
    table: 'core.note_comments',
    action: 'detach',
    by: 'run',
    column: 'run_id',
    nulls: ['run_id'],
    why: "NK2a: a comment on a note that was sent to one of the thread's runs. The comment is the person's and belongs to the note, so it stays; only the link to the run is cleared (sent_at still says it was sent).",
  },
  {
    table: 'core.skill_patches',
    action: 'detach',
    by: 'run',
    column: 'run_id',
    nulls: ['run_id'],
    why: "M13a: a change an agent proposed to a skill, from one of the thread's runs. It waits for the person to apply or reject it and belongs to the skill, so it stays; only the link to the run is cleared.",
  },
  // ---- delete: the thread's own content, children before parents ----
  {
    table: 'core.claims',
    action: 'delete',
    by: 'factcheck',
    column: 'factcheck_id',
    why: "Claims of a fact-check of the thread's answers; they mean nothing without the answer.",
  },
  {
    table: 'core.factcheck_extractions',
    action: 'delete',
    by: 'message',
    column: 'message_id',
    why: "The claims found in one of the thread's answers, kept so a re-check reuses them (foreign key to messages).",
  },
  {
    table: 'core.factchecks',
    action: 'delete',
    by: 'message',
    column: 'message_id',
    why: "A fact-check is of one of the thread's messages (foreign key to messages).",
  },
  {
    table: 'core.summaries',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'TLDRs and compactions of this thread (foreign keys to the thread and its messages).',
  },
  {
    table: 'core.branches',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: "Names and colours over this thread's messages (foreign keys to the thread and its messages).",
  },
  {
    table: 'core.drafts',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'Unsent text in this thread.',
  },
  {
    table: 'core.prompt_epochs',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'The exact prompt prefixes sent in this thread (system text, tools, pinned memory): its content.',
  },
  {
    table: 'core.engine_source_marks',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'Per-thread cache state for which sources were sent.',
  },
  {
    table: 'core.artifact_settings',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: "Settings of this thread's artifacts.",
  },
  {
    table: 'core.skill_sightings',
    action: 'delete',
    by: 'run',
    column: 'run_id',
    why: "M13a: how a run the person said went well was described (a few words about the task, its steps and tools). The thread's own content, so it goes with it; a skill proposed from it is the person's to keep and stays, with the run id as plain text.",
  },
  {
    table: 'core.diagrams',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'DI1: the diagrams a model drew in the thread (node and link text, and where the person nudged nodes). Deleted with the thread; thread_id is plain text.',
  },
  {
    table: 'core.surfaces',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'DI3: the questions and surfaces a model asked with in the thread (question, option, field and cell text, and what the person answered). Deleted with the thread; thread_id is plain text.',
  },
  {
    table: 'core.reach_offers',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'RP2b: the folder links offered in the thread (a path on this computer, the reason and the answer). The card belongs to the conversation; a link the person accepted stays in core.notebook_links and the counts in core.reach_answers. thread_id is plain text.',
  },
  {
    table: 'core.tool_artifacts',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'Large tool results stored aside for the model (RL6): this thread’s content, readable in the thread that made it, for 7 days.',
  },
  {
    table: 'core.interpreter_figures',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: "Figures drawn in this thread's interpreter: its content. Its cost is in messages.",
  },
  {
    table: 'core.answer_bookmarks',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: "Your bookmarks on this thread's answers (W2): a way back to an answer that is gone.",
  },
  {
    table: 'core.images',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'A row is one use of an image in this thread, not a shared asset. The bytes are shared by hash and the image sweep removes any file no row names.',
  },
  {
    table: 'core.claude_code_unknown_entries',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: "Raw transcript entries of this thread's Claude Code session: its content.",
  },
  {
    table: 'core.claude_code_sessions',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'Maps a Claude Code session to this thread (thread_id is required). With no thread, a sync brings the session back in as a new one.',
  },
  {
    table: 'core.engine_sessions',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'Maps an engine session to this thread (thread_id is required); useless without it.',
  },
  {
    table: 'core.thread_send_locks',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'A lock on sending in this thread.',
  },
  {
    table: 'core.context_links',
    action: 'delete',
    by: 'raw',
    column: 'from_id',
    where: "(from_kind = 'thread' and from_id = any($1)) or (to_kind = 'thread' and to_id = any($1))",
    why: 'A link to or from a thread that no longer exists points at nothing.',
  },
  {
    table: 'core.run_ledger',
    action: 'delete',
    by: 'raw',
    column: 'run_id',
    where: 'thread_id = any($1) or run_id in (select id from core.runs where thread_id = any($1))',
    why: 'RL1: one line per run of the thread (models, times, tokens, cost, how it ended), and a compute action an agent asked for in it (RL1c). Deleted with the thread; the money is already in core.usage_archive and core.model_calls, so Usage totals do not move. run_id is plain text.',
  },
  {
    table: 'core.run_ledger_days',
    action: 'keep',
    by: 'raw',
    column: 'day',
    why: 'RL1c: daily totals of runs older than 90 days, per kind, engine, model and notebook. There is no thread column and no content, and the money is already in Usage; a purge leaves them as they are.',
  },
  {
    table: 'core.run_state_events',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: "HO2: the task-state log of the thread's runs (goal, decisions, files touched, steps): ids, hashes, relative paths and short lines. Deleted with the thread; thread_id is plain text.",
  },
  {
    table: 'core.task_states',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'HO2: the state folded from that log, one row per run of the thread. Deleted with the thread; thread_id is plain text.',
  },
  {
    table: 'core.auto_verdicts',
    action: 'delete',
    by: 'run',
    column: 'run_id',
    why: "SC7: Auto mode's verdict cache for the thread's runs (hashes of calls, what ran and what asked, short paths). Deleted with the thread; run_id is plain text.",
  },
  {
    table: 'core.run_taint',
    action: 'delete',
    by: 'raw',
    column: 'ref_id',
    where:
      "(kind = 'thread' and ref_id = any($1)) or (kind = 'run' and ref_id in (select id from core.runs where thread_id = any($1)))",
    why: "SC3b: that the thread and its runs read outside content (a kind of source and the first action's name, no content). Deleted with the thread; ref_id is plain text.",
  },
  {
    table: 'core.label_marks',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'SC4: the stricter label the thread took from a summary or sources it was given. Deleted with the thread; thread_id is plain text.',
  },
  {
    table: 'core.taint_clears',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: "GH1g B19: the times you cleared this thread's outside-text mark (when, your reason, the kinds of source). Deleted with the thread; thread_id is plain text.",
  },
  {
    table: 'core.need_to_know_log',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: "SC4: the need-to-know decisions of the thread's runs (kinds of detail and verdicts, never text). Deleted with the thread; thread_id is plain text.",
  },
  {
    table: 'core.run_purposes',
    action: 'delete',
    by: 'run',
    column: 'run_id',
    why: "SC4: what the person said a run's outgoing text is for. Their words, so deleted with the thread; run_id is plain text.",
  },
  {
    table: 'core.fleet_dismissed',
    action: 'delete',
    by: 'run',
    column: 'run_id',
    why: 'AB1: which runs a viewer cleared from the Fleet board (workspace, viewer, run id; run_id is plain text). A marker for a run that is gone is nothing to keep, so it goes with the thread; the table also ages its own rows out.',
  },
  {
    table: 'core.run_events',
    action: 'delete',
    by: 'run',
    column: 'run_id',
    why: "The event stream of the thread's runs (run_id is plain text, no foreign key): content.",
  },
  {
    table: 'core.run_steps',
    action: 'delete',
    by: 'run',
    column: 'run_id',
    why: "Tool inputs and outputs of the thread's runs (foreign key to runs): content.",
  },
  {
    table: 'core.tool_artifact_use',
    action: 'delete',
    by: 'run',
    column: 'run_id',
    why: 'How much stored tool output the thread’s runs fetched (RL6, foreign key to runs): a count, with no content, that no run can use once the thread is gone.',
  },
  {
    table: 'core.runs',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    nulls: ['thread_id', 'message_id', 'checkpoint'],
    except: 'exists (select 1 from core.approvals a where a.run_id = core.runs.id)',
    why: "The thread's runs. A run an approval still points at (foreign key, the audit) stays, with the thread, message and checkpoint cleared.",
  },
  // ---- keep-summary: spend ----
  {
    table: 'core.messages',
    action: 'keep-summary',
    by: 'thread',
    column: 'thread_id',
    why: "The thread's own content. Before it goes, its billed answers are rolled up into core.usage_archive, which the Usage report and the month-to-date budget read, so past spend does not change.",
  },
  // ---- rows keyed by level and id, with no foreign key ----
  {
    table: 'core.scopes',
    action: 'delete',
    by: 'raw',
    column: 'ref_id',
    where: "level = 'thread' and ref_id = any($1)",
    why: "The thread's own scope: what it narrowed, and the limits it took from a deleted notebook. Nothing else reads it once the thread is gone.",
  },
  {
    table: 'core.scope_shared_history',
    action: 'delete',
    by: 'raw',
    column: 'ref_id',
    where: "level = 'thread' and ref_id = any($1)",
    why: 'What had already left this machine before the thread became local only: counts per destination, about a thread that no longer exists.',
  },
  {
    table: 'core.grants',
    action: 'delete',
    by: 'raw',
    column: 'scope_ref',
    where: "scope = 'thread' and scope_ref = any($1)",
    why: 'A permission granted for this thread alone has no thread left to apply to. What was decided stays in core.decisions.',
  },
  {
    table: 'core.image_remote_hosts',
    action: 'delete',
    by: 'raw',
    column: 'scope_key',
    where: "scope_key in (select 'thread:' || x from unnest($1::text[]) as x)",
    why: 'Hosts whose images were loaded in a thread outside any notebook (scope_key thread:<id>).',
  },
  // R1: the autonomy tier set for this thread alone.
  {
    table: 'core.autonomy_tiers',
    action: 'delete',
    by: 'raw',
    column: 'target_id',
    where: "scope = 'thread' and target_id = any($1)",
    why: 'The tier set for this thread alone (R1): there is no thread left to run under it.',
  },
  // ---- chat imports (SU1) ----
  {
    table: 'core.chat_import_items',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'The note that a conversation from ChatGPT, Claude or Open WebUI became this thread. Once the thread is gone for good, the same export may bring that conversation in again.',
  },
  // ---- keep: plain ids with no foreign key ----
  {
    table: 'core.flow_decisions',
    action: 'keep',
    by: 'thread',
    column: 'thread_id',
    why: 'Flow history (the confidence heat-map and close calls). thread_id and message_id are plain text and required.',
  },
  {
    table: 'core.decisions',
    action: 'keep',
    by: 'run',
    column: 'run_id',
    why: 'The permission decision audit; run_id is plain text.',
  },
  {
    table: 'core.model_calls',
    action: 'keep',
    by: 'run',
    column: 'run_id',
    why: 'Model calls that are not chat answers (fact-checks, memory, titles) and what they cost; run_id is plain text. They are the spend record, so a purge never removes them.',
  },
  {
    table: 'core.cache_ledger',
    action: 'detach',
    by: 'thread',
    column: 'thread_id',
    nulls: ['thread_id', 'epoch_id', 'run_id', 'fingerprint'],
    why: 'CA7: what caching read and cost per call. The figures stay for Usage; the thread, its epoch, its run and the message hashes go.',
  },
  {
    table: 'core.notes',
    action: 'keep',
    by: 'message',
    column: 'from_message_id',
    why: "A note is the person's own content; where it came from is only a pointer.",
  },
  {
    table: 'core.bus_inbox',
    action: 'keep',
    by: 'message',
    column: 'message_id',
    why: 'IB1b: the ids of bus messages (ULIDs) a consumer applied, kept a week so a replay does nothing. They are not chat messages and name no thread; the table prunes itself.',
  },
  {
    table: 'core.bus_parked',
    action: 'keep',
    by: 'message',
    column: 'message_id',
    why: "IB1b: a bus message set aside for Health. message_id is the bus message's own ULID, not a chat message. Settled rows go after a month, and the payload is a copy of an outbox row that was passed on anyway.",
  },
  {
    table: 'core.context_receipts',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: "M11: what went into each answer's context (ids, short labels, scores, reasons; never the text of a note or a passage). Deleted with the thread; thread_id and message_id are plain text.",
  },
  {
    table: 'core.handoff_packs',
    action: 'delete',
    by: 'thread',
    column: 'thread_id',
    why: 'CC5: a handoff pack holds the goal, decisions, open questions and next step of the thread, already passed through the secret check. Deleted with the thread; thread_id is plain text.',
  },
  {
    table: 'core.thread_mail',
    action: 'delete',
    by: 'raw',
    column: 'to_thread_id',
    where: 'to_thread_id = any($1) or from_thread_id = any($1)',
    why: 'AM1: the messages a thread sent and received are its own content, so they go with it, whichever end it was (plain ids, no foreign key). The other thread then no longer lists the message; what its turn made of it is in the answer already written.',
  },
  // ---- the thread itself, last ----
  {
    table: 'core.threads',
    action: 'delete',
    by: 'raw',
    column: 'id',
    where: 'id = any($1)',
    why: 'The thread. It goes only once every row above has been dealt with.',
  },
];

/** What each entry selects, with the thread ids as $1. */
function predicate(e: PurgeEntry): string {
  const msgs = 'select id from core.messages where thread_id = any($1)';
  switch (e.by) {
    case 'thread':
      return `${e.column} = any($1)`;
    case 'message':
      return `${e.column} in (${msgs})`;
    case 'run':
      return `${e.column} in (select id from core.runs where thread_id = any($1))`;
    case 'factcheck':
      return `${e.column} in (select id from core.factchecks where message_id in (${msgs}))`;
    case 'raw':
      return e.where as string;
  }
}

/**
 * Run the plan for threads already known to be deleted and idle. Call it inside the transaction
 * that also decides which threads these are.
 */
export async function purgeThreads(tx: Sql, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (const e of PURGE_PLAN) {
    if (e.action === 'keep') continue;
    const where = predicate(e);
    if (e.action === 'keep-summary') await archiveUsage(tx, ids);
    if (e.action === 'detach' || e.except) {
      const set = (e.nulls ?? []).map((c) => `${c} = null`).join(', ');
      const guard = e.except ? ` and ${e.except}` : '';
      await tx.unsafe(`update ${e.table} set ${set} where ${where}${guard}`, [ids as never]);
    }
    if (e.action === 'detach') continue;
    const rest = e.except ? ` and not (${e.except})` : '';
    await tx.unsafe(`delete from ${e.table} where ${where}${rest}`, [ids as never]);
  }
}
