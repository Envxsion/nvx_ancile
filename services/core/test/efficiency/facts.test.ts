/**
 * RF1b: project facts as lessons. Three threads, different files for code, one contradiction outweighing five
 * confirmations, a command fact retiring after two in a row, the 40%-of-4 rule for reaching a model, and the
 * tiers (Auto applies with Undo; Balanced and Manual propose; outside facts are proposals in every tier).
 */
import { describe, expect, it } from 'vitest';
import { commandsRun } from '../../src/efficiency/commands';
import { FactLedger, MemoryFactStore } from '../../src/efficiency/fact-ledger';
import {
  applies,
  cited,
  claimKey,
  commandFact,
  differentFiles,
  type FactDoc,
  newFact,
  observe,
  reachesModel,
  ready,
  score,
  usableCommand,
} from '../../src/efficiency/facts';
import { applyPolicy, type CaptureCandidate, type ReconcileDecision } from '../../src/memory/capture';

const held = (d: FactDoc, t: string, files: string[] = []) =>
  observe(d, { thread: t, verdict: 'held', files });
const failed = (d: FactDoc, t: string) => observe(d, { thread: t, verdict: 'contradicted' });

describe('when a fact is ready', () => {
  it('needs three threads where it held', () => {
    let d = commandFact('pnpm test');
    d = held(d, 'a');
    d = held(d, 'b');
    expect(ready(d)).toBe(false);
    d = held(d, 'a');
    expect(ready(d)).toBe(false);
    d = held(d, 'c');
    expect(ready(d)).toBe(true);
    expect(cited(d)).toHaveLength(2);
  });

  it('for code, needs three threads that edited different files', () => {
    let d = newFact({ key: 'code:x', kind: 'code', subject: 'x', claim: 'x', check: { kind: 'none' } });
    d = held(d, 'a', ['src/a.ts']);
    d = held(d, 'b', ['src/a.ts']);
    d = held(d, 'c', ['src/a.ts']);
    expect(ready(d)).toBe(false);
    d = held(d, 'd', ['src/b.ts']);
    expect(differentFiles(Object.values(d.threads), 3)).toBe(false);
    expect(ready(d)).toBe(false);
    d = held(d, 'e', ['src/c.ts']);
    expect(ready(d)).toBe(true);
  });
});

describe('contradictions', () => {
  it('one outweighs five confirmations', () => {
    let d = commandFact('pnpm test');
    for (const t of ['a', 'b', 'c', 'd', 'e']) d = held(d, t);
    expect(score(d)).toBe(5);
    d = failed(d, 'f');
    expect(score(d)).toBe(0);
    expect(ready(d)).toBe(false);
  });

  it('a command fact retires after two in a row; a confirmation in between resets the count', () => {
    let d = commandFact('pnpm test');
    d = failed(d, 'a');
    d = held(d, 'b');
    d = failed(d, 'c');
    expect(d.status).toBe('watching');
    d = failed(d, 'd');
    expect(d.status).toBe('retired');
    expect(observe(d, { thread: 'e', verdict: 'held' }).status).toBe('retired');
  });
});

describe('reaching a model', () => {
  const proposed = (threads: Record<string, 'held' | 'contradicted'>): FactDoc => {
    const d = commandFact('pnpm test');
    d.status = 'proposed';
    d.confirms = Object.values(threads).filter((v) => v === 'held').length + 3;
    for (const [t, v] of Object.entries(threads)) d.threads[t] = { verdict: v, files: [] };
    return d;
  };
  it('needs at least 4 threads that touched the subject', () => {
    expect(reachesModel(proposed({ a: 'held', b: 'held', c: 'held' }))).toBe(false);
    expect(reachesModel(proposed({ a: 'held', b: 'held', c: 'held', d: 'held' }))).toBe(true);
  });
  it('and a held share of at least 40%', () => {
    const d = proposed({ a: 'held', b: 'held', c: 'contradicted', d: 'contradicted', e: 'contradicted' });
    expect(applies(d).share).toBeCloseTo(0.4, 5);
    d.contradictions = 0;
    expect(reachesModel(d)).toBe(true);
    const e = proposed({
      a: 'held',
      b: 'contradicted',
      c: 'contradicted',
      d: 'contradicted',
      e: 'contradicted',
    });
    e.contradictions = 0;
    expect(reachesModel(e)).toBe(false);
  });
});

describe('what may be remembered', () => {
  it('keeps known commands and drops anything that looks like a secret', () => {
    expect(usableCommand('pnpm test')).toBe('pnpm test');
    expect(usableCommand('curl -H "Authorization: Bearer abc" x')).toBeNull();
    expect(usableCommand('pnpm run deploy --token=abc')).toBeNull();
    expect(usableCommand('rm -rf /')).toBeNull();
    expect(usableCommand('pnpm test && pnpm build')).toBeNull();
    expect(usableCommand(`node ${'a'.repeat(40)}`)).toBeNull();
  });
});

