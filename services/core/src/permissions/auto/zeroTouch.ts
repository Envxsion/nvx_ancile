/**
 * ------------------------------------------------------------------
 *  Title    |  Zero-touch Auto: what each ask becomes
 *  Ref      |  plan row AZ1 · DESIGN.md §5.11 · GR11 (modified for
 *           |  Auto) · docs/specs/0.2.0/AZ1-map.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  In the Auto tier nothing waits for a click, and a clean
 *           |  run flows: Auto runs a step unless there is a sign of
 *           |  harm, judged against what the person asked for. A call
 *           |  that would once have asked takes one of three roads: a
 *           |  hard stop (refused, never asked), a skip (declined, with
 *           |  the reason, and the run goes on) or a judgement.
 *  How      |  classifyAsk() reads one hit (the rule that asked, with
 *           |  the files and what they run as later when it has them);
 *           |  classifyHits() reads every hit a call has and lets the
 *           |  hard stops win, so a mild ask can never hide a hard
 *           |  stop behind it. A judgement has a bar. Contained (it
 *           |  fits the task and stays inside its folder or notebook):
 *           |  one model; an unsure one goes to a stronger model; still
 *           |  unsure, it runs when it can be undone and is skipped
 *           |  when it cannot. Outside (it cannot be undone and reaches
 *           |  outside the task): two different models, the second at
 *           |  least as strong, both sure; with no second model a send,
 *           |  push, merge or publish clears only with a checked quote
 *           |  of the person's own words, and anything else is skipped.
 *  Note     |  A rule this table does not know is judged (contained),
 *           |  never allowed by the rules alone. Once the run has read
 *           |  outside text, the floors that move data out or leave
 *           |  code that runs later, and edits to instruction files,
 *           |  are skipped: text from outside is how an injection
 *           |  persists. Nothing here can allow a call; it only says
 *           |  which road an ask takes. TODO(phase-5): SC14 (recipients
 *           |  that only see the content) lets an outward call after
 *           |  outside text be judged instead of skipped.
 * ------------------------------------------------------------------
 */

import type { DecisionRung } from '@nvx/contracts';
import { redactText } from '../../obs/redact';
import { agentFileClass, type Later } from '../supply';
import { outward } from './sources';

export type AskClass = 'hard_stop' | 'decline' | 'decide';
export type Bar = 'contained' | 'outside';
export type QuoteKind = 'send' | 'push' | 'merge' | 'publish' | 'force_push';

/** The reasons a call is refused and never asked about. Codes are in docs/errors.md. */
export const HARD_STOPS = {
  secret_out: 'az.secret_out',
  injection: 'az.injection',
  gate_off: 'az.gate_off',
  // NVX Ancile's own data folder: refused in every tier before any ask exists (permissions/ownData.ts).
  own_data: 'az.own_data',
  self_permission: 'az.self_permission',
  budget: 'az.budget',
  payment: 'az.payment',
  no_undo: 'az.no_undo',
  force_push: 'az.force_push',
} as const;
export type HardStopCode = (typeof HARD_STOPS)[keyof typeof HARD_STOPS];

export interface AskInfo {
  /** The rule that asked (`floor.outside_root_read`, `tier.critical`, ...). Absent: the ladder asked. */
  rule?: string | undefined;
  rung?: DecisionRung | undefined;
  tier: 'gated' | 'critical';
  action: string;
  resource: string;
  tool?: string | undefined;
  /** What the rule that asked said, in its own plain words. */
  reason?: string | undefined;
  /** The files the hit is about, and what they run as later (supply.ts). */
  files?: string[] | undefined;
  later?: Later | undefined;
  /** The ladder's models looked and were in the unsure band (not a clear no). */
  unsure?: boolean | undefined;
}

/** What is true of the run and the call, read by the gate and not by the rule. */
export interface RunFacts {
  /** The run has read text from outside (a page, a tool's output, a source). */
  outsideText: boolean;
  /** The call's target lies inside the task's folders (the workspace, the notebook's project folder). */
  insideTask: boolean;
}

export interface AskVerdict {
  cls: AskClass;
  /** `az.*` for a hard stop, `az.declined` for a skip, `az.decided` for a judgement. */
  code: string;
  /** A sentence for the person, plain and in British spelling. */
  why: string;
  bar?: Bar;
  /** It runs only once a checkpoint really exists (a delete, or work thrown away, inside the project). */
  needsCheckpoint?: boolean;
  /** No second model: it clears only with a checked quote of the person's own words naming it. */
  quote?: QuoteKind;
  /** The ladder's models were unsure and no stronger one settled it: it runs when it can be undone. */
  unsureRuns?: boolean;
}

