/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board: engine sessions that are open
 *  Ref      |  roadmap AB1b · acp/live.ts · claudecode/live.ts · packages/contracts/src/fleet-topics.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Tell the board which engine sessions (Claude Code, or an
 *           |  engine over ACP) are open with no turn running, waiting
 *           |  for the person's next message, and tell it when one
 *           |  goes idle or closes. Read-only: nothing here opens,
 *           |  closes or changes a session.
 *  How      |  An engine registers `() => this.idleSessions()` once, as
 *           |  it already offers it to the guard, and builds each entry
 *           |  with `openSession.of`, which adds the engine and thread.
 *           |  The two moments the engine cannot be asked about, a turn
 *           |  ending with the session left open and a session closing,
 *           |  are one line each in the engine (`idle`, `closed`); they
 *           |  reach `forwardSessions`, which says so on the bus
 *           |  (`fleet.session.changed`). A turn starting is already
 *           |  said by `run.ledger.changed`. No timer: the idle close
 *           |  the engines already have is what ends a session.
 *           |  `sessionRows` joins the open sessions with the thread's
 *           |  title and notebook, which the board source reads.
 *  Note     |  Engines hold module-level state here, as the worktree
 *           |  service does: there is one Core, and a test that makes
 *           |  several engines reads only what it registered itself.
 *           |  A listener or source that throws never reaches the
 *           |  engine.
 * ------------------------------------------------------------------
 */

import type { FleetSessionChanged } from '@nvx/contracts';
import type { MessageBus } from '../events/bus';
import type { IdleSession } from '../guard/hooks';
import { logFor } from '../obs/logger';
import type { FleetSessionRow, OpenSession } from './types';

const log = logFor('fleet');

type Source = () => readonly IdleSession[];
type Listener = (m: FleetSessionChanged) => void;

const sources = new Set<Source>();
const listeners = new Set<Listener>();

/** What an engine names itself in the guard's label: `Claude Code`, or the ACP engine's id. */
const labelOf = (engine: string) => (engine === 'claude_code' ? 'Claude Code' : engine.replace(/^acp:/, ''));

const emit = (m: FleetSessionChanged) => {
  for (const l of [...listeners]) {
    try {
      l(m);
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'a session listener failed');
    }
  }
};

export const openSession = {
  /** An engine says where its idle sessions are. Returns a way to take it back. */
  register(source: Source): () => void {
    sources.add(source);
    return () => void sources.delete(source);
  },

  /** One idle session as the guard and the board both read it. The label is the guard's and has not changed. */
  of(engine: string, threadId: string, idleSince: number | undefined, close: () => void): IdleSession {
    const since = idleSince ?? 0;
    return {
      label: `${labelOf(engine)} on ${threadId}`,
      idleSince: since,
      close,
      engine,
      thread_id: threadId,
    };
  },

  /** A turn ended and the session stayed open, idle since `at`. Returns `at`, so it stands in for the assignment. */
  idle(threadId: string, at: number): number {
    emit({ thread: threadId, open: true });
    return at;
  },

  /** A session closed (its idle time ran out, it was stopped, or the guard closed it). */
  closed(threadId: string): void {
    emit({ thread: threadId, open: false });
  },

  listen(fn: Listener): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },

  /** Every session open and idle now, one per thread. */
  list(): OpenSession[] {
    const byThread = new Map<string, OpenSession>();
    for (const source of sources) {
      let found: readonly IdleSession[] = [];
      try {
        found = source();
      } catch (err) {
        log.warn({ err: (err as Error).message }, 'an engine could not list its sessions');
      }
      for (const s of found) {
        if (!s.engine || !s.thread_id || byThread.has(s.thread_id)) continue;
        byThread.set(s.thread_id, { engine: s.engine, thread_id: s.thread_id, since: s.idleSince });
      }
    }
    return [...byThread.values()];
  },
};

/** Say on the bus when a session goes idle or closes, so the board asks again. Returns a way to stop. */
export function forwardSessions(bus: Pick<MessageBus, 'publishMessage'>): () => void {
  return openSession.listen((m) => {
    void bus.publishMessage('fleet.session.changed', m).catch((err: unknown) => {
      log.warn({ err: (err as Error).message }, 'a session change was not published');
    });
  });
}

/** A thread as the board knows it: the names the Cockpit already shows. */
export interface ThreadInfo {
  id: string;
  title: string | null;
  notebook_id: string | null;
  notebook_name: string | null;
  notebook_gone: boolean;
}

/**
 * The open sessions with their threads. A session whose thread is not known (it was deleted) is left out; one whose
 * notebook is in Recently deleted is kept and marked, as a run is. `isPrivate` failing counts as private.
 */
export async function sessionRows(
  open: readonly OpenSession[],
  threads: ReadonlyMap<string, ThreadInfo>,
  isPrivate: (t: ThreadInfo) => Promise<boolean>,
): Promise<FleetSessionRow[]> {
  const rows = await Promise.all(
    open.map(async (session): Promise<FleetSessionRow | null> => {
      const t = threads.get(session.thread_id);
      if (!t) return null;
      return {
        session,
        title: t.title,
        notebook_id: t.notebook_id,
        notebook_name: t.notebook_name,
        notebook_gone: t.notebook_gone,
        private: await isPrivate(t).catch(() => true),
      };
    }),
  );
  return rows.filter((r): r is FleetSessionRow => r !== null);
}
