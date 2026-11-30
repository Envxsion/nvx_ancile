/**
 * Correct this (roadmap FC5): the sentence is found and rewritten inside one text part only, code and table
 * cells and spans across parts are refused, evidence since removed is left out (and with none left nothing is
 * written), the new version is a sibling branch of the answer, the diff names the words that changed, and the
 * model is a fake: no paid call is made.
 */
import type { FactcheckClaim, ModelConfig } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import {
  correctClaim,
  mayAffect,
  planCorrection,
  replaceInParts,
  wordDiff,
} from '../../src/factcheck/correct';
import { MemoryThreadRepo } from '../../src/threads/repo';

const ANSWER = 'The pump is primed once. It runs at 40 bar. Servicing is yearly.';
const BAD = 'It runs at 40 bar.';
const start = ANSWER.indexOf(BAD);

const claim = (over: Partial<FactcheckClaim> = {}): FactcheckClaim =>
  ({
    id: 'c1',
    text: BAD,
    char_start: start,
    char_end: start + BAD.length,
    importance: 1,
    verdict: 'contradicted',
    confidence: 0.1,
    support: 0,
    agreement: 1,
    retrieval: 1,
    rationale: '',
    explanation: '',
    evidence: [
      {
        kind: 'chunk',
        ref: 'src_a:1:3',
        source_id: 'src_a',
        source_title: 'Pump manual',
        page: 2,
        char_start: 0,
        char_end: 10,
        quote: 'The pump runs at 25 bar.',
        stance: 'contradicts',
        score: 0.9,
        origin: 'source',
      },
    ],
    ...over,
  }) as FactcheckClaim;

describe('pure parts', () => {
  it('finds the sentence, and finds it again when offsets have drifted', () => {
    expect(planCorrection(ANSWER, claim()).original).toBe(BAD);
    const drifted = claim({ char_start: 0, char_end: 5 });
    expect(planCorrection(ANSWER, drifted).start).toBe(start);
    expect(() => planCorrection('Nothing here.', drifted)).toThrow(/no longer in the answer/);
  });

  it('refuses code, fenced code and table cells', () => {
    const fenced = `Intro.\n\`\`\`\n${BAD}\n\`\`\`\n`;
    const at = fenced.indexOf(BAD);
    expect(() => planCorrection(fenced, { text: BAD, char_start: at, char_end: at + BAD.length })).toThrow(
      /in code/,
    );
    const table = `| a | b |\n| ${BAD} | 2 |\n`;
    const t = table.indexOf(BAD);
    expect(() => planCorrection(table, { text: BAD, char_start: t, char_end: t + BAD.length })).toThrow(
      /in a table/,
    );
  });

  it('changes only the span, in one text part, and leaves other parts alone', () => {
    const parts = [
      { type: 'text' as const, text: 'The pump is primed once. ' },
      { type: 'text' as const, text: 'It runs at 40 bar. Servicing is yearly.' },
    ];
    const out = replaceInParts(parts as never, 25, 43, 'It runs at 25 bar.');
    expect((out[0] as { text: string }).text).toBe(parts[0]?.text);
    expect((out[1] as { text: string }).text).toBe('It runs at 25 bar. Servicing is yearly.');
    expect(() => replaceInParts(parts as never, 20, 30, 'x')).toThrow(/two parts/);
  });

  it('diffs by word and names other claims that share a number or two longer words', () => {
    const d = wordDiff(BAD, 'It runs at 25 bar.');
    expect(d.filter((p) => p.type === 'del').map((p) => p.text.trim())).toEqual(['40']);
    expect(d.filter((p) => p.type === 'add').map((p) => p.text.trim())).toEqual(['25']);
    const others = mayAffect({ id: 'c1', text: BAD }, [
      { id: 'c1', text: BAD },
      { id: 'c2', text: 'At 40 bar the seals wear faster.' },
      { id: 'c3', text: 'Servicing is yearly.' },
    ]);
    expect(others.map((o) => o.id)).toEqual(['c2']);
  });
});

