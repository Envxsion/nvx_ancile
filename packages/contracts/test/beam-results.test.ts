/**
 * B2: what a fused answer's provenance may carry about its members. An older beam, with none, still reads;
 * a member says how it ended and, when it failed, why in Core's words.
 */
import { describe, expect, it } from 'vitest';
import { BeamProvenance, BeamResultMember } from '../src/proai';

const member = {
  message_id: 'msg_1',
  label: 'A: Claude Sonnet',
  kind: 'model',
  model_id: 'claude/sonnet',
  outcome: 'done',
  ms: 4200,
  cost_usd: 0.004,
  tool_calls: 0,
} as const;

describe('provenance.beam (B2)', () => {
  it('reads a beam written before members were kept', () => {
    expect(BeamProvenance.safeParse({ beam_id: 'bm_1', role: 'fused', label: 'Fused' }).success).toBe(true);
    expect(BeamProvenance.safeParse({ beam_id: 'bm_1', role: 'candidate' }).success).toBe(true);
  });

  it('keeps the members of a fused answer, a failure with its reason and a capped one flagged', () => {
    const failed = {
      ...member,
      message_id: 'msg_2',
      outcome: 'failed',
      ms: null,
      cost_usd: null,
      why: { code: 'budget.cap_stop', title: 'Claude reached the spend cap you set', hint: 'Raise the cap.' },
      capped: true,
    };
    const parsed = BeamProvenance.parse({ beam_id: 'bm_1', role: 'fused', members: [member, failed] });
    expect(parsed.members?.[1]).toMatchObject({ outcome: 'failed', capped: true });
    expect(parsed.members?.[1]?.why?.code).toBe('budget.cap_stop');
  });

  it('refuses an outcome it does not know and more than six members', () => {
    expect(BeamResultMember.safeParse({ ...member, outcome: 'running' }).success).toBe(false);
    const seven = Array.from({ length: 7 }, (_, i) => ({ ...member, message_id: `msg_${i}` }));
    expect(BeamProvenance.safeParse({ beam_id: 'bm_1', role: 'fused', members: seven }).success).toBe(false);
  });
});
