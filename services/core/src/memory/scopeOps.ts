/**
 * ------------------------------------------------------------------
 *  Title    |  Scope upkeep and the idle capture queue
 *  Ref      |  DESIGN.md §6.3 · plan rows M5, M7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What happens to thread and task notes when a task
 *           |  finishes or two threads merge, and the queue that holds
 *           |  a thread's turns until it goes quiet.
 *  How      |  Plain functions over the memory service, which does the
 *           |  writing (one commit each, undoable from history). A
 *           |  branch is a view of its thread and needs nothing here.
 * ------------------------------------------------------------------
 */

import type { CaptureCandidate } from './capture';
import type { MemoryIndex } from './index';
import { scopePath } from './scopes';

/** The part of the memory service these functions use. */
export interface ScopeHost {
  index: MemoryIndex;
  remove(path: string): Promise<unknown>;
  consider(c: CaptureCandidate, opts: { notebook?: null }): Promise<unknown>;
}

/** A task finished: its notes held only while it ran, so its file is retired. True when there was one. */
export async function retireTask(host: ScopeHost, taskId: string): Promise<boolean> {
  const path = scopePath('task', taskId);
  if (!path || !host.index.file(path)) return false;
  await host.remove(path);
  return true;
}

/**
 * Two threads merged: what held for the source now holds for the target. Its notes are copied across
 * (skipping any the target already says). The source keeps its own notes unless `retire` (it was folded
 * away, not just read from). Returns how many were carried.
 */
export async function mergeThreadScope(
  host: ScopeHost,
  fromThreadId: string,
  intoThreadId: string,
  retire = false,
): Promise<number> {
  const from = scopePath('thread', fromThreadId);
  const into = scopePath('thread', intoThreadId);
  if (!from || !into || from === into || !host.index.file(from)) return 0;
  const texts = (path: string) =>
    (host.index.file(path)?.entries ?? []).filter((e) => !e.superseded).map((e) => e.text);
  const have = new Set(texts(into).map((t) => t.toLowerCase()));
  let moved = 0;
  for (const text of texts(from)) {
    if (have.has(text.toLowerCase())) continue;
    await host.consider(
      {
        kind: 'preference',
        targetPath: into,
        section: 'Notes',
        text,
        confidence: 0.95,
        evidence: [{ threadId: intoThreadId }],
        provenance: 'user_message',
        explicit: true,
        note: 'Carried over when two threads were merged.',
      },
      {},
    );
    moved++;
  }
  if (retire) await host.remove(from);
  return moved;
}

/** M7: turns waiting for their thread to go quiet, oldest first, read together once it does. */
export class TurnQueue<T extends { threadId: string }> {
  private readonly held = new Map<string, T[]>();

  constructor(
    private readonly run: (turn: T) => Promise<void>,
    private readonly onError: (err: unknown, threadId: string) => void,
  ) {}

  hold(turn: T): void {
    this.held.set(turn.threadId, [...(this.held.get(turn.threadId) ?? []), turn]);
  }

  get size(): number {
    return this.held.size;
  }

  /** Read one thread's waiting turns, or every thread's, in order. A turn that fails does not stop the rest. */
  async flush(threadId?: string): Promise<void> {
    for (const id of threadId ? [threadId] : [...this.held.keys()]) {
      const turns = this.held.get(id) ?? [];
      this.held.delete(id);
      for (const t of turns) await this.run(t).catch((err) => this.onError(err, id));
    }
  }
}
