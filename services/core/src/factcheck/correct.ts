/**
 * ------------------------------------------------------------------
 *  Title    |  Correct this: rewrite one contradicted sentence as a branch
 *  Ref      |  ROADMAP.md FC5 · DESIGN.md §10 · docs/factcheck.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When a check finds a claim contradicted, "Correct this"
 *           |  writes a new version of the answer as a sibling branch of
 *           |  the same message. Only that sentence changes, rewritten
 *           |  from the evidence the check cited; every other part of the
 *           |  answer is copied as it was. The person gets a word diff and
 *           |  a list of other sentences that may lean on the old one.
 *  How      |  planCorrection finds the sentence inside one text part and
 *           |  refuses code, table cells and spans that cross a part.
 *           |  The model sees the sentence and its evidence inside the
 *           |  untrusted wrapper and returns the sentence only. Evidence
 *           |  whose source has since been removed is left out; with none
 *           |  left nothing is written. The branch is a new assistant
 *           |  message with the same parent and edit_of_id set to the
 *           |  original, so the existing branch switcher shows it.
 *  Note     |  Free corrects one claim per request.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { AncileError, type EffectiveScope, type ModelConfig, type Part } from '@nvx/contracts';
import { ulid } from 'ulid';
import { z } from 'zod';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import { asUntrusted, ruleOfTemplate } from '../gateway/untrusted';
import type { SourceIntegrity } from '../knowledge/integrity';
import { type MessageRecord, type ThreadRepo, textOf } from '../threads/repo';
import { scopeAllow } from './allow';
import { CheckBudget, DEFAULT_LIMITS } from './budget';
import { evidenceBlock, judgeChain, structured } from './steps';
import type { ClaimEvidence, FactcheckClaim } from './types';

/* ---- Pure parts --------------------------------------------------------------- */

export type DiffPiece = { type: 'same' | 'del' | 'add'; text: string };

/** A word-level diff (longest common run of words), for the card under "Correct this". */
export function wordDiff(before: string, after: string): DiffPiece[] {
  const a = before.split(/(\s+)/).filter(Boolean);
  const b = after.split(/(\s+)/).filter(Boolean);
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: DiffPiece[] = [];
  const push = (type: DiffPiece['type'], text: string) => {
    const last = out.at(-1);
    if (last && last.type === type) last.text += text;
    else out.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push('same', a[i]!);
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) push('del', a[i++]!);
    else push('add', b[j++]!);
  }
  while (i < n) push('del', a[i++]!);
  while (j < m) push('add', b[j++]!);
  return out;
}

