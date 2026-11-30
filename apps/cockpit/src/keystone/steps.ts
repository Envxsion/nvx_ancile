/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: what a step is, what decides it, what it asks
 *  Ref      |  K4a · items 2 to 4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  For every step of a command or a chain: its words, the
 *           |  rung that decides it, what it asks of the person before
 *           |  it runs, and what Undo it has afterwards. The preview is
 *           |  drawn from this, and the chain checks it again before
 *           |  each step, so a step that changed after you saw it asks
 *           |  again.
 *  How      |  The rungs are the gate's own words (`DecisionRung`,
 *           |  `RUNG_WORDS`). A command you start yourself is decided
 *           |  by you: with the Enter that ran it, a second Enter
 *           |  (anything that takes something away), a hold, or a
 *           |  typed name (your own friction, `keyboard.friction`). A
 *           |  step that is safety-class (approvals, grants, privacy,
 *           |  licence) is decided by a floor that holds in every
 *           |  preset: Keystone does not run it. Risk and Undo come
 *           |  from the action registry (`actionById`). The
 *           |  fingerprint is those facts as one string.
 *  Note     |  A command Keystone starts is the person's own action,
 *           |  not an agent's tool call, so `permissions/decide` is not
 *           |  asked: the floor here is the registry's own safety flag.
 *           |  TODO(phase-5): typed commands (K3) that call a tool go
 *           |  through the gate on their real arguments.
 * ------------------------------------------------------------------
 */

import {
  actionById,
  type DecisionRung,
  type KeystoneFriction,
  type KeystoneFrictionMap,
  type RiskClass,
} from '@nvx/contracts';
import { RUNG_WORDS } from '../auto/rungs';
import { frictionOf, nameToType } from './friction';
import type { Plan } from './grammar';

/** What a step asks of the person before it runs. */
export type Asks = 'none' | 'enter' | 'hold' | 'type';

export type ChainStep =
  | { kind: 'plan'; text: string; plan: Plan }
  | { kind: 'verb'; text: string; id: string; label: string }
  | { kind: 'export'; text: string };

export interface StepView {
  index: number;
  /** What the step does, in words. */
  words: string;
  /** The name a person types to confirm it, folded. */
  typeWord: string;
  rung: DecisionRung;
  rungWords: string;
  asks: Asks;
  /** What Undo there is afterwards: nothing, doing it again (a toggle), or the toast the command raises. */
  undo: 'none' | 'toggle' | 'toast';
  /** Why Keystone will not run it, when it will not. */
  blocked?: string;
  /** The command ids it runs, which the person may have marked with friction. */
  commandIds: string[];
  /** Every fact that decides how it runs, as one string: a difference is a change. */
  fingerprint: string;
}

export interface StepCtx {
  friction: Readonly<KeystoneFrictionMap>;
  /** What a saved command is now (its steps, in words): a difference after the preview is a change. */
  saved?: string | undefined;
}

/** Palette verb ids that are the registry's action under another id. */
const REGISTRY_ID: Readonly<Record<string, string>> = {
  delete: 'delete-thread',
};

const COMMAND_LABEL: Readonly<Record<string, string>> = {
  archive: 'Archive',
  delete: 'Delete',
  pin: 'Pin',
  export: 'Export as Markdown',
  focus: 'Focus mode',
  'stop-everything': 'Stop everything',
};

interface Facts {
  risk: RiskClass;
  undo: 'none' | 'toggle' | 'toast' | 'typed';
  safety: boolean;
}

/** Palette commands that switch something on and off: doing one again puts it back. */
const TOGGLES: ReadonlySet<string> = new Set(['focus']);

/** What the registry says of a command: its risk and its Undo. Unknown commands are plain reads. */
export function factsOf(commandId: string): Facts {
  if (TOGGLES.has(commandId)) return { risk: 'write', undo: 'toggle', safety: false };
  const a = actionById(REGISTRY_ID[commandId] ?? commandId);
  if (!a) return { risk: 'read', undo: 'none', safety: false };
  // The registry's "toggle" means doing it again puts it back. Keystone only offers that where it can run the
  // command again from the notice (TOGGLES): a pin follows the thread on screen, which may have changed by then.
  return {
    risk: a.risk,
    undo: a.undo === 'toggle' ? 'none' : a.undo,
    safety: !!a.safety || a.risk === 'privileged',
  };
}

const STRICT: Record<Asks, number> = { none: 0, enter: 1, hold: 2, type: 3 };
const stricter = (a: Asks, b: Asks): Asks => (STRICT[b] > STRICT[a] ? b : a);

function idsOf(step: ChainStep): string[] {
  if (step.kind === 'verb') return [step.id];
  if (step.kind === 'export') return ['export'];
  return step.plan.steps.flatMap((s) => (s.do === 'command' ? [s.id] : []));
}

/** The words for "who decides", in the gate's vocabulary. */
export function rungWords(rung: DecisionRung, asks: Asks): string {
  if (rung !== 'person') return RUNG_WORDS[rung];
  switch (asks) {
    case 'none':
      return 'you, when you press Enter';
    case 'enter':
      return 'you, with a second Enter';
    case 'hold':
      return 'you, by holding Enter';
    case 'type':
      return 'you, by typing its name';
  }
}

export function describeStep(step: ChainStep, index: number, ctx: StepCtx): StepView {
  const ids = idsOf(step);
  const facts = ids.map(factsOf);
  const plan = step.kind === 'plan' ? step.plan : null;
  const blockedBy = facts.find((f) => f.safety);
  let asks: Asks = 'none';
  if (plan?.destructive || facts.some((f) => f.risk === 'delete')) asks = stricter(asks, 'enter');
  let chosen: KeystoneFriction | null = null;
  for (const id of ids) {
    const f = frictionOf(ctx.friction, id);
    if (f && (!chosen || STRICT[f] > STRICT[chosen])) chosen = f;
  }
  if (chosen) asks = stricter(asks, chosen);

  const togglesUi = !!plan?.steps.some((s) => s.do === 'pane' || s.do === 'world');
  const undo: StepView['undo'] =
    togglesUi || facts.some((f) => f.undo === 'toggle')
      ? 'toggle'
      : facts.some((f) => f.undo === 'toast')
        ? 'toast'
        : 'none';

  const rung: DecisionRung = blockedBy ? 'floor' : 'person';
  const label =
    step.kind === 'verb'
      ? step.label
      : step.kind === 'export'
        ? 'Export as Markdown'
        : (COMMAND_LABEL[ids[0] ?? ''] ?? plan?.preview ?? step.text);
  // A saved command says what it is now, so an edit to it shows in the words.
  const words =
    step.kind === 'plan'
      ? step.plan.preview
      : step.kind === 'verb'
        ? `${step.label}${ctx.saved ? `: ${ctx.saved}` : ''}`
        : 'Export as Markdown';
  const view: StepView = {
    index,
    words,
    typeWord: nameToType(label),
    rung,
    rungWords: rungWords(rung, asks),
    asks: blockedBy ? 'none' : asks,
    undo,
    ...(blockedBy ? { blocked: 'Keystone does not run this one. Open Settings and do it yourself.' } : {}),
    commandIds: ids,
    fingerprint: '',
  };
  view.fingerprint = [
    step.kind,
    words,
    ids.join(','),
    view.asks,
    view.undo,
    view.rung,
    view.blocked ?? '',
    ctx.saved ?? '',
  ].join('|');
  return view;
}
