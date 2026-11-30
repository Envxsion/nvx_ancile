/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board: the words
 *  Ref      |  roadmap AB1 · packages/contracts/src/fleet.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a card and a column say, in one place: the column
 *           |  names, the state line, the shape that goes with each
 *           |  state (so colour is never the only difference), a card's
 *           |  one-line summary and the label a screen reader hears.
 *  How      |  Pure functions over the contract's types. Sentence case,
 *           |  British spelling, no em dashes.
 * ------------------------------------------------------------------
 */

import {
  FLEET_STATE_WORDS,
  type FleetCard,
  type FleetColumnId,
  type FleetItem,
  type FleetState,
} from '@nvx/contracts';
import { modelName, relative } from '../lib/format';

export const COLUMN_WORDS: Record<FleetColumnId, string> = {
  needs_you: 'Needs you',
  working: 'Working',
  done: 'Ended',
  idle: 'Idle',
};

/** One line under a column's name, said only when the column is empty. */
export const EMPTY_WORDS: Record<FleetColumnId, string> = {
  needs_you: 'Nothing is waiting for you.',
  working: 'No agent is working.',
  done: 'Nothing has ended since you last cleared this.',
  idle: 'Nothing is waiting its turn, and no session is open.',
};

/**
 * The shape beside each state. Needs you has a shape of its own (a diamond) that no other state uses, so a person who
 * cannot tell the amber from the other colours still tells it apart.
 */
export type Shape = 'diamond' | 'ring' | 'dot' | 'square' | 'triangle' | 'dash' | 'hollow' | 'slash' | 'half';
export const SHAPE_OF: Record<FleetState, Shape> = {
  approval: 'diamond',
  floor: 'diamond',
  question: 'diamond',
  merge: 'diamond',
  interrupted: 'square',
  stalled: 'diamond',
  working: 'ring',
  queued: 'dash',
  waiting_node: 'dash',
  // A session that is open and quiet: a ring with its left half filled (present, and not working).
  open_session: 'half',
  done: 'dot',
  failed: 'triangle',
  stopped: 'hollow',
  // Neutral, and its own: a ring with a slash. Amber and its shapes (diamond, square) are Needs you's alone.
  stopped_by_ancile: 'slash',
};

export const stateWords = (s: FleetState): string => FLEET_STATE_WORDS[s];

/** The thing a card is about, in a few words: the thread's title, else what kind of run it was. */
export function headOf(c: FleetCard): string {
  if (c.title) return c.title;
  const kind: Record<string, string> = {
    flow_try: 'A flow try',
    automation: 'An automation',
    claude_code: 'Claude Code',
    engine: 'An engine',
    agent: 'An agent',
    chat_turn: 'An answer',
    research: 'A research run',
    factcheck: 'A fact check',
    extension: 'An extension run',
  };
  return kind[c.kind] ?? 'A run';
}

/** "Payments · Sonnet 4.5 · 3 min ago", leaving out what is not known. */
export function metaOf(c: FleetCard, now: number, presenting = false): string {
  const where = c.notebook_gone ? 'Notebook deleted' : presenting ? null : c.notebook_name;
  const model = c.models[0] ? modelName(c.models[0]) : null;
  return [where, c.engine === 'gateway' ? null : engineWords(c.engine), model, relative(c.at, now)]
    .filter(Boolean)
    .join(' · ');
}

export function engineWords(engine: string): string {
  if (engine === 'claude_code') return 'Claude Code';
  if (engine === 'lab') return 'Lab';
  if (engine === 'local') return 'Local';
  if (engine.startsWith('acp:')) return engine.slice(4);
  if (engine.startsWith('ext:')) return engine.slice(4);
  return engine;
}

/**
 * What an ended card says beyond its state, where the state alone does not tell what happened or what to do. A run
 * Ancile stopped is over and is not resumed: the thread is where it is started again.
 */
export function endedLine(c: FleetCard): string | null {
  // TODO(phase-5): "Run again" on a run Ancile stopped; for now its card opens the thread, where it is started again.
  if (c.state !== 'stopped_by_ancile') return null;
  const what = 'Ancile stopped before this run finished.';
  return c.thread_id !== null && !c.notebook_gone ? `${what} Open the thread to start it again.` : what;
}

/** What a screen reader hears for a card. */
export function cardLabel(c: FleetCard, now: number, presenting = false): string {
  const line = endedLine(c);
  return `${stateWords(c.state)}. ${headOf(c)}. ${metaOf(c, now, presenting)}${c.private ? '. Private notebook' : ''}${line ? `. ${line}` : ''}`;
}

export function itemKey(i: FleetItem): string {
  return i.type === 'run' ? i.card.run_id : `burst:${i.key}:${i.state}`;
}

/** A Needs you card's one line about what it waits for. */
export function needLine(c: FleetCard): string | null {
  const n = c.need;
  if (!n) return null;
  switch (n.kind) {
    case 'approval':
      return `${n.tool}: ${n.resource}${n.more ? ` (and ${n.more} more)` : ''}`;
    case 'question':
      return n.ask;
    case 'merge':
      return n.interrupted
        ? 'Stopped part way. Its changes are kept in its own folder.'
        : 'Finished in its own folder. Review the changes, then merge, keep or discard them.';
    case 'interrupted':
      return n.effects_total
        ? `It stopped after doing ${n.effects_total} thing${n.effects_total === 1 ? '' : 's'}. Review them, then retry or stop it.`
        : 'It stopped before it finished. Retry it or stop it.';
    case 'stalled':
      return 'It has made no progress for a while. Wait for it or stop it.';
  }
}