/** A gateway that answers with one fixed reply, counting calls. */
function fakeGateway(reply: string) {
  const g = {
    calls: 0,
    async *stream(chain: ModelConfig[]) {
      g.calls += 1;
      yield { type: 'model', modelId: chain[0]?.id ?? 'fake' };
      yield { type: 'chunk', chunk: { type: 'text', delta: reply } };
    },
  };
  return g;
}

const MODEL = { id: 'fake/judge', provider: 'fake', family: 'other' } as unknown as ModelConfig;

async function world(opts: { reply: string; claims?: FactcheckClaim[]; removed?: string[] }) {
  const repo = new MemoryThreadRepo();
  await repo.createThread({ id: 't1', workspace_id: 'ws', notebook_id: null, title: 'T' } as never);
  await repo.insertMessage({
    id: 'u1',
    thread_id: 't1',
    parent_id: null,
    role: 'user',
    parts: [{ type: 'text', text: 'How hard does it run?' }],
    status: 'complete',
    trace_id: 'tr',
  });
  await repo.insertMessage({
    id: 'a1',
    thread_id: 't1',
    parent_id: 'u1',
    role: 'assistant',
    parts: [{ type: 'text', text: ANSWER }],
    status: 'complete',
    model_id: 'x/writer',
    trace_id: 'tr',
  });
  const gateway = fakeGateway(opts.reply);
  const claims = opts.claims ?? [claim()];
  const deps = {
    gateway: gateway as never,
    registry: { chain: () => [MODEL], get: () => MODEL } as never,
    repo,
    familyOf: () => 'writer',
    integrity: {
      check: async (refs: { ref: string; source_id: string }[]) =>
        refs.map((r) => ({
          ref: r.ref,
          source_id: r.source_id,
          state: opts.removed?.includes(r.source_id) ? 'removed' : 'unchanged',
        })),
    } as never,
    latest: async () => ({ id: 'f1', claims }),
  };
  return { repo, gateway, deps };
}

const run = (w: Awaited<ReturnType<typeof world>>, claimId = 'c1') =>
  correctClaim(w.deps, { messageId: 'a1', claimId, workspaceId: 'ws' }, new AbortController().signal);

describe('correctClaim', () => {
  it('writes the new version as a sibling branch and leaves the original untouched', async () => {
    const w = await world({ reply: JSON.stringify({ sentence: 'It runs at 25 bar.' }) });
    const out = await run(w);
    expect(out.corrected).toBe('It runs at 25 bar.');
    const branch = await w.repo.getMessage(out.message_id);
    expect(branch?.parent_id).toBe('u1');
    expect(branch?.edit_of_id).toBe('a1');
    expect(JSON.stringify(branch?.parts)).toContain('It runs at 25 bar. Servicing is yearly.');
    expect(JSON.stringify((await w.repo.getMessage('a1'))?.parts)).toContain('40 bar');
    expect(out.diff.some((p) => p.type === 'add')).toBe(true);
  });

  it('refuses when the evidence was removed, and calls no model', async () => {
    const w = await world({ reply: '{}', removed: ['src_a'] });
    await expect(run(w)).rejects.toMatchObject({ code: 'factcheck.correct_no_evidence' });
    expect(w.gateway.calls).toBe(0);
  });

  it('refuses a claim that was not contradicted, and one that is not in the check', async () => {
    const ok = await world({ reply: '{}', claims: [claim({ verdict: 'verified' })] });
    await expect(run(ok)).rejects.toMatchObject({ code: 'factcheck.correct_nothing' });
    await expect(run(ok, 'nope')).rejects.toMatchObject({ code: 'factcheck.correct_none' });
  });

  it('writes nothing when the model says the evidence does not settle it', async () => {
    const w = await world({ reply: JSON.stringify({ sentence: null, reason: 'Two sources disagree.' }) });
    await expect(run(w)).rejects.toMatchObject({ code: 'factcheck.correct_unsure' });
    expect([...w.repo.msgs.keys()].sort()).toEqual(['a1', 'u1']);
  });
});
