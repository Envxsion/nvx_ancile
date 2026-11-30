/**
 * ------------------------------------------------------------------
 *  Title    |  What a program in a terminal tab says about itself
 *  Ref      |  EH1b · docs/terminal.md (Agents in your terminal) · UR2 (signals, arbiter)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  An agent you run yourself in a tab (Claude Code, Codex,
 *           |  anything that speaks the open status protocol) says it
 *           |  is working, done, waiting on you or in error. Core reads
 *           |  it; this file turns it into the window's signals and
 *           |  attention: `terminal.agent.state` and the two command
 *           |  signals, a "waiting on you" claim for a blocked tab, and
 *           |  live work that joins the bar's agents line.
 *  How      |  `diffTerminals` is pure: from the previous list and the
 *           |  next, the signals to send (once each, however often the
 *           |  list is read). `useTerminalSignals` runs it on every
 *           |  read of the list, sends the signals and holds the
 *           |  claims while they are true.
 *  Note     |  Untrusted. A program's report changes what is shown and
 *           |  one claim, never what is allowed: nothing here answers
 *           |  an approval or an ask. Core limits how often a tab's
 *           |  state may change; signals carry the tab's id and the
 *           |  state word only, never the program's own words.
 * ------------------------------------------------------------------
 */

import type { TerminalAgent, TerminalInfo } from '@nvx/contracts';
import type { SignalPayload } from '@nvx/contracts/bus';
import { useEffect, useRef } from 'react';
import { type Claim, claimMany, release } from '../runtime/attention';
import { emit } from '../runtime/signals';
import { notify } from '../state/notify';
import { useTerminalUi } from './store';

/** The words for a state, for a tab's title and a screen reader. */
export const AGENT_WORDS: Record<TerminalAgent['state'], string> = {
  idle: 'Idle',
  working: 'Working',
  done: 'Done',
  blocked: 'Waiting on you',
  error: 'Stopped with an error',
};

const BLOCK_WORDS: Record<NonNullable<TerminalAgent['kind']>, string> = {
  permission: 'it asks for permission',
  question: 'it asks a question',
  auth: 'it asks you to sign in',
};

/** "Waiting on you: it asks for permission", for the tab's title. The program's own message is shown on hover only. */
export function agentTitle(a: TerminalAgent): string {
  const why = a.state === 'blocked' && a.kind ? `: ${BLOCK_WORDS[a.kind]}` : '';
  const said = a.message ? ` (“${a.message}”)` : '';
  return `${AGENT_WORDS[a.state]}${why}${said}`;
}

type Sent =
  | { topic: 'terminal.agent.state'; payload: SignalPayload<'terminal.agent.state'> }
  | { topic: 'terminal.command.started'; payload: SignalPayload<'terminal.command.started'> }
  | { topic: 'terminal.command.ended'; payload: SignalPayload<'terminal.command.ended'> };

export interface Seen {
  agent: Map<string, string>;
  started: Map<string, number>;
  ended: Map<string, number>;
}

export const emptySeen = (): Seen => ({ agent: new Map(), started: new Map(), ended: new Map() });

/**
 * The signals a new read of the list says: a tab's state that changed (or a tab that went), and commands that
 * started or ended since the last read. Each is sent once: `seen` remembers. The first read of a tab sends only
 * its state, never its old commands.
 */
export function diffTerminals(seen: Seen, items: readonly TerminalInfo[]): Sent[] {
  const out: Sent[] = [];
  const now = new Set(items.map((t) => t.id));
  for (const t of items) {
    const state = t.agent?.state ?? 'none';
    const was = seen.agent.get(t.id);
    if (was !== state && !(was === undefined && state === 'none'))
      out.push({ topic: 'terminal.agent.state', payload: { tab: t.id, state } });
    seen.agent.set(t.id, state);

    const c = t.commands;
    if (!c) continue;
    const first = !seen.started.has(t.id);
    const startedBefore = seen.started.get(t.id) ?? c.started;
    const endedBefore = seen.ended.get(t.id) ?? c.last_end?.n ?? 0;
    if (!first)
      for (let n = startedBefore + 1; n <= c.started && n <= startedBefore + 5; n++)
        out.push({ topic: 'terminal.command.started', payload: { tab: t.id, command: `cmd_${n}` } });
    if (!first && c.last_end && c.last_end.n > endedBefore)
      out.push({
        topic: 'terminal.command.ended',
        payload: {
          tab: t.id,
          command: `cmd_${c.last_end.n}`,
          exit_code: c.last_end.exit_code ?? -1,
          duration_ms: c.last_end.duration_ms ?? 0,
        },
      });
    seen.started.set(t.id, c.started);
    seen.ended.set(t.id, c.last_end?.n ?? endedBefore);
  }
  for (const id of [...seen.agent.keys()])
    if (!now.has(id)) {
      if (seen.agent.get(id) !== 'none')
        out.push({ topic: 'terminal.agent.state', payload: { tab: id, state: 'none' } });
      seen.agent.delete(id);
      seen.started.delete(id);
      seen.ended.delete(id);
    }
  return out;
}

