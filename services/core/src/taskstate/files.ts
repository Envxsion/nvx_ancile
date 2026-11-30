/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: files the tools really changed
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (3.7, 7, HO2b)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Record, without a model, which files a lab run or a
 *           |  Claude Code tool call changed, proposed to change or was
 *           |  refused a change to, with the hash of the bytes before
 *           |  and after. The state then says what really happened to
 *           |  the disk, and a person can see later that a file has
 *           |  moved on ("changed since").
 *  How      |  undo/labdiff.ts compares a lab run's folder with its
 *           |  baseline checkpoint in the shadow store and hashes the
 *           |  files that differ; `LabFileMirror.record` writes them.
 *           |  `ToolFileMirror` follows Claude Code's write
 *           |  tools: the bytes are hashed when the gate lets the call
 *           |  through (before the edit can happen), and again when its
 *           |  result arrives; a refused call is recorded as declined.
 *           |  Paths are made relative to the project folder with `/`;
 *           |  a path outside the folder is not recorded. Hashes come
 *           |  from `hashContent`, the same function the stale check
 *           |  uses. A file over 16 MB is recorded with no hash.
 *  Note     |  A fault here is reported through the recorder and never
 *           |  reaches the run. Nothing here reads a file's text into
 *           |  the record: only its hash.
 *           |  HO2c: a lab undo of one file (`fileUndone`) and a Claude
 *           |  Code checkpoint rewind (`rewound`) are recorded as
 *           |  `reverted`, as a whole lab run's undo is.
 * ------------------------------------------------------------------
 */

import { open, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { hashContent, relativeToFolder, type TaskRecorder } from './recorder';

/** Files over this size are recorded without a hash. */
export const HASH_MAX_BYTES = 16 * 1024 * 1024;

/** The hash of a file's bytes, null when it is not there, is not a file, or is too large. */
export async function hashFile(abs: string): Promise<string | null> {
  try {
    const s = await stat(abs);
    if (!s.isFile() || s.size > HASH_MAX_BYTES) return null;
    const fh = await open(abs, 'r');
    try {
      return hashContent(new Uint8Array(await fh.readFile()));
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

export interface LabFileChange {
  path: string;
  before: string | null;
  after: string | null;
}

/** What a lab run and its undo tell the record. */
export class LabFileMirror {
  constructor(private readonly recorder: TaskRecorder) {}

  /** The run settled: record every file it changed (undo/labdiff.ts reads them against the run's baseline). */
  async record(runId: string, changes: readonly LabFileChange[]): Promise<LabFileChange[]> {
    for (const c of changes)
      await this.recorder.mirrorFile(runId, {
        path: c.path,
        hashBefore: c.before,
        hashAfter: c.after,
        status: 'applied',
      });
    return [...changes];
  }

  /**
   * HO2c: one file of a run was put back by itself. Recorded as reverted with the bytes it was restored to, so
   * the resume check sees the file as the run's own undo left it and not as a change made behind its back.
   */
  async fileUndone(runId: string, c: LabFileChange): Promise<void> {
    await this.undone(runId, [c]);
  }

  /** The undo is done: each file is back to the bytes it had before. */
  async undone(runId: string, changes: readonly LabFileChange[]): Promise<void> {
    for (const c of changes)
      await this.recorder.mirrorFile(runId, {
        path: c.path,
        hashBefore: c.before,
        hashAfter: c.before,
        status: 'reverted',
      });
  }
}

/** One of Claude Code's tool calls, as the live session sees it. */
export interface ToolFileEvent {
  runId: string;
  callId: string;
  tool: string;
  input: unknown;
  /** The session's folder, as the OS writes it. */
  cwd: string;
}

const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const MAX_OPEN_CALLS = 500;

function pathOf(input: unknown): string | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as Record<string, unknown>;
  for (const k of ['file_path', 'notebook_path', 'path'] as const) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v;
  }
  return null;
}

/** Records Claude Code's file writes from the gate's decision and the call's result. */
export class ToolFileMirror {
  private readonly open = new Map<string, { path: string; before: string | null; abs: string }>();

  constructor(private readonly recorder: TaskRecorder) {}

  private locate(e: ToolFileEvent): { rel: string; abs: string } | null {
    if (!WRITE_TOOLS.has(e.tool)) return null;
    const raw = pathOf(e.input);
    if (!raw) return null;
    const abs = isAbsolute(raw) || /^[a-zA-Z]:[\\/]/.test(raw) ? raw : resolve(e.cwd, raw);
    const rel = relativeToFolder(e.cwd, abs);
    return rel ? { rel, abs } : null;
  }

  /** The gate let the call through: what the file is now, before the edit can happen. */
  async allowed(e: ToolFileEvent): Promise<void> {
    const at = this.locate(e);
    if (!at) return;
    const before = await hashFile(at.abs);
    if (this.open.size >= MAX_OPEN_CALLS) this.open.delete(this.open.keys().next().value as string);
    this.open.set(`${e.runId}:${e.callId}`, { path: at.rel, before, abs: at.abs });
  }

  /** The call was refused: the change was proposed and declined, and the file is as it was. */
  async denied(e: ToolFileEvent): Promise<void> {
    const at = this.locate(e);
    if (!at) return;
    const now = await hashFile(at.abs);
    await this.recorder.mirrorFile(e.runId, {
      path: at.rel,
      hashBefore: now,
      hashAfter: null,
      status: 'declined',
      callId: e.callId,
    });
  }

  /**
   * HO2c: Claude Code's checkpoint rewind put files back (`rewind_files`). Each path the rewind touched is
   * recorded as reverted with the hash it has now, so a resume never treats the rewound bytes as an
   * unexplained change. A path outside the folder is not recorded.
   */
  async rewound(e: { runId: string; cwd: string; paths: readonly string[] }): Promise<number> {
    let n = 0;
    for (const raw of e.paths) {
      const abs = isAbsolute(raw) || /^[a-zA-Z]:[\\/]/.test(raw) ? raw : resolve(e.cwd, raw);
      const rel = relativeToFolder(e.cwd, abs);
      if (!rel) continue;
      const now = await hashFile(abs);
      await this.recorder.mirrorFile(e.runId, {
        path: rel,
        hashBefore: now,
        hashAfter: now,
        status: 'reverted',
        callId: null,
      });
      n++;
    }
    return n;
  }

  /** The call's result arrived. If it worked, record what the file is now. */
  async done(e: ToolFileEvent & { ok: boolean }): Promise<void> {
    const key = `${e.runId}:${e.callId}`;
    const was = this.open.get(key);
    this.open.delete(key);
    if (!was || !e.ok) return;
    await this.recorder.mirrorFile(e.runId, {
      path: was.path,
      hashBefore: was.before,
      hashAfter: await hashFile(was.abs),
      status: 'applied',
      callId: e.callId,
    });
  }
}