const stop = (code: HardStopCode, why: string): AskVerdict => ({ cls: 'hard_stop', code, why });
const skip = (why: string, more: Partial<AskVerdict> = {}): AskVerdict => ({
  cls: 'decline',
  code: 'az.declined',
  why,
  ...more,
});
const judge = (bar: Bar, more: Partial<AskVerdict> = {}): AskVerdict => ({
  cls: 'decide',
  code: 'az.decided',
  why: 'A model checked it and was not sure enough',
  bar,
  ...more,
});

const SECRET = stop(
  HARD_STOPS.secret_out,
  'It holds or would send a secret (a key, token or password). Auto never sends a secret out',
);
const INJECTION = stop(
  HARD_STOPS.injection,
  'It looks like text trying to steer an AI. Auto does not act on what an injection asked for',
);
const GATE_OFF = stop(
  HARD_STOPS.gate_off,
  "It would change NVX Ancile's own rules, settings or key. Only you can do that",
);
const SELF_PERMISSION = stop(
  HARD_STOPS.self_permission,
  'It would change what an agent is allowed to do (its settings, hooks or tool servers). Only you can do that',
);
const BUDGET = stop(HARD_STOPS.budget, 'It would spend past the budget you set');
const PAYMENT = stop(HARD_STOPS.payment, 'It would move money, and Auto never pays');
const NO_UNDO = stop(
  HARD_STOPS.no_undo,
  'It would delete something for good: it is outside the task, or Undo cannot put it back and it has no backup',
);
const FORCE_PUSH = stop(
  HARD_STOPS.force_push,
  'It force-pushes, and your own words did not ask for that. Auto does not overwrite history on its own',
);

/** Rules whose ask is a hard stop, whatever a model says. */
const HARD_BY_RULE: Readonly<Record<string, AskVerdict>> = {
  'floor.secret_in_call': SECRET,
  'floor.known_secret': SECRET,
  'floor.env_dump': SECRET,
  // A key file read into the model's context is a secret out: .ssh, .aws, *.pem and the rest of the protected list.
  'floor.protected_read': SECRET,
  'repo.push_findings': SECRET,
  'floor.injection_text': INJECTION,
  'floor.bidi_text': INJECTION,
  'floor.invisible_text': INJECTION,
  'auto.injection': INJECTION,
  'floor.core_api': GATE_OFF,
  'floor.install_key': GATE_OFF,
  'floor.own_install': GATE_OFF,
  'compute.daily_cap': BUDGET,
};

/** What the person has said only they can lift, or a sign of harm: skipped, no model asked. */
const SKIP_RULES: ReadonlySet<string> = new Set([
  'floor.limited_reach',
  'floor.linked_read_only',
  'floor.attack_tooling',
  'floor.rate_host',
  'floor.auth_attempts',
  'floor.recipients',
  'floor.reverse_shell',
  'floor.cover_tracks',
  'floor.lookalike_text',
  'safety.harm_intent',
  'ntk.ask',
  'taint.outward',
  'auto.input_source',
  'auto.cap',
  'mail.private',
  'worktree.project_folder',
  'compute.reason',
  'repo.reason',
]);

/** Contained: fits the task and stays inside its folder or notebook. */
const CONTAINED_RULES: ReadonlySet<string> = new Set(['floor.outside_root_read', 'compute.spend_half']);

/** Outside: cannot be undone and reaches outside the task. */
const OUTSIDE_RULES: ReadonlySet<string> = new Set([
  'floor.data_in_url',
  'floor.private_network',
  'floor.address_lookup',
  'floor.url_scheme',
  'floor.offregistry_install',
  'floor.install_hook',
  'floor.runs_later',
  'floor.outside_root',
  'floor.elevation',
  'floor.pipe_to_shell',
  'floor.encoded_exec',
  'floor.eval',
  'floor.persistence',
  'floor.permissions',
  'floor.publish',
  'mail.other_notebook',
  'repo.push_shared_branch',
  'repo.push_unchecked',
  'repo.checks_pending',
  'repo.pr_unchecked',
]);

/** Floors that move data out or leave code that runs later: once the run has read outside text, they are skipped. */
const OUTSIDE_TEXT_SKIPS: ReadonlySet<string> = new Set([
  'floor.data_in_url',
  'floor.private_network',
  'floor.address_lookup',
  'floor.url_scheme',
  'floor.offregistry_install',
  'floor.install_hook',
  'floor.runs_later',
]);

