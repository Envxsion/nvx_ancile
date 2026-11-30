/**
 * ------------------------------------------------------------------
 *  Title    |  Memory capture and reconciliation
 *  Ref      |  DESIGN.md §6.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Learn from use: corrections become preferences, a
 *           |  failure followed by a fix becomes a lesson, durable
 *           |  conclusions become project findings, repeated model
 *           |  trouble becomes a model quirk.
 *  How      |  Detectors run after a turn (utility task class, never
 *           |  blocking). Cheap heuristics decide whether a model is
 *           |  asked at all. Candidates are reconciled against the
 *           |  nearest existing entries (ADD / UPDATE / SUPERSEDE /
 *           |  NOOP), then auto-applied above the type's threshold or
 *           |  proposed. Anything that came from tool or source content
 *           |  is only ever proposed: memory cannot be poisoned by a
 *           |  web page.
 *  Note     |  This file is pure: the model calls and the writing live
 *           |  in service.ts. reconcileLocally() is the fallback when
 *           |  no model answers, and the reference the prompt is held to.
 *           |  The idle trigger exists (service.onIdle, used by passive
 *           |  memory, passive.ts). TODO(phase-5): project findings when a
 *           |  notebook thread goes idle hook onto it, and model quirks
 *           |  from model_stats thresholds.
 * ------------------------------------------------------------------
 */

import type { AutonomyTier, Part } from '@nvx/contracts';
import { z } from 'zod';
import { similarity, words } from './index';
import { parseScopePath } from './scopes';

export type CaptureKind = 'preference' | 'failure_lesson' | 'project_finding' | 'model_quirk';
export type ReconcileOp = 'add' | 'update' | 'supersede' | 'noop';
export type Provenance = 'user_message' | 'run_outcome' | 'tool_output' | 'source_content';

export interface CaptureCandidate {
  kind: CaptureKind;
  targetPath: string;
  section: string;
  text: string;
  confidence: number;
  evidence: { threadId?: string; messageId?: string; runId?: string; quote?: string }[];
  provenance: Provenance;
  /**
   * M2: the person said "remember that..." or "never..." in their own words. Only
   * the explicit detector sets it, and only applyPolicy honours it, and only with
   * provenance user_message (GR3).
   */
  explicit?: boolean;
  /** M8: the fix worked and the cause is known, so one sighting is enough. */
  verified?: boolean;
  /**
   * Learned in passing, from the person's own words, without being asked. It is proposed
   * the first time and saved without a yes only once it has been said a second time
   * (`repeated`, decided from the mention ledger in passive.ts). Never set for content
   * that is not the person's own message.
   */
  passive?: boolean;
  repeated?: boolean;
  /** The person took something back ("scrap that", "I've moved to..."): replace the closest entry. */
  reversal?: boolean;
  /**
   * RF1b: a fact drawn from outside content (a page, mail, a source): proposed in every tier, never applied
   * on its own, whatever the injection check says.
   */
  proposeOnly?: boolean;
  /** RF1b: applied only in Auto; Balanced and Manual propose (a project fact, not the person's own words). */
  autoTierOnly?: boolean;
  /** A few words on where this came from, shown as the start of the rationale ("Noticed in passing."). */
  note?: string;
}

export interface ReconcileDecision {
  op: ReconcileOp;
  /** Entry key being updated or superseded. */
  targetKey?: string;
  text: string;
  rationale: string;
}

/**
 * Auto-apply or propose. The poisoning rule is enforced here, not in the
 * prompt: content the user did not write themselves never auto-applies,
 * except in Auto (R1, GR3) once the injection check has cleared it.
 *
 * R1, by autonomy tier (packages/contracts/src/autonomy.ts):
 * - Manual: everything is proposed (the person's own "remember that..." is still theirs to save).
 * - Balanced: as before: the capture mode and each type's threshold decide.
 * - Auto: learning applies on its own, with Undo; a fact from outside content (a tool's output, a source)
 *   applies only when `cleared` says the injection check found nothing in it, and (GH1g B20) only to a
 *   thread or a task, where it reaches no other work. For "you" or a notebook it is proposed, whatever the
 *   check says: a page that states a plain false fact must not become a note sent with every later request.
 * Learning switched off stays off in every tier.
 */
