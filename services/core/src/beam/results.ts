/**
 * ------------------------------------------------------------------
 *  Title    |  Beam results in the thread
 *  Ref      |  DESIGN.md §9 (Beam, B2) · contracts proai.ts BeamResultMember
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Write, on a fused answer, a record of the answers it was
 *           |  made from (model, time, cost, outcome, why one failed,
 *           |  tool calls), so the thread can fold them under the merged
 *           |  answer and branch from any of them.
 *  How      |  When a turn starts with provenance.beam.role "fused" (the
 *           |  seam Pro's Beam starts its turns by, pro/answers.ts), the
 *           |  candidates are already finished siblings of the question:
 *           |  read them from the thread, in the order they were asked,
 *           |  and add `members` to the same provenance record. The
 *           |  words stay in each member's own message.
 *  Note     |  Only what the thread itself holds is read: no Pro store,
 *           |  no network. A member's reason is the answer's own error
 *           |  (title, hint, code), never a provider's raw text. A member
 *           |  still being written, or deleted, is left out. An older
 *           |  beam has no `members`: its results stay in the dialog.
 * ------------------------------------------------------------------
 */

import type { proai } from '@nvx/contracts';
import type { MessageRecord, ThreadRepo } from '../threads/repo';

type Member = proai.BeamResultMember;

/**
 * A cap you set that stopped a call (BG1): the model's spend cap, set to ask or to stop.
 * TODO(phase-6): Pro seam.
 */
const CAP_CODE = /^budget\.cap_/;

/** How a member's answer ended; null while it is still being written (it is not a result yet). */
export function memberOutcome(m: Pick<MessageRecord, 'status'>): Member['outcome'] | null {
  switch (m.status) {
    case 'complete':
      return 'done';
    case 'stopped':
      return 'stopped';
    case 'error':
      return 'failed';
    default:
      return null;
  }
}

const num = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) ? n : null);

/** One finished candidate as the record keeps it. */
export function memberOf(m: MessageRecord, index: number): Member | null {
  const outcome = memberOutcome(m);
  if (!outcome) return null;
  const prov = m.provenance as {
    beam?: { label?: unknown };
    error?: { code?: unknown; title?: unknown; hint?: unknown };
    attempts?: { model?: unknown }[];
    flow?: unknown;
  };
  const label =
    typeof prov.beam?.label === 'string' && prov.beam.label
      ? prov.beam.label
      : String.fromCharCode(65 + index);
  const err = prov.error;
  const why =
    outcome === 'failed' && typeof err?.code === 'string'
      ? {
          code: err.code,
          title: typeof err.title === 'string' ? err.title : 'It could not answer',
          hint: typeof err.hint === 'string' ? err.hint : '',
        }
      : undefined;
  const modelId = m.model_id ?? m.requested_model_id;
  const first = prov.attempts?.[0]?.model;
  const cost = m.usage ? (num(m.usage.billed_usd) ?? num(m.usage.cost_usd)) : null;
  return {
    message_id: m.id,
    label,
    kind: prov.flow ? 'flow' : 'model',
    model_id: modelId,
    ...(typeof first === 'string' && modelId && first !== modelId && { fell_back_from: first }),
    outcome,
    ms: m.usage ? num(m.usage.ms) : null,
    cost_usd: cost,
    tool_calls: m.parts.filter((p) => p.type === 'tool_call').length,
    ...(why && { why }),
    ...(why && CAP_CODE.test(why.code) && { capped: true }),
  };
}

/** The finished candidates of one beam on one question, in the order they were asked. */
export async function beamMembers(
  repo: Pick<ThreadRepo, 'skeleton' | 'messagesByIds'>,
  at: { threadId: string; questionId: string; beamId: string },
): Promise<Member[]> {
  const kids = (await repo.skeleton(at.threadId)).filter((n) => n.parent_id === at.questionId);
  if (!kids.length) return [];
  const rows = await repo.messagesByIds(
    at.threadId,
    kids.map((k) => k.id),
  );
  const mine = rows
    .filter((m) => {
      const b = (m.provenance as { beam?: { beam_id?: unknown; role?: unknown } }).beam;
      return !m.deleted_at && b?.beam_id === at.beamId && b.role === 'candidate';
    })
    // The order they were asked in: the skeleton is in creation order, and `rows` follows it.
    .sort((a, b) => kids.findIndex((k) => k.id === a.id) - kids.findIndex((k) => k.id === b.id));
  return mine.flatMap((m, i) => {
    const one = memberOf(m, i);
    return one ? [one] : [];
  });
}

/**
 * The provenance a turn is about to be started with: for the fused answer of a beam, the same record plus
 * its members; anything else (a candidate, no beam, a beam with nothing recorded before it) unchanged.
 */
export async function withBeamResults(
  repo: Pick<ThreadRepo, 'skeleton' | 'messagesByIds'>,
  at: { threadId: string; questionId: string | null },
  extra: Record<string, unknown> | undefined,
): Promise<Record<string, unknown> | undefined> {
  const beam = extra?.beam as { beam_id?: unknown; role?: unknown; members?: unknown } | undefined;
  if (!extra || !beam || beam.role !== 'fused' || typeof beam.beam_id !== 'string' || !at.questionId)
    return extra;
  if (beam.members !== undefined) return extra;
  const members = await beamMembers(repo, {
    threadId: at.threadId,
    questionId: at.questionId,
    beamId: beam.beam_id,
  });
  return members.length ? { ...extra, beam: { ...beam, members } } : extra;
}
