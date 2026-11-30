/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: what a turn's work leaves behind, no model
 *  Ref      |  ROADMAP.md HO2 · spec RL1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Fill the task state as the work happens, not only when a
 *           |  compaction runs: the plan an answer lays out, the next
 *           |  step, what the person decided or approved, the goal in
 *           |  their first request, and the files a tool wrote.
 *  How      |  `extractWork` reads the person's message and the answer
 *           |  and returns the events to append (pure). `TurnWork`
 *           |  appends them after an answer, and `fileEventOf` reads a
 *           |  settled `fs_write` or `fs_delete` call. Each event is
 *           |  skipped when the state already holds it.
 *  Note     |  Nothing here calls a model. A decision or a goal comes
 *           |  from the person's own words (trust `person`); a plan or
 *           |  next step is the model's own text (trust `own`). Tool
 *           |  results and sources are never read for any of it. A
 *           |  compaction's refresh still replaces these with a better
 *           |  reading; a plan or next step the person wrote stays.
 * ------------------------------------------------------------------
 */

import type { StateTrust, TaskState } from '@nvx/contracts';
import { decisionKey } from './fold';
import { hashContent, type TaskRecorder } from './recorder';
import type { TaskStateLog } from './store';

export interface WorkEvent {
  kind: string;
  payload: unknown;
  trust?: StateTrust;
}

const clip = (s: string, max: number): string => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};
const plainMarks = (s: string) => s.replace(/\*\*|__|`/g, '');
const cap = (s: string) => (s ? s[0]?.toUpperCase() + s.slice(1) : s);

const ITEM = /^\s*(?:\d{1,2}[.)]|[-*]\s*\[[ xX]\])\s+(\S.*)$/;
const PLAN_CUE = /\b(?:plan|steps?|approach|roadmap|order of work|stages?|to do|tasks?)\b/i;

/** The first run of two or more numbered (or checkbox) lines that reads as a plan, else null. */
export function planFrom(answer: string): string[] | null {
  const lines = answer.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    if (!ITEM.test(lines[i] as string)) {
      i++;
      continue;
    }
    const start = i;
    const items: string[] = [];
    while (i < lines.length && ITEM.test(lines[i] as string)) {
      items.push(clip(plainMarks(ITEM.exec(lines[i] as string)?.[1] ?? ''), 200));
      i++;
    }
    // The line before the list, skipping blanks: "Here is the plan:" and the like.
    let before = start - 1;
    while (before >= 0 && !(lines[before] as string).trim()) before--;
    const cue = before >= 0 ? PLAN_CUE.test(lines[before] as string) : false;
    if (items.length >= 2 && (cue || (items.length >= 3 && PLAN_CUE.test(answer))))
      return items.filter(Boolean).slice(0, 12);
  }
  return null;
}

const NEXT = /^\s*(?:\*\*)?(?:next(?:\s+step)?|up next)(?:\*\*)?\s*:\s*(?:\*\*)?(\S.{2,299})$/im;
/** An explicit "Next: ..." line in an answer. */
export const nextFrom = (answer: string): string | null => {
  const m = NEXT.exec(answer);
  return m ? clip(plainMarks(m[1] ?? ''), 300) || null : null;
};

const VERBS = String.raw`(?:go with|use|pick|choose|stick with|keep|drop|skip|switch to)`;
const DECIDE = new RegExp(
  [
    String.raw`let'?s\s+${VERBS}`,
    String.raw`we(?:'ll|\s+will)\s+${VERBS}`,
    String.raw`i(?:'ll|\s+will)\s+${VERBS}`,
    String.raw`i(?:'ve|\s+have)?\s+decided\s+(?:to|on)`,
    String.raw`(?:we|i)\s+(?:are|am)\s+going\s+with`,
    String.raw`going\s+with`,
  ]
    .map((p) => String.raw`\b${p}\s+[^.!?\n]{3,200}`)
    .join('|'),
  'i',
);
const LEAD = /^(?:let'?s|we(?:'ll|\s+will)|i(?:'ll|\s+will)|(?:we|i)\s+(?:are|am))\s+/i;

/**
 * QF15f: only the words the person typed. Quoted lines (`>`), fenced and indented code, a forwarded or
 * replied-to message ("From:", "On ... wrote:", "Begin forwarded message") and a long pasted paragraph are
 * dropped, so text from an email or a page never becomes a decision or a goal in the person's name.
 */
export function typedWords(text: string): string {
  const out: string[] = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    if (/^\s*>/.test(line) || /^(?: {4}|\t)\S/.test(line)) continue;
    if (
      /^\s*(?:-{3,}\s*original message\s*-{3,}|begin forwarded message|-{2,}\s*forwarded message)/i.test(line)
    )
      break;
    if (/^\s*(?:from|sent)\s*:\s*\S/i.test(line)) break;
    if (/\bwrote\s*:\s*$/i.test(line)) break;
    out.push(line);
  }
  // A long paragraph is a paste, not a request.
  return out
    .join('\n')
    .split(/\n\s*\n/)
    .filter((p) => p.length <= 600)
    .join('\n\n');
}