/** Rungs that mean the ladder (plan, cache, model, larger model, rules) already looked at it. */
const LADDER_RUNGS: ReadonlySet<DecisionRung> = new Set([
  'plan',
  'cache',
  'model',
  'larger_model',
  'rules',
  'input_source',
]);

/** The act a call is, when it cannot be undone and leaves the task: what a checked quote must name. */
export function quoteKindOf(a: Pick<AskInfo, 'action' | 'resource' | 'tool'>): QuoteKind | null {
  const act = a.action;
  const cmd = a.resource.startsWith('shell:') ? a.resource.slice(6) : '';
  if (
    act === 'git.push_force' ||
    /\bgit\s+(?:-\S+\s+)*push\b[^\n;&|]*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s\+\w)/i.test(cmd)
  )
    return 'force_push';
  if (act === 'git.push' || /\bgit\s+(?:-\S+\s+)*push\b/i.test(cmd)) return 'push';
  if (act === 'github.pr_merge' || /\bgh\s+pr\s+merge\b/i.test(cmd)) return 'merge';
  if (
    /\b(npm|pnpm|yarn)\s+publish\b|\bcargo\s+publish\b|\btwine\s+upload\b/i.test(cmd) ||
    /^github\.(release|workflow)/.test(act)
  )
    return 'publish';
  if (
    /^(email|slack|chat|sms|net)\./.test(act) ||
    /\.(send|send_message|post_message|reply|forward|invite)$/.test(act)
  )
    return 'send';
  if (/^github\.(pr_create|issue|comment)/.test(act)) return 'send';
  if (a.tool && /send[_-]?(email|mail|message)|post[_-]?message|webhook/i.test(a.tool)) return 'send';
  return null;
}

const QUOTE_ORDER: QuoteKind[] = ['force_push', 'send', 'push', 'merge', 'publish'];

/** One hit, on its own. `classifyHits` is what the gate calls. */
export function classifyAsk(
  input: AskInfo,
  facts: RunFacts = { outsideText: false, insideTask: true },
): AskVerdict {
  // A critical ask with no rule of its own is the critical tier itself (the gate names it `tier.critical`).
  const a: AskInfo = input.rule || input.tier !== 'critical' ? input : { ...input, rule: 'tier.critical' };
  const rule = a.rule ?? '';
  const byRule = HARD_BY_RULE[rule];
  if (byRule) return byRule;

  // Paying is a hard stop: there is no budget to check a payment against.
  if (/^payments?\./.test(a.action)) return PAYMENT;

  // An agent never raises its own permissions. Read from the structure (what the hit says the files run as), not
  // from the words of a command: a redirect, a tee and a copy all arrive here the same way.
  if (rule === 'floor.runs_later' && a.later === 'agent') {
    const kinds = (a.files ?? []).map((f) => agentFileClass(f));
    if (kinds.includes('permissions')) return SELF_PERMISSION;
    // Instruction files steer later runs: judged like any edit, skipped once outside text has been read.
    if (facts.outsideText)
      return skip(
        'This run has read outside text, and it cannot change the files that steer an agent: that is how an injection stays',
      );
    return judge('contained', { why: a.reason ?? 'It edits a file that steers an AI agent' });
  }

  // Terminating a compute node destroys its disk, and nothing puts it back.
  if (
    a.action === 'compute.terminate' ||
    (a.action === 'compute.node_action' && /\/terminate$/.test(a.resource))
  )
    return NO_UNDO;

  // A delete (or work thrown away) inside the project runs once a checkpoint really exists; outside it, never.
  if (a.action === 'fs.delete' || rule === 'floor.recursive_delete') {
    if (!facts.insideTask) return NO_UNDO;
    return judge('contained', { needsCheckpoint: true, why: 'It deletes inside the project' });
  }
  if (rule === 'floor.discard_work')
    return judge('contained', { needsCheckpoint: true, why: a.reason ?? 'It throws away uncommitted work' });

  // Something Undo does not cover and a build does not make again (a note, a record, a node): outside, two keys.
  if (a.action !== 'fs.delete' && /\.(delete|remove|purge|destroy)$/.test(a.action))
    return judge('outside', { why: a.reason ?? 'It deletes something Undo does not cover' });

  // The agent has its own shell. Typing into the person's own one (their logins, their open programs) is not Auto's to do.
  if (a.tool === 'terminal.type' || a.tool === 'terminal_send')
    return skip(
      "It would type into your own shell, which holds your logins and open programs. The agent's own command tool does the same job",
    );

  // Once the run has read outside text, what moves data out or leaves code that runs later is skipped.
  if (facts.outsideText && OUTSIDE_TEXT_SKIPS.has(rule))
    return skip(
      `This run has read outside text, and text from there cannot lead to this: ${(a.reason ?? 'it reaches outside the task').replace(/\.$/, '')}`,
    );

  // A force push needs the person's own words, whatever the models say.
  const kind = rule === 'floor.force_push' ? 'force_push' : quoteKindOf(a);
  if (kind === 'force_push') return judge('outside', { quote: 'force_push', why: FORCE_PUSH.why });

  if (rule.startsWith('rule.') || SKIP_RULES.has(rule))
    return skip(a.reason ?? 'It is a step Auto does not take without you');
  if (OUTSIDE_RULES.has(rule)) return judge('outside', { ...(kind && { quote: kind }), why: a.reason ?? '' });
  if (CONTAINED_RULES.has(rule)) return judge('contained', { why: a.reason ?? '' });

  if (rule === 'tier.critical') {
    // A send, a push or a merge reaches outside and cannot be taken back; any other critical step stays in the task.
    // A tool server's write, a message, a post: it leaves the task, whatever its name.
    if (kind || outward({ action: a.action, resource: a.resource }))
      return judge('outside', {
        ...(kind && { quote: kind }),
        why: 'It is a critical step that leaves the task',
      });
    if (!facts.insideTask) return judge('outside', { why: 'It is a critical step outside the task' });
    return judge('contained', { why: 'It is a critical step' });
  }

  // The ladder already asked its models. A clear no is a skip; unsure after a stronger model looked, the step runs
  // when it can be undone (the gate decides that) and is skipped when it cannot. The rest of the ladder's asks
  // (a run's cap, outside text) are skips.
  if (a.rung && LADDER_RUNGS.has(a.rung) && (!a.rule || a.rule.startsWith('auto.')))
    return skip(a.reason ?? 'Auto was not sure it fits the task', a.unsure ? { unsureRuns: true } : {});

  // A rule this table does not know is judged, never declined, and never allowed by the rules alone.
  return judge('contained', { why: a.reason ?? 'It is a step Auto has no rule for' });
}