/** Is this offset inside a fenced code block of the text? */
function insideFence(text: string, at: number): boolean {
  let open = false;
  let pos = 0;
  for (const line of text.split('\n')) {
    const fence = /^\s*(```|~~~)/.test(line);
    if (at >= pos && at <= pos + line.length) return fence || open;
    if (fence) open = !open;
    pos += line.length + 1;
  }
  return open;
}

export interface CorrectionPlan {
  start: number;
  end: number;
  original: string;
}

const refuse = (code: string, title: string, hint: string, status = 422) =>
  new AncileError({ code, title, hint, status, errorClass: 'permanent' });

/**
 * Where the claim's sentence sits in the answer's text, or why it cannot be corrected. The offsets come
 * from the check; if the text there is no longer the claim (the answer was edited) the claim is looked
 * for by its words, and refused when it is missing or appears twice.
 */
export function planCorrection(
  answer: string,
  claim: { text: string; char_start: number; char_end: number },
) {
  let start = claim.char_start;
  let end = claim.char_end;
  if (answer.slice(start, end) !== claim.text) {
    const first = answer.indexOf(claim.text);
    if (first < 0 || answer.indexOf(claim.text, first + 1) >= 0)
      throw refuse(
        'factcheck.correct_moved',
        'That sentence is no longer in the answer',
        'The answer has changed since it was checked. Check it again, then correct the claim.',
        409,
      );
    start = first;
    end = first + claim.text.length;
  }
  const original = answer.slice(start, end);
  if (insideFence(answer, start) || /`/.test(original))
    throw refuse(
      'factcheck.correct_code',
      'This claim is in code',
      'Ancile does not rewrite code. Edit the code yourself, using the evidence shown with the claim.',
    );
  const lineStart = answer.lastIndexOf('\n', start - 1) + 1;
  const lineEnd = (() => {
    const i = answer.indexOf('\n', end);
    return i < 0 ? answer.length : i;
  })();
  const line = answer.slice(lineStart, lineEnd);
  if (/^\s*\|.*\|\s*$/.test(line) || /\||\n/.test(original))
    throw refuse(
      'factcheck.correct_table',
      'This claim is in a table',
      'Ancile does not rewrite table cells. Edit the cell yourself, using the evidence shown with the claim.',
    );
  return { start, end, original } satisfies CorrectionPlan;
}

/** Swap the span in the answer's text parts (offsets are into the text parts joined) and copy the rest. */
export function replaceInParts(parts: Part[], start: number, end: number, next: string): Part[] {
  let pos = 0;
  let done = false;
  const out = parts.map((p) => {
    if (p.type !== 'text') return p;
    const from = pos;
    const to = pos + p.text.length;
    pos = to;
    if (done || start < from || end > to) return p;
    done = true;
    return { ...p, text: p.text.slice(0, start - from) + next + p.text.slice(end - from) };
  });
  if (!done)
    throw refuse(
      'factcheck.correct_span',
      'That sentence runs across two parts of the answer',
      'Ancile only rewrites a sentence inside one passage of text. Edit it yourself, using the evidence shown with the claim.',
    );
  return out;
}

const WORD = /[\p{L}\p{N}]{5,}/gu;
const NUM = /\d[\d.,]*/g;

/** Other checked claims that share a number or at least two longer words with the one rewritten. */
export function mayAffect(
  claim: Pick<FactcheckClaim, 'id' | 'text'>,
  all: Pick<FactcheckClaim, 'id' | 'text'>[],
): { id: string; text: string }[] {
  const words = new Set((claim.text.toLowerCase().match(WORD) ?? []).filter(Boolean));
  const nums = new Set(claim.text.match(NUM) ?? []);
  return all
    .filter((o) => o.id !== claim.id)
    .filter((o) => {
      const shared = (o.text.toLowerCase().match(WORD) ?? []).filter((w) => words.has(w));
      const sharedNum = (o.text.match(NUM) ?? []).some((n) => nums.has(n));
      return sharedNum || new Set(shared).size >= 2;
    })
    .map((o) => ({ id: o.id, text: o.text }))
    .slice(0, 5);
}

/* ---- The correction ----------------------------------------------------------- */

const RawSentence = z.object({ sentence: z.string().nullable(), reason: z.string().optional() });

const SYSTEM =
  'You correct one sentence inside NVX Ancile. Reply with one JSON object only, no prose and no code fence.';

const WRAPPER_FALLBACK = `<untrusted kind="{{kind}}" origin="{{origin}}" id="{{marker}}">
{{content}}
</untrusted id="{{marker}}">`;

export type CheckedClaim = Pick<
  FactcheckClaim,
  'id' | 'text' | 'char_start' | 'char_end' | 'verdict' | 'evidence'
>;

export interface CorrectDeps {
  gateway: Gateway;
  registry: ModelRegistry;
  repo: ThreadRepo;
  familyOf: (modelId: string | null) => string | null;
  scopeOf?: (ref: { threadId: string }) => Promise<EffectiveScope>;
  integrity?: SourceIntegrity | undefined;
  /** The latest finished check of a message. */
  latest: (messageId: string) => Promise<{ id: string; claims: CheckedClaim[] } | undefined>;
}

export interface CorrectResult {
  message_id: string;
  thread_id: string;
  claim_id: string;
  original: string;
  corrected: string;
  diff: DiffPiece[];
  model_id: string;
  /** Evidence left out because its source was removed since the check, and how many were used. */
  evidence_used: number;
  evidence_removed: number;
  /** Cited passages whose source has changed since the check: the card says so. */
  evidence_changed: number;
  may_affect: { id: string; text: string }[];
}

/** The evidence a correction may rely on: for or against the claim, never neutral, best match first. */
const usable = (e: ClaimEvidence) => e.stance !== 'neutral' && e.quote.trim().length > 0;

export async function correctClaim(
  deps: CorrectDeps,
  input: { messageId: string; claimId: string; workspaceId: string },
  signal: AbortSignal,
): Promise<CorrectResult> {
  const message = (await deps.repo.getMessage(input.messageId)) as MessageRecord | null;
  if (!message || message.deleted_at || message.role !== 'assistant')
    throw refuse(
      'factcheck.correct_none',
      'That answer was not found',
      'Reload the thread and try again.',
      404,
    );
  const thread = await deps.repo.getThread(message.thread_id);
  if (!thread || thread.workspace_id !== input.workspaceId)
    throw refuse(
      'factcheck.correct_none',
      'That answer was not found',
      'Reload the thread and try again.',
      404,
    );
  const check = await deps.latest(message.id);
  const claim = check?.claims.find((c) => c.id === input.claimId);
  if (!check || !claim)
    throw refuse(
      'factcheck.correct_none',
      'That claim is not in the latest check',
      'Check the answer again, then correct the claim.',
      404,
    );
  if (claim.verdict !== 'contradicted' && claim.verdict !== 'partly')
    throw refuse(
      'factcheck.correct_nothing',
      'Nothing to correct here',
      'Only a claim the evidence contradicts, or supports in part, can be corrected.',
      409,
    );

  const answer = textOf(message.parts);
  const plan = planCorrection(answer, claim);
  // Evidence since removed cannot be the reason for a rewrite: leave it out, and stop when none is left.
  const candidates = claim.evidence.filter(usable);
  const refs = candidates.flatMap((e) =>
    e.kind === 'url' || !e.source_id ? [] : [{ ref: e.ref, source_id: e.source_id, text_sha256: null }],
  );
  const states = deps.integrity && refs.length ? await deps.integrity.check(refs) : [];
  const gone = new Set(states.filter((s) => s.state === 'removed').map((s) => s.source_id));
  const changed = new Set(states.filter((s) => s.state === 'changed').map((s) => s.source_id));
  const kept = candidates.filter((e) => !e.source_id || !gone.has(e.source_id));
  const removed = candidates.length - kept.length;
  if (!kept.length)
    throw refuse(
      'factcheck.correct_no_evidence',
      removed ? 'The evidence for this claim has been removed' : 'There is no evidence to correct this from',
      removed
        ? 'Its sources were removed since the check. Add them back or check the answer again.'
        : 'Check the answer again with the web allowed, or edit the sentence yourself.',
      409,
    );
  const best = kept.sort((x, y) => y.score - x.score).slice(0, 4);

  const scope = (await deps.scopeOf?.({ threadId: thread.id }).catch(() => null)) ?? null;
  const writer = deps.familyOf(message.model_id);
  const chain: ModelConfig[] = judgeChain(deps.registry, 'factcheck.verify', {
    ...(writer && { generatorFamily: writer }),
    allow: scopeAllow(scope),
  });
  const wrapper = WRAPPER_FALLBACK;
  const wrap = (kind: string, origin: string, content: string) =>
    asUntrusted(kind, origin, content, { longRule: ruleOfTemplate(wrapper) ?? '' });
  const prompt = [
    'Rewrite ONLY the sentence below so it agrees with the evidence. Keep its voice, length, tense and any markdown. Change only what the evidence contradicts. Use nothing that is not in the evidence. If the evidence does not let you correct it, reply { "sentence": null, "reason": "..." }.',
    wrap('sentence', 'the sentence to correct', plan.original),
    wrap(
      'context',
      'the answer around it (do not rewrite this)',
      answer.slice(Math.max(0, plan.start - 300), plan.end + 300),
    ),
    evidenceBlock(
      best.map((e) => ({
        text: e.quote,
        source_title: e.source_title,
        page: e.page,
        origin: e.origin === 'web' ? ('web' as const) : ('source' as const),
      })),
      wrapper,
    ),
    'Reply with { "sentence": string | null, "reason": string }.',
  ].join('\n\n');

  let next = '';
  const res = await structured(deps, chain, prompt, RawSentence, signal, {
    system: SYSTEM,
    maxOutputTokens: 400,
    budget: new CheckBudget(DEFAULT_LIMITS).forClaim(0),
    accept: (v) => {
      if (v.sentence === null) return null;
      const s = v.sentence.trim();
      if (!s) return 'The sentence was empty.';
      if (s.length > plan.original.length * 3 + 200) return 'The sentence is much longer than the original.';
      if (!/\n/.test(plan.original) && /\n/.test(s)) return 'The sentence must stay on one line.';
      next = s;
      return null;
    },
  });
  if (res.value.sentence === null || !next || next === plan.original.trim())
    throw refuse(
      'factcheck.correct_unsure',
      'The evidence does not settle a correction',
      `${res.value.reason ? `${res.value.reason.slice(0, 200)} ` : ''}Edit the sentence yourself, or add a source that covers it.`,
      422,
    );

  // Keep the original's surrounding space and end punctuation habits: only the words change.
  const parts = replaceInParts(message.parts, plan.start, plan.end, next);
  const branch = await deps.repo.insertMessage({
    id: ulid(),
    thread_id: message.thread_id,
    parent_id: message.parent_id,
    role: 'assistant',
    parts,
    model_id: message.model_id ?? null,
    requested_model_id: message.requested_model_id ?? null,
    status: 'complete',
    edit_of_id: message.id,
    run_id: null,
    trace_id: message.trace_id,
  });
  return {
    message_id: branch.id,
    thread_id: branch.thread_id,
    claim_id: claim.id,
    original: plan.original,
    corrected: next,
    diff: wordDiff(plan.original, next),
    model_id: res.modelId,
    evidence_used: best.length,
    evidence_removed: removed,
    evidence_changed: best.filter((e) => e.source_id && changed.has(e.source_id)).length,
    may_affect: mayAffect(claim, check.claims),
  };
}