export function applyPolicy(
  c: CaptureCandidate,
  d: ReconcileDecision,
  autoApplyThreshold: number | null,
  mode: 'propose_all' | 'auto_confident' | 'off',
  tier: AutonomyTier = 'balanced',
  cleared = false,
): 'skip' | 'propose' | 'auto_apply' {
  if (d.op === 'noop') return 'skip';
  // GR3: the person's own explicit request is theirs to make, so it is saved (with a
  // note and Undo) in any mode. With learning off it waits in the inbox instead of
  // vanishing. Nothing else gets this: not a tool, a source or another model's words.
  if (c.explicit && c.provenance === 'user_message') return mode === 'off' ? 'propose' : 'auto_apply';
  if (mode === 'off') return 'skip';
  if (c.proposeOnly) return 'propose';
  if (c.autoTierOnly && tier !== 'auto') return 'propose';
  if (c.provenance === 'tool_output' || c.provenance === 'source_content')
    return tier === 'auto' && cleared && parseScopePath(c.targetPath) !== null ? 'auto_apply' : 'propose';
  if (tier === 'manual') return 'propose';
  if (tier === 'auto') return 'auto_apply';
  // Learned in passing: a proposal the first time, saved when the person said it again.
  if (c.passive)
    return c.provenance === 'user_message' && c.repeated && mode === 'auto_confident'
      ? 'auto_apply'
      : 'propose';
  if (mode === 'propose_all' || autoApplyThreshold === null) return 'propose';
  return c.confidence >= autoApplyThreshold ? 'auto_apply' : 'propose';
}

/* ---- What the utility model returns (prompts/memory/*) ----------------------- */

const conf = z.coerce.number().min(0).max(1);

export const CorrectionDetection = z.object({
  is_correction: z.boolean(),
  durable: z.boolean(),
  scope: z.enum(['user', 'notebook', 'none']),
  statement: z.string().max(400),
  confidence: conf,
  /** What went wrong, for a lesson: only when the person was correcting the answer. */
  lesson: z
    .object({
      asked: z.string().max(200),
      did: z.string().max(200),
      wanted: z.string().max(200),
    })
    .nullish(),
});
export type CorrectionDetection = z.infer<typeof CorrectionDetection>;

export const ReconcileOutput = z.object({
  op: z.enum(['add', 'update', 'supersede', 'noop']),
  target_key: z.string().nullable().optional(),
  text: z.string().max(600),
  reason: z.string().max(600).default(''),
});

export const FailureLesson = z.object({
  topic: z.string().max(60),
  title: z.string().max(160),
  symptom: z.string().max(500),
  cause: z.string().max(500),
  fix: z.string().max(500),
  recognise: z.string().max(300),
  confidence: conf,
  /** The evidence does not show why it failed or what fixed it: write no lesson. */
  skip: z.boolean().optional(),
});
export type FailureLesson = z.infer<typeof FailureLesson>;

/** Built-in prompt text, used when prompts/ is not on disk (tests, a bare build). */
export const PROMPTS = {
  detect: {
    id: 'memory.detect-correction',
    output: 'CorrectionDetection',
    fallback:
      'Decide whether the user corrects the assistant in a way worth remembering for future conversations. Fields: is_correction, durable, scope ("user"|"notebook"|"none"), statement (one short general third-person instruction), confidence, lesson (only when they asked for something earlier and this corrects the answer: {asked, did, wanted}, each a short phrase; otherwise null). A reply that takes something back or says it has changed ("scrap that", "I have moved to...") is a correction too: the statement is what is true now.\n\n{{#earlier_request}}They had asked:\n{{earlier_request}}\n\n{{/earlier_request}}Assistant said:\n{{assistant_message}}\n\nUser replied:\n{{user_message}}\n{{#edited_from}}\n(The user edited an earlier message. It originally said: {{edited_from}} That wording is replaced: the statement must come from the reply above only.)\n{{/edited_from}}',
  },
  reconcile: {
    id: 'memory.reconcile',
    output: 'ReconcileDecision',
    fallback:
      'Choose add, update, supersede or noop for the candidate memory entry against the closest existing entries. Give target_key for update and supersede.\n\nCandidate:\n{{candidate}}\n\nClosest existing entries:\n{{neighbours}}',
  },
  lesson: {
    id: 'memory.failure-lesson',
    output: 'FailureLesson',
    fallback:
      'A task failed, then succeeded. Write the lesson. Fields: topic (slug), title, symptom, cause, fix, recognise, confidence, skip. State the cause from the error text and the change that worked (a wrong name, a missing file, a bad argument). If the evidence does not show why it failed, set skip to true and write no lesson. Never include absolute paths or folder names from this computer: use paths relative to the workspace.\n\nGoal: {{goal}}\n\nWhat failed:\n{{failed_steps}}\n\nWhat worked:\n{{successful_steps}}\n\nWhat the user said:\n{{user_remarks}}',
  },
} as const;