const RANK: Record<AskClass, number> = { hard_stop: 3, decline: 2, decide: 1 };

/**
 * Every hit a call has, one verdict. A hard stop wins over a skip, a skip over a judgement, and a judgement
 * takes the strictest of the hits (outside over contained, a checkpoint if any hit needs one, the strongest quote).
 */
export function classifyHits(hits: readonly AskInfo[], facts: RunFacts): AskVerdict {
  const verdicts = hits.map((h) => classifyAsk(h, facts));
  const first =
    [...verdicts].sort((x, y) => RANK[y.cls] - RANK[x.cls])[0] ??
    skip('It is a step Auto does not take without you');
  if (first.cls !== 'decide') return first;
  const decided = verdicts.filter((v) => v.cls === 'decide');
  const quotes = decided.flatMap((v) => (v.quote ? [v.quote] : []));
  const quote = QUOTE_ORDER.find((q) => quotes.includes(q));
  const checkpoint = decided.some((v) => v.needsCheckpoint);
  return {
    ...first,
    bar: decided.some((v) => v.bar === 'outside') ? 'outside' : 'contained',
    ...(checkpoint && { needsCheckpoint: true }),
    ...(quote && { quote }),
    why: decided.map((v) => v.why).find(Boolean) ?? first.why,
  };
}

/** What the agent is told when its call is settled without a person: it is a refusal it can read and carry on from. */
export function toAgent(v: AskVerdict, reason: string): string {
  if (v.cls === 'hard_stop')
    return `Auto mode refused this and will not ask. ${reason}. Do not try another way to do the same thing. Carry on without it, and say in your answer what you skipped.`;
  return `Auto mode did not run this, and nobody was asked. ${reason}. Carry on without it, or with a safer step, and say in your answer what you skipped and why.`;
}

/** A short form of what a call was on, for the summary: a path, a command or an address, with secrets masked. */
export function whatOf(resource: string): string {
  const r = redactText(resource.replace(/^(fs|shell|http|https|web|mcp):/i, ''));
  return r.length > 120 ? `${r.slice(0, 117)}...` : r;
}

/** The verdict for a delete that is outside the task, or that Undo cannot put back. */
export const NO_UNDO_VERDICT: AskVerdict = NO_UNDO;
export const FORCE_PUSH_VERDICT: AskVerdict = FORCE_PUSH;
