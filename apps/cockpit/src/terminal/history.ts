/**
 * ------------------------------------------------------------------
 *  Title    |  The terminal's command history, for Keystone
 *  Ref      |  K2a · K2a §1 and §5 · WS2 (the command marks) · UR2 signals
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The commands run in this window's terminals, each with
 *           |  its exit code and how long it took, so Keystone can find
 *           |  one ("pnpm test") and Now can point at one that failed.
 *  How      |  XtermView reports each shell mark it reads (a command
 *           |  starting, a command ending) with `noteMark`. Kept in
 *           |  memory only, the last 200, never written anywhere and
 *           |  never sent. Never output: only what the shell said was
 *           |  typed, and its end. The UR2 signals for commands come
 *           |  from Core's terminal list (agentState.ts, EH1b), so
 *           |  they arrive once even when no screen is mounted.
 *  Note     |  A command an agent ran in its own tab is listed too,
 *           |  with the tab marked, since it ran on this computer.
 * ------------------------------------------------------------------
 */

import { useSyncExternalStore } from 'react';

export interface CommandRecord {
  /** cmd_<n>, unique in this window. */
  id: string;
  tab: string;
  /** What the shell said was typed; null when it did not say. */
  command: string | null;
  /** null while it runs. */
  code: number | null;
  ms: number | null;
  startedAt: number;
  endedAt: number | null;
  /** Read-only tab of an agent. */
  agent: boolean;
}

export const HISTORY_MAX = 200;

let records: CommandRecord[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const changed = () => {
  for (const l of [...listeners]) l();
};

/** A shell mark from a terminal tab: a command started, or the running one ended. */
export function noteMark(
  tab: string,
  mark: { kind: 'start'; command: string | null } | { kind: 'end'; code: number | null; ms: number | null },
  opts: { agent?: boolean; now?: number } = {},
): void {
  const now = opts.now ?? Date.now();
  if (mark.kind === 'start') {
    const id = `cmd_${++seq}`;
    records = [
      ...records,
      {
        id,
        tab,
        command: mark.command,
        code: null,
        ms: null,
        startedAt: now,
        endedAt: null,
        agent: !!opts.agent,
      },
    ].slice(-HISTORY_MAX);
  } else {
    const at = records.map((r) => r.tab === tab && r.endedAt === null).lastIndexOf(true);
    if (at < 0) return;
    const r = records[at] as CommandRecord;
    const done: CommandRecord = {
      ...r,
      code: mark.code,
      ms: mark.ms ?? now - r.startedAt,
      endedAt: now,
    };
    records = records.map((x, i) => (i === at ? done : x));
  }
  changed();
}

/** Newest first. */
export function commandHistory(): CommandRecord[] {
  return [...records].reverse();
}

/** The newest command that failed within `withinMs`, if it is the newest one to have ended in its tab. */
export function lastFailure(withinMs = 60 * 60_000, now = Date.now()): CommandRecord | null {
  const ended = commandHistory().filter((r) => r.endedAt !== null);
  const latest = ended[0];
  if (!latest || latest.code === null || latest.code === 0) return null;
  return now - (latest.endedAt ?? 0) <= withinMs ? latest : null;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const snapshot = () => records;

export function useCommandHistory(): readonly CommandRecord[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Tests and the gallery. */
export function resetCommandHistory(list: CommandRecord[] = []): void {
  records = list;
  seq = list.length;
  changed();
}
