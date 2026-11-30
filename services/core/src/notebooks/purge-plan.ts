/**
 * ------------------------------------------------------------------
 *  Title    |  Notebook purge plan
 *  Ref      |  docs/notebooks.md (Restoring) · threads/purge-plan.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say, table by table, what happens to the rows that
 *           |  point at a notebook when the daily pass (or Delete now)
 *           |  removes it for good.
 *  How      |  NOTEBOOK_PURGE_PLAN is a reviewed list, in the order it
 *           |  runs: delete (the notebook's own rows), detach (keep
 *           |  the row, clear the reference) or keep (left as it is).
 *           |  purgeNotebook() runs it inside the caller's transaction,
 *           |  with the notebook's id as $1. A test reads the drizzle
 *           |  schema and the migrations and fails when a table that
 *           |  points at a notebook is missing here, so a new table is
 *           |  never wiped by default and never forgotten.
 *  Note     |  The threads that went with the notebook are purged
 *           |  first, through the thread purge (threads/purge-plan.ts),
 *           |  and sources by Knowledge. Memory is only kept: the file
 *           |  PROJECTS/<slug>.md is the person's own writing and stays
 *           |  in Memory, where a file whose notebook is gone is
 *           |  private and read-only.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';

export type NotebookPurgeAction = 'delete' | 'detach' | 'keep';

export interface NotebookPurgeEntry {
  table: string;
  action: NotebookPurgeAction;
  /** The whole predicate, with the notebook's id as $1. */
  where: string;
  /** detach: the columns set to null. */
  nulls?: string[];
  why: string;
}

