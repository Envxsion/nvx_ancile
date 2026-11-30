/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the Claude Code turn queue and Continue in a copy (CC6, RP2c)
 *  Ref      |  RP2c · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the construction of the turn queue that main.ts
 *           |  carried inline, so main.ts
 *           |  stays small. Behaviour is unchanged.
 *  How      |  wireTurnQueue() builds the queue over the live layer,
 *           |  attaches it, gives the worktree service what it needs
 *           |  for "Continue in a copy" (bindCopy), and starts it.
 *  Note     |  One writer at a time (CC6): messages sent while a thread
 *           |  answers, or while its session is open in a terminal,
 *           |  wait in the queue and go into the same session when free.
 * ------------------------------------------------------------------
 */

import type { ClaudeCodeLive } from '../claudecode/live';
import { TurnQueue, type TurnQueueDeps } from '../claudecode/queue';
import type { HandoffService } from '../handoff/service';
import { worktrees } from './rp2a';

interface TurnQueueWiring {
  threads: TurnQueueDeps['threads'];
  workspaceId: string;
  live: ClaudeCodeLive;
  handoff: Pick<HandoffService, 'write' | 'load'>;
  log: { warn(fields: object, message: string): void };
}

/** What main.ts calls: the queue, attached and started, with Continue in a copy bound to the live layer. */
export function wireTurnQueue(d: TurnQueueWiring): TurnQueue {
  const queue = new TurnQueue({
    threads: d.threads,
    workspaceId: d.workspaceId,
    busy: (thread) => d.live.waitingFor(thread),
    send: (threadId, req) => d.live.send(threadId, req),
  });
  d.live.attachQueue(queue);
  worktrees.bindCopy({ handoff: d.handoff, live: d.live }); // RP2c: Continue in a copy
  void queue
    .start()
    .catch((err: unknown) => d.log.warn({ err: (err as Error).message }, 'the turn queue did not start'));
  return queue;
}