/** The claims the tabs make now: waiting on you for a blocked one; live work, merged in the bar, for a working one. */
export function claimsFor(items: readonly TerminalInfo[]): Claim[] {
  const out: Claim[] = [];
  for (const t of items) {
    const s = t.agent?.state;
    if (s === 'blocked')
      out.push({
        id: `terminal-agent:${t.id}`,
        class: 'waiting',
        kind: 'badge',
        view: '*terminal',
        text: 'agent waiting on you in the terminal',
        how: 'amber notch on its tab, one pulse',
      });
    else if (s === 'working')
      out.push({
        id: `terminal-agent:${t.id}`,
        class: 'live',
        kind: 'badge',
        view: '*terminal',
        mergeKey: 'agents',
        text: 'agent working',
        plural: 'agents working',
        how: 'its tab',
      });
  }
  return out;
}

/** At most one "waiting on you" toast this often, however many tabs say so or however often they flip. */
export const WAITING_TOAST_EVERY_MS = 30_000;

/**
 * The tabs that newly wait on you, for a toast while the dock is hidden: each tab once per wait, and no toast
 * sooner than WAITING_TOAST_EVERY_MS after the last. Pure, so a test drives the clock.
 */
export function newlyWaiting(
  seen: Set<string>,
  items: readonly TerminalInfo[],
  last: number,
  now: number,
): { tabs: TerminalInfo[]; toast: boolean } {
  const blocked = items.filter((t) => t.agent?.state === 'blocked');
  const fresh = blocked.filter((t) => !seen.has(t.id));
  for (const id of [...seen]) if (!blocked.some((t) => t.id === id)) seen.delete(id);
  for (const t of fresh) seen.add(t.id);
  return { tabs: fresh, toast: fresh.length > 0 && now - last >= WAITING_TOAST_EVERY_MS };
}

/**
 * While the dock is hidden, a tab whose program waits on you says so once in a toast, with the way to the tab.
 * The words are the tab's own title, never the program's message.
 */
export function useWaitingToast(items: readonly TerminalInfo[] | null, open: boolean): void {
  const seen = useRef<Set<string>>(new Set());
  const last = useRef(0);
  useEffect(() => {
    if (!items) return;
    const { tabs, toast } = newlyWaiting(seen.current, items, last.current, Date.now());
    if (open || !toast) return;
    last.current = Date.now();
    const first = tabs[0] as TerminalInfo;
    notify({
      level: 'info',
      title:
        tabs.length === 1
          ? `A program in ${first.title} is waiting on you`
          : `${tabs.length} programs in the terminal are waiting on you`,
      action: {
        label: 'Show the terminal',
        run: () => {
          useTerminalUi.getState().setOpen(true);
          useTerminalUi.getState().setActive(first.id);
        },
      },
    });
  }, [items, open]);
}

/** Send the terminal signals for each read of the list, and hold the tabs' claims while they are true. */
export function useTerminalSignals(items: readonly TerminalInfo[] | null, view: string): void {
  const seen = useRef<Seen>(emptySeen());
  const held = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!items) return;
    for (const s of diffTerminals(seen.current, items)) {
      try {
        emit(s.topic, s.payload as never);
      } catch {
        // a refused signal never breaks the terminal
      }
    }
    const claims = claimsFor(items).map((c) => ({ ...c, view }));
    const ids = new Set(claims.map((c) => c.id));
    for (const id of held.current) if (!ids.has(id)) release(id);
    if (claims.length) claimMany(claims);
    held.current = ids;
  }, [items, view]);
  useEffect(
    () => () => {
      for (const id of held.current) release(id);
      held.current = new Set();
    },
    [],
  );
}
