/**
 * ------------------------------------------------------------------
 *  Title    |  Undo: shared types and the two plain errors
 *  Ref      |  spec LB5 · service.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes the undo service keeps (a run's record, a
 *           |  folder's steps, an undo's record) and answers with (the
 *           |  files an undo touches, what a run's undo covers), and
 *           |  the errors for "no record" and "already done".
 *  How      |  Plain data; the wire form is contracts/src/undo.ts.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';
import type { CoverLine, Effect } from './effects';
import type { RefChange, RefsRecord } from './refs';
import type { ConflictCause } from './restore';

export interface RunInfo {
  threadId: string | null;
  userMessageId: string | null;
  answerMessageId: string | null;
  engine?: string;
  model?: string;
}

export interface UndoDeps {
  /** <data>/undo */
  root: string;
  /** The thread, messages, engine and model of a run, read once when it first writes. */
  runInfo?: (runId: string) => Promise<RunInfo | null>;
  /** The disk guard's level: "paused" stops new checkpoints (nothing is deleted). */
  diskLevel?: () => 'ok' | 'warn' | 'paused' | 'unknown';
  now?: () => number;
  /** Folders the store leaves out besides the usual ones (the shared workspace's `labs`). */
  extraExclude?: (folder: string) => readonly string[];
  /** An undo of a run or a step put files back (not a preview): the task state records them as reverted. */
  onUndone?: (e: { runId: string; folder: string; files: UndoFile[] }) => Promise<void>;
}

export interface StepRec {
  call: string;
  tool: string;
  /** The checkpoint this step made; null when it changed no file. */
  commit: string | null;
  at: number;
  engine?: string;
}

export interface FolderRec {
  id: string;
  path: string;
  /** The checkpoint taken before the run touched anything. */
  base: string;
  steps: StepRec[];
  refs: RefsRecord | null;
  protectedTouched: string[];
  /** When each rebuildable folder at the folder's root last changed, before the run (absent: it was not there). */
  excluded?: Record<string, number>;
  large: { path: string; bytes: number }[];
  nested: string[];
}

export interface RunRec {
  v: 1;
  runId: string;
  threadId: string | null;
  userMessageId: string | null;
  answerMessageId: string | null;
  engine: string;
  model: string | null;
  startedAt: number;
  folders: Record<string, FolderRec>;
  effects: Effect[];
  /** A checkpoint was skipped because the disk was nearly full. */
  paused?: boolean;
}

export interface UndoRecord {
  v: 1;
  id: string;
  at: number;
  kind: 'step' | 'run' | 'message' | 'redo';
  runId: string | null;
  messageId: string | null;
  step: string | null;
  folders: Record<string, { path: string; before: string; after: string | null; refs: RefChange[] }>;
  redoneAt?: number;
}

export interface UndoFile {
  path: string;
  /** What the undo does with it. */
  action: 'put_back' | 'remove' | 'keep';
  folder_id: string;
  conflict?: { cause: ConflictCause; by?: string };
}

export interface UndoOutcome {
  state: 'preview' | 'done' | 'nothing';
  undo_id: string | null;
  files: UndoFile[];
  counts: { put_back: number; removed: number; kept: number; failed: number; already: number };
  failed: { path: string; reason: string }[];
  too_large: string[];
  refs: { changes: RefChange[]; not_undone: string[]; blocked: string | null; applied: boolean } | null;
  redo: boolean;
}

export interface RunCover extends CoverLine {
  run_id: string;
  enabled: boolean;
  off: 'git' | 'disk' | null;
  files: { put_back: number; removed: number };
  folders: { id: string; path: string; steps: { call: string; tool: string; files: number }[] }[];
  undone: { undo_id: string; at: number; redone: boolean } | null;
}

export type Choices = Record<string, 'keep' | 'take'>;

export interface UndoRequest {
  preview?: boolean;
  choices?: Choices;
  /** Put the project's own git refs back too. */
  refs?: boolean;
  /** Only these paths (one file of a run). */
  only?: string[];
  folderId?: string;
}

export const nothing = (): UndoOutcome => ({
  state: 'nothing',
  undo_id: null,
  files: [],
  counts: { put_back: 0, removed: 0, kept: 0, failed: 0, already: 0 },
  failed: [],
  too_large: [],
  refs: null,
  redo: false,
});

export const undoNotFound = (what: string) =>
  new AncileError({
    code: 'undo.nothing_recorded',
    title: `Undo has no record of ${what}`,
    hint: 'It started before Undo was on, or its checkpoints were tidied away after 30 days. Nothing was changed.',
    status: 404,
    errorClass: 'permanent',
  });

export const stale = (what: string) =>
  new AncileError({
    code: 'undo.already_done',
    title: `${what} was already put back`,
    hint: 'Nothing more to undo. Use Redo if you want it back.',
    status: 409,
    errorClass: 'permanent',
  });