export const NOTEBOOK_PURGE_PLAN: readonly NotebookPurgeEntry[] = [
  {
    table: 'core.notes',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'The notebook’s notes, including ones deleted by hand before it went: they have no notebook left to be restored into.',
  },
  {
    table: 'core.context_links',
    action: 'delete',
    where: "(from_kind = 'notebook' and from_id = $1) or (to_kind = 'notebook' and to_id = $1)",
    why: 'A link to or from a notebook that no longer exists points at nothing (the delete already removed them; this catches one made since).',
  },
  {
    table: 'core.scopes',
    action: 'delete',
    where: "level = 'notebook' and ref_id = $1",
    why: 'The notebook’s own limits. Its threads took what they needed when it was deleted.',
  },
  {
    table: 'core.scope_shared_history',
    action: 'delete',
    where: "level = 'notebook' and ref_id = $1",
    why: 'What had already left this machine before the notebook became private: counts per destination, about a notebook that no longer exists (as for a purged thread).',
  },
  {
    table: 'core.tool_artifacts',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'Large tool results stored aside for the model (RL6): the notebook’s content, readable in the thread that made it, for 7 days. Gone with the notebook, private ones included.',
  },
  {
    table: 'core.grants',
    action: 'delete',
    where: "scope = 'notebook' and scope_ref = $1",
    why: 'A permission granted for this notebook alone has no notebook left to apply to. What was decided stays in core.decisions.',
  },
  // R1: the autonomy tier set for this notebook alone.
  {
    table: 'core.autonomy_tiers',
    action: 'delete',
    where: "scope = 'notebook' and target_id = $1",
    why: 'The tier set for this notebook alone (R1): there is no notebook left to run under it.',
  },
  // AM1: mail between threads keeps each end's notebook id and title beside the thread ids.
  {
    table: 'core.thread_mail',
    action: 'delete',
    where: 'from_notebook_id = $1 or to_notebook_id = $1',
    why: 'Agent mail sent from or to this notebook’s threads (AM1): its words and its title, gone with it. A turn in another notebook that already read a message keeps what it read in its own history.',
  },
  {
    table: 'core.image_remote_hosts',
    action: 'delete',
    where: 'scope_key = $1',
    why: 'Hosts whose images were loaded in this notebook.',
  },
  {
    table: 'core.verdict_cache',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'Checked claims, rebuilt as answers are checked; cleared at delete, and again here for any made since.',
  },
  {
    table: 'core.claude_code_projects',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'Folder bindings are moved to claude_code_dismissed at delete; one made since would block removing the notebook (foreign key).',
  },
  {
    table: 'core.notebook_merges',
    action: 'delete',
    where: 'into_id = $1 or from_id = $1',
    why: 'The history of a merge that named this notebook (foreign keys). Its undo window of 7 days is long over.',
  },
  {
    table: 'core.threads',
    action: 'detach',
    where: 'notebook_id = $1 or deleted_from_notebook_id = $1',
    nulls: ['notebook_id', 'deleted_from_notebook_id'],
    why: 'Threads kept through a plain delete stay in the workspace without a notebook; any thread still marked as deleted with it is released to the thread Trash’s own clock.',
  },
  {
    table: 'core.memory_entries',
    action: 'keep',
    where: 'notebook_id = $1',
    why: 'An index over the memory file, rebuildable. The file stays in Memory (the person’s own writing); its notebook shows as gone.',
  },
  {
    table: 'core.chat_imports',
    action: 'keep',
    where: 'notebook_id = $1',
    why: 'The record of a file brought in from another chat tool names the notebook it went to. It is history, plain text, and reads fine once that notebook is gone.',
  },
  {
    table: 'core.flows',
    action: 'keep',
    where: "scope = 'notebook' and scope_ref = $1",
    why: 'A flow is work: it became an inactive workspace draft when the notebook was deleted, so none points here.',
  },
  {
    table: 'core.notebook_folders',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'The notebook’s project folder, a path on this computer. A delete keeps it so Restore finds it; the purge ends that. The folder itself is never touched.',
  },
  {
    table: 'core.notebook_trash',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'What the delete wrote down for Restore. Nothing can be restored now.',
  },
  {
    table: 'core.cache_ledger',
    action: 'detach',
    where: 'notebook_id = $1',
    nulls: ['notebook_id', 'thread_id', 'epoch_id', 'fingerprint'],
    why: 'CA7: the cache ledger keeps its token and cost figures for Usage, but loses the notebook, the thread and the message hashes.',
  },
  {
    table: 'core.run_ledger',
    action: 'delete',
    where: 'notebook_id = $1',
    why: "RL1: one line per run in the notebook. Deleted with it; the money is already in Usage's own records.",
  },
  {
    table: 'core.run_ledger_days',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'RL1c: daily totals of the notebook’s older runs. They name the notebook, so they go with it (the money is in Usage).',
  },
  {
    table: 'core.run_state_events',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'HO2: the task-state log of runs in the notebook. Deleted with it.',
  },
  {
    table: 'core.task_states',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'HO2: the folded task state of runs in the notebook. Deleted with it.',
  },
  {
    table: 'core.notebook_labels',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'SC4: whether the notebook was Sensitive, and its need-to-know options. Gone with it.',
  },
  {
    table: 'core.notebook_label_changes',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'SC4: the record of the notebook’s label changes. It names the notebook, so it goes with it.',
  },
  {
    table: 'core.label_marks',
    action: 'detach',
    where: 'from_notebook_id = $1',
    nulls: ['from_notebook_id'],
    why: 'SC4: a thread elsewhere that took Sensitive text from this notebook stays Sensitive (the text is still there); only the pointer to the notebook goes.',
  },
  {
    table: 'core.need_to_know_log',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'SC4: need-to-know decisions about text from the notebook (kinds of detail, never text). Deleted with it.',
  },
  {
    table: 'core.signals',
    action: 'delete',
    where: 'scope = $1',
    why: 'IL1a: the counts learned inside this notebook (its own records). The shared records keep what was counted everywhere; nothing here is text.',
  },
  {
    table: 'core.signal_resets',
    action: 'delete',
    where: 'scope = $1',
    why: 'IL1a: when this notebook’s own records were last reset, about a notebook that no longer exists.',
  },
  {
    table: 'core.tool_evidence',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'RF1a: how often each tool went unused in this notebook (counts and tool names only).',
  },
  {
    table: 'core.lean_context',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'RF1a: the tools this notebook leaves out of new threads, and what was proposed; about a notebook that no longer exists.',
  },
  {
    table: 'core.project_facts',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'RF1b: what threads found out about this notebook’s project (commands and paths, no text anyone wrote); about a notebook that no longer exists.',
  },
  // NK1a: notes as files. The notebook's files leave the notes folder through the notes module (notes/files-repo.ts).
  {
    table: 'core.note_files',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'NK1a: where each of the notebook’s notes is kept in the notes folder. The files are removed with the purge; history keeps their text until the folder is compacted.',
  },
  {
    table: 'core.note_edges',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'NK1a: the links written in the notebook’s notes. They name the notebook’s notes, which are gone.',
  },
  {
    table: 'core.note_comments',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'NK1a: comments on the notebook’s notes. Conversation about notes that no longer exist.',
  },
  {
    table: 'core.note_suggestions',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'NK1a: changes proposed to the notebook’s notes and never accepted. Nothing is left to apply them to.',
  },
  {
    table: 'core.note_settings',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'NK2a: whether agents’ edits to the notebook’s notes arrive as suggestions or directly. A setting of a notebook that no longer exists.',
  },
  // W3: the prompt library and personas a notebook owns. The workspace-wide ones (notebook_id null) stay.
  {
    table: 'core.saved_prompts',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'W3: prompts and transformations saved for this notebook only. The workspace’s own (no notebook) are kept.',
  },
  {
    table: 'core.saved_personas',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'W3: personas saved for this notebook only. A thread that chose one keeps the words it was given, which were copied onto it.',
  },
  {
    table: 'core.diagrams',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'DI1: diagrams drawn in the notebook (node and link text, and where the person nudged nodes). Content of the notebook, so deleted with it.',
  },
  {
    table: 'core.surfaces',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'DI3: the questions and surfaces a model asked with in the notebook (question, option, field and cell text, and what the person answered). Content of the notebook, so deleted with it; the ones in its threads went with the threads.',
  },
  // M13a: learned skills. The patches go with their skill (a cascade), the sightings before the skills they point at.
  {
    table: 'core.skill_sightings',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'M13a: the runs a person said went well, as described (a few words, tools, steps). Content of the notebook, so deleted with it.',
  },
  {
    table: 'core.skills',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'M13a: skills proposed and published for the notebook, and with them their patches. Nothing is left to offer them to.',
  },
  // RP2b: the folders a notebook can reach. Links, offers and answers are about this notebook alone.
  {
    table: 'core.notebook_links',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'RP2b: the folders linked to the notebook (paths on this computer). The folders themselves are the person’s and stay; only the links go.',
  },
  {
    table: 'core.reach_offers',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'RP2b: links offered to the notebook and the answers. Nothing is left to offer them to.',
  },
  {
    table: 'core.reach_answers',
    action: 'delete',
    where: 'notebook_id = $1',
    why: 'RP2b: what the person answered to offers in the notebook (counts per pattern), so a private notebook leaves nothing behind.',
  },
  {
    table: 'core.notebooks',
    action: 'delete',
    where: 'id = $1',
    why: 'The notebook itself, last. Its slug is free again, but NotebookRepo.create will not take a slug whose memory file is still in Memory.',
  },
];

/** Run the plan for one deleted notebook inside the caller's transaction. */
export async function purgeNotebook(tx: Sql, notebookId: string): Promise<void> {
  for (const e of NOTEBOOK_PURGE_PLAN) {
    if (e.action === 'keep') continue;
    if (e.action === 'detach') {
      const set = (e.nulls ?? []).map((c) => `${c} = null`).join(', ');
      await tx.unsafe(`update ${e.table} set ${set} where ${e.where}`, [notebookId]);
    } else {
      await tx.unsafe(`delete from ${e.table} where ${e.where}`, [notebookId]);
    }
  }
}