describe('the ledger', () => {
  const rig = (enabled = true) => {
    const seen: CaptureCandidate[] = [];
    const ledger = new FactLedger({
      store: new MemoryFactStore(),
      memory: {
        consider: async (c) => {
          seen.push(c);
          return { id: `mpr_${seen.length}` };
        },
      },
      notebook: async (id) => ({ id, slug: 'proj', title: 'Proj' }),
      enabled: async () => enabled,
    });
    return { ledger, seen };
  };
  const run = (l: FactLedger, t: string, ok = true, outside = false) =>
    l.command({ notebookId: 'n', threadId: t, command: 'pnpm test', ok, outside });

  it('hands a lesson to memory once, at the third thread, with a check and two cited threads', async () => {
    const { ledger, seen } = rig();
    expect(await run(ledger, 't1')).toBe(false);
    expect(await run(ledger, 't2')).toBe(false);
    expect(await run(ledger, 't3')).toBe(true);
    expect(await run(ledger, 't4')).toBe(false);
    expect(seen).toHaveLength(1);
    const c = seen[0] as CaptureCandidate;
    expect(c.targetPath).toBe('PROJECTS/proj.md');
    expect(c.evidence).toHaveLength(2);
    expect(c.note).toContain('pnpm test');
    expect(c.provenance).toBe('run_outcome');
  });

  it('counts nothing when switched off, and hides a lesson until it applies often enough', async () => {
    const off = rig(false);
    for (const t of ['a', 'b', 'c']) await run(off.ledger, t);
    expect(off.seen).toHaveLength(0);
    const { ledger } = rig();
    for (const t of ['a', 'b', 'c']) await run(ledger, t);
    expect((await ledger.hidden('n')).has(claimKey('Tests run with `pnpm test`.'))).toBe(true);
    await run(ledger, 'd');
    expect((await ledger.hidden('n')).size).toBe(0);
    await run(ledger, 'e', false);
    await run(ledger, 'f', false);
    // Retired: never reaches a model again.
    expect((await ledger.hidden('n')).size).toBe(1);
  });

  it('follows the tier: Auto applies, Balanced and Manual propose, an outside fact is proposed in every tier', async () => {
    const { ledger, seen } = rig();
    for (const t of ['a', 'b', 'c']) await run(ledger, t);
    const c = seen[0] as CaptureCandidate;
    const d: ReconcileDecision = { op: 'add', text: c.text, rationale: '' };
    expect(applyPolicy(c, d, 0.5, 'auto_confident', 'auto', true)).toBe('auto_apply');
    expect(applyPolicy(c, d, 0.5, 'auto_confident', 'balanced', true)).toBe('propose');
    expect(applyPolicy(c, d, 0.5, 'auto_confident', 'manual', true)).toBe('propose');
    const outside = rig();
    for (const t of ['a', 'b', 'c']) await run(outside.ledger, t, true, true);
    const o = outside.seen[0] as CaptureCandidate;
    expect(o.proposeOnly).toBe(true);
    for (const tier of ['manual', 'balanced', 'auto'] as const)
      expect(applyPolicy(o, d, 0.5, 'auto_confident', tier, true)).toBe('propose');
    expect(applyPolicy(c, d, 0.5, 'off', 'auto', true)).toBe('skip');
  });
});

describe('the commands a turn ran', () => {
  it('pairs calls with results, skips running and declined ones, and notes the files written', () => {
    const parts = [
      { type: 'tool_call', call_id: '1', tool: 'fs_write', args: { path: 'a.ts' } },
      { type: 'tool_result', call_id: '1', ok: true, result: {} },
      { type: 'tool_call', call_id: '2', tool: 'terminal_run', args: { command: 'pnpm test' } },
      { type: 'tool_result', call_id: '2', ok: true, result: { exit_code: 1 } },
      { type: 'tool_call', call_id: '3', tool: 'terminal_run', args: { command: 'pnpm build' } },
      { type: 'tool_result', call_id: '3', ok: true, result: { exit_code: null } },
      { type: 'tool_call', call_id: '4', tool: 'terminal_run', args: { command: 'pnpm lint' } },
      { type: 'tool_result', call_id: '4', ok: false, result: null, declined_reason: 'no' },
    ] as never[];
    expect(commandsRun(parts)).toEqual([{ command: 'pnpm test', ok: false, files: ['a.ts'] }]);
  });
});