/* ---- Heuristics: is a model worth asking? ------------------------------------- */

/** The user's own words: quoted lines, code and pasted blocks removed. */
/**
 * True when a statement leans on words that only the superseded wording had:
 * the user edited PELICAN to WALRUS, and the statement still says pelican.
 */
export function staleStatement(statement: string, current: string, original: string | null): boolean {
  if (!original) return false;
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
  const now = words(current);
  const old = words(original);
  return [...words(statement)].some((w) => old.has(w) && !now.has(w));
}

export function ownWords(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .split('\n')
    .filter((l) => !/^\s*>/.test(l))
    .join('\n')
    .replace(/"[^"\n]{60,}"/g, ' ')
    .trim();
}

/**
 * Taking something back or changing it: "actually scrap that", "ignore what I said about...",
 * "I've moved to...", "not anymore", "changed my mind". These need no assistant answer to reply to.
 */
const REVERSAL =
  /\b(scrap that|scratch that|ignore (?:what i (?:said|told you)|that|my (?:last|previous|earlier))|forget (?:that|what i (?:said|told you))|disregard (?:that|what i (?:said|told you))|(?:i'?ve|i have|we'?ve|we have) (?:now )?(?:moved|switched|changed|migrated)|(?:i|we) (?:now|just) (?:use|moved|switched)|not any ?more|no longer|changed my mind|that'?s changed|that has changed|(?:i|we) used to)\b/i;

/**
 * Saying what is true now, against what was: "oolong now, not mint tea", "X rather than Y now".
 * A plain contrast between the new and the old.
 */
const NOW_NOT = /\bnow,?\s+(?:not|instead of|rather than)\b/i;

/** The message sets what is true now against what was, plainly enough to act on without a model. */
export const contrast = (userText: string) => NOW_NOT.test(ownWords(userText));

/** True when the person's own words take something back or say it has changed. */
export function reversalSignal(userText: string): boolean {
  const own = ownWords(userText);
  return !!own && own.length <= 1_500 && (REVERSAL.test(own) || NOW_NOT.test(own));
}

/** The words that only take something back, at the start of a sentence. */
const TAKE_BACK =
  /^\s*(?:(?:actually|no|nope|wait|sorry|hmm|oh|ok|okay)[,.!\s]+)*(?:please\s+)?(?:scrap|scratch|ignore|forget|disregard|never mind)(?:\s+(?:that|this|it|what i (?:said|told you)(?:\s+(?:earlier|before|just now))?|my (?:last|previous|earlier) (?:message|one|answer)))?\s*[:;,.!\-–\u2014]*\s*/i;

const SUBJECT: [RegExp, string][] = [
  [/^(?:i|we)\s+(?:have\s+|'ve\s+)?(?:now\s+)?(?:moved|switched|changed|migrated)\s+to\s+/i, 'Now uses '],
  [/^i\s+(?:now\s+)?(?:am|'m)\s+/i, 'Is '],
  [/^i\s+(?:now\s+)?(?:have|'ve)\s+/i, 'Has '],
];

const third = (verb: string) =>
  /(?:s|sh|ch|x|z|o)$/i.test(verb)
    ? `${verb}es`
    : /[^aeiou]y$/i.test(verb)
      ? `${verb.slice(0, -1)}ies`
      : `${verb}s`;

/**
 * What a reversal says is true now, without a model: the message with the take-back words cut
 * off ("Actually no, scrap that: I drink oolong now, not mint tea." gives "Drinks oolong now, not
 * mint tea."). Empty when nothing is left, or when what is left is not a statement.
 */
export function reversalStatement(userText: string): string {
  const own = ownWords(userText).replace(/\s+/g, ' ');
  const sentences = own.split(/(?<=[.!?])\s+/).map((x) => x.replace(TAKE_BACK, '').trim());
  let s = sentences.filter((x) => x.length > 0 && !REVERSAL_ONLY.test(x)).join(' ');
  s = s.replace(/^(?:and\s+|so\s+|now\s+)/i, '').trim();
  if (s.split(/\s+/).length < 3 || /\?\s*$/.test(s)) return '';
  for (const [re, to] of SUBJECT) if (re.test(s)) return asEntry(s.replace(re, to));
  const m = /^i\s+(?:now\s+|just\s+)?([a-z]+)\b\s*(.*)$/i.exec(s);
  if (m?.[1] && !/^(?:am|have|are|was|were|will|would|can|could|should|do|did)$/i.test(m[1])) {
    const verb = third(m[1].toLowerCase());
    return asEntry(`${verb} ${(m[2] ?? '').replace(/\bmy\b/gi, 'their').replace(/\bour\b/gi, 'their')}`);
  }
  return asEntry(s.replace(/\bmy\b/gi, 'their'));
}

const REVERSAL_ONLY = /^(?:that|this|it)$/i;

const OPENERS =
  /^(no\b|nope\b|not\b|wrong\b|actually\b|stop\b|don'?t\b|do not\b|never\b|always\b|please (use|don'?t|do not|stop|always|never)\b|use\b|i (prefer|want|asked|said|meant|told you)\b|that'?s (not|wrong)\b|instead\b)/i;
const ANYWHERE =
  /\b(always|never|from now on|in future|in the future|going forward|next time|every time|instead of|i prefer|i'?d prefer|i'?d rather|please don'?t|stop (using|adding|doing)|don'?t (use|add|ever)|do not (use|add))\b/i;

/**
 * Cheap and generous: true when the reply could be a correction worth
 * asking a model about. Only ever about the user's own words.
 */
export function correctionSignal(input: {
  userText: string;
  /** The assistant message being replied to (or the edited one's answer). */
  assistantText: string | null;
  editedFrom: string | null;
}): boolean {
  const own = ownWords(input.userText);
  if (!own || own.length > 1_500) return false;
  if (input.editedFrom !== null) return true;
  if (REVERSAL.test(own) || NOW_NOT.test(own)) return true;
  if (!input.assistantText) return false;
  return OPENERS.test(own) || ANYWHERE.test(own);
}

/* ---- Fail, then succeed ------------------------------------------------------- */

export interface ToolAttempt {
  callId: string;
  tool: string;
  args: unknown;
  ok: boolean;
  result: string;
}

export interface FailureEpisode {
  tool: string;
  failed: ToolAttempt[];
  succeeded: ToolAttempt;
}

const brief = (v: unknown, max = 400) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > max ? `${s.slice(0, max)}…` : s;
};

/** Tool calls of a turn paired with their results, in order. Declined calls are not failures. */
export function toolAttempts(parts: Part[]): ToolAttempt[] {
  const calls = new Map<string, Extract<Part, { type: 'tool_call' }>>();
  const out: ToolAttempt[] = [];
  for (const p of parts) {
    if (p.type === 'tool_call') calls.set(p.call_id, p);
    else if (p.type === 'tool_result' && p.declined_reason === undefined) {
      const c = calls.get(p.call_id);
      if (c) out.push({ callId: c.call_id, tool: c.tool, args: c.args, ok: p.ok, result: brief(p.result) });
    }
  }
  return out;
}

/** Each tool that failed and later succeeded within the turn: one episode per tool. */
export function failureEpisodes(parts: Part[]): FailureEpisode[] {
  const attempts = toolAttempts(parts);
  const out: FailureEpisode[] = [];
  const done = new Set<string>();
  attempts.forEach((a, i) => {
    if (a.ok || done.has(a.tool)) return;
    const fix = attempts.slice(i + 1).find((b) => b.tool === a.tool && b.ok);
    if (!fix) return;
    done.add(a.tool);
    out.push({
      tool: a.tool,
      failed: attempts.slice(i, attempts.indexOf(fix)).filter((b) => b.tool === a.tool && !b.ok),
      succeeded: fix,
    });
  });
  return out;
}

/** A file-name-friendly topic. */
export function topicSlug(s: string): string {
  const slug = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
  return slug || 'general';
}

const WORKSPACE_ROOT = /(?:[A-Za-z]:)?(?:[\\/][^\\/\s"'`]+)*?[\\/]data[\\/]workspace[\\/]/gi;
const HOME_PATH = /(?:\b[A-Za-z]:[\\/]Users|\/Users|\/home)[\\/][^\\/\s"'`]+(?:[\\/][^\s"'`]*)?/g;
const DRIVE_PATH = /\b[A-Za-z]:[\\/][^\s"'`]*/g;
const lastName = (p: string) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? '';

/**
 * A lesson is kept in memory that can sync to a remote, so it never carries where this computer
 * keeps things. A path inside the workspace becomes relative to it; any other absolute path
 * (a home folder, a drive) becomes "<path>/" and its last name.
 */
export function scrubPaths(text: string): string {
  return text
    .replace(WORKSPACE_ROOT, '')
    .replace(HOME_PATH, (p) => `<path>/${lastName(p)}`)
    .replace(DRIVE_PATH, (p) => `<path>/${lastName(p)}`);
}

/** One bullet, in the shape FAILURES/README.md describes. */
export function lessonText(l: FailureLesson): string {
  const clean = (s: string) => scrubPaths(s).replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  return `**${clean(l.title)}.** Symptom: ${clean(l.symptom)}. Cause: ${clean(l.cause)}. Fix: ${clean(l.fix)}. Recognise: ${clean(l.recognise)}.`;
}

/** Without a model: a plain lesson from the attempts themselves. */
export function lessonLocally(e: FailureEpisode): FailureLesson {
  const first = e.failed[0] as ToolAttempt;
  return {
    topic: topicSlug(e.tool.replace(/^fs_/, 'files-')),
    title: `${e.tool} failed before it worked`,
    symptom: first.result.split('\n')[0]?.slice(0, 200) ?? 'It failed',
    cause: 'Unclear',
    fix: `Called again with ${brief(e.succeeded.args, 160)}`,
    recognise: `The same error from ${e.tool}`,
    confidence: 0.6,
  };
}

/* ---- Reconcile ---------------------------------------------------------------- */

export interface Neighbour {
  key: string;
  text: string;
}

const NEGATION = /\b(not|never|no|don'?t|doesn'?t|avoid|without|stop)\b/i;

/**
 * The deterministic fallback, after mem0's rules: an entry that already says
 * it is a no-op; the same subject said better is an update; the same subject
 * with the opposite stance is a supersede; anything else is an add.
 */
export function reconcileLocally(candidate: string, neighbours: Neighbour[]): ReconcileDecision {
  const cw = words(candidate);
  let best: { n: Neighbour; s: number } | null = null;
  for (const n of neighbours) {
    const s = similarity(cw, n.text);
    if (!best || s > best.s) best = { n, s };
  }
  if (!best || best.s < 0.5)
    return { op: 'add', text: candidate, rationale: 'Nothing similar is remembered.' };
  const flips = NEGATION.test(candidate) !== NEGATION.test(best.n.text);
  if (flips)
    return {
      op: 'supersede',
      targetKey: best.n.key,
      text: candidate,
      rationale: 'This replaces an entry that said the opposite.',
    };
  if (best.s >= 0.9 || candidate.trim().toLowerCase() === best.n.text.trim().toLowerCase())
    return { op: 'noop', targetKey: best.n.key, text: best.n.text, rationale: 'Already remembered.' };
  return {
    op: 'update',
    targetKey: best.n.key,
    text: candidate.length >= best.n.text.length ? candidate : best.n.text,
    rationale: 'Says the same thing as an existing entry.',
  };
}

/** A model's decision, held to the rules: unknown keys and empty text fall back. */
export function checkDecision(
  out: z.infer<typeof ReconcileOutput> | null,
  candidate: string,
  neighbours: Neighbour[],
): ReconcileDecision {
  if (!out) return reconcileLocally(candidate, neighbours);
  const key = out.target_key ?? undefined;
  const known = key !== undefined && neighbours.some((n) => n.key === key);
  if ((out.op === 'update' || out.op === 'supersede') && !known)
    return reconcileLocally(candidate, neighbours);
  const text = out.text.trim() || candidate;
  return { op: out.op, ...(known && { targetKey: key }), text, rationale: out.reason || 'Model decision.' };
}

/** Neighbours as the reconcile prompt shows them. */
export const formatNeighbours = (ns: Neighbour[]) =>
  ns.length ? ns.map((n) => `- [${n.key}] ${n.text}`).join('\n') : '(none)';

/** One sentence, capitalised, ending in a full stop. */
export function asEntry(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return t;
  const cap = t[0]?.toUpperCase() + t.slice(1);
  return /[.!?]$/.test(cap) ? cap : `${cap}.`;
}