/** What the person decided in this message, in their own words, or null. */
export function decisionFrom(userText: string): { what: string; why: string } | null {
  if (userText.trimStart().startsWith('/')) return null;
  for (const sentence of typedWords(userText).split(/(?<=[.!?])\s+|\n+/)) {
    if (/\?\s*$/.test(sentence)) continue;
    const m = DECIDE.exec(sentence);
    if (!m) continue;
    const [head, ...rest] = m[0].split(/\s*(?:,|;|\bbecause\b|\bso that\b)\s*/);
    const what = cap(clip((head ?? '').replace(LEAD, '').replace(/^decided\s+/i, ''), 300));
    if (what.split(/\s+/).length < 2) continue;
    return { what, why: clip(rest.join(', '), 400) || 'You said so in this thread.' };
  }
  return null;
}

const GOAL_CUE =
  /\b(?:i\s+want\s+to|i\s+need\s+to|i'?m\s+trying\s+to|i\s+am\s+trying\s+to|we\s+need\s+to|help\s+me|my\s+goal\s+is|the\s+goal\s+is|i'?d\s+like\s+to|i\s+would\s+like\s+to)\b/i;

/** The goal in a first request: its first sentence, when it says what the person is after. */
export function goalFrom(userText: string): string | null {
  if (userText.trimStart().startsWith('/')) return null;
  const first =
    typedWords(userText)
      .trim()
      .split(/(?<=[.!?])\s+|\n+/)[0] ?? '';
  if (!GOAL_CUE.test(first) || first.split(/\s+/).length < 4) return null;
  return clip(first.replace(/[.!]+$/, ''), 300);
}

/** The events one turn's texts make against the state so far. Nothing already held is written again. */
export function extractWork(a: {
  userText: string;
  answerText: string;
  state: TaskState | null;
}): WorkEvent[] {
  const out: WorkEvent[] = [];
  const s = a.state;

  if (!s?.goal || s.goal.source === 'title') {
    const goal = goalFrom(a.userText);
    if (goal && goal !== s?.goal?.text)
      out.push({ kind: 'goal.set', payload: { text: goal, source: 'model' }, trust: 'person' });
  }

  const plan = planFrom(a.answerText);
  const planNew = plan && JSON.stringify(plan) !== JSON.stringify(s?.plan ?? []);
  if (plan && planNew) out.push({ kind: 'plan.set', payload: { steps: plan, source: 'model' } });

  const next = nextFrom(a.answerText) ?? (planNew && !s?.next ? (plan?.[0] ?? null) : null);
  if (next && next !== s?.next) out.push({ kind: 'next.set', payload: { text: next, source: 'model' } });

  const d = decisionFrom(a.userText);
  if (d) {
    const have = new Set([...(s?.decisions ?? []).map((x) => decisionKey(x.what)), ...(s?.dismissed ?? [])]);
    if (!have.has(decisionKey(d.what))) out.push({ kind: 'decision.made', payload: d, trust: 'person' });
  }
  return out;
}

/** A file a settled tool call wrote or deleted, read from the call's own arguments. Null for anything else. */
export function fileEventOf(
  tool: string,
  args: unknown,
  ok: boolean,
): { path: string; hashBefore: null; hashAfter: string | null; status: 'applied' } | null {
  if (!ok || (tool !== 'fs_write' && tool !== 'fs_delete')) return null;
  const a = (args ?? {}) as { path?: unknown; content?: unknown };
  if (typeof a.path !== 'string') return null;
  const path = a.path.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!path || path.length > 500 || path.split('/').some((p) => p === '..' || p === '')) return null;
  return {
    path,
    hashBefore: null,
    hashAfter: tool === 'fs_delete' ? null : hashContent(String(a.content ?? '')),
    status: 'applied',
  };
}

/** Appends what a turn's work leaves behind. Never throws into a run: the record is a mirror. */
export class TurnWork {
  constructor(
    private readonly recorder: TaskRecorder,
    private readonly log: TaskStateLog,
    private readonly contextOf: (runId: string) => Promise<{ baseRunId: string | null } | null>,
    private readonly onFault: (runId: string, err: unknown) => void = () => undefined,
  ) {}

  private async stateOf(runId: string): Promise<TaskState | null> {
    const own = await this.log.get(runId);
    if (own) return own.state;
    const base = (await this.contextOf(runId))?.baseRunId;
    return base ? ((await this.log.get(base))?.state ?? null) : null;
  }

  /** An answer finished: the plan, next step, decision and goal its turn made. Returns how many were written. */
  async afterAnswer(a: { runId: string; userText: string; answerText: string }): Promise<number> {
    try {
      const events = extractWork({ ...a, state: await this.stateOf(a.runId) });
      return await this.recorder.mirrorWork(a.runId, events);
    } catch (err) {
      this.onFault(a.runId, err);
      return 0;
    }
  }

  /** A tool call settled: a file it wrote or deleted joins the record. */
  async toolSettled(a: { runId: string; tool: string; args: unknown; ok: boolean }): Promise<boolean> {
    const f = fileEventOf(a.tool, a.args, a.ok);
    return f ? this.recorder.mirrorFile(a.runId, f) : false;
  }
}
