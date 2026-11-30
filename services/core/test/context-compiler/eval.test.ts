/**
 * ------------------------------------------------------------------
 *  Title    |  The context compiler's fixture eval (M11)
 *  Ref      |  spec M11 · eval/cases.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Twenty-eight cases, one table of weights. For each: the
 *           |  compiler picks the mode the turn should have; every
 *           |  must-have note and passage is kept; nothing is kept
 *           |  past its section's room (but the best passage); every
 *           |  line in the receipt is true of what the packers took;
 *           |  and the case's own promise holds.
 *  How      |  eval/run.ts sends each case through the same hooks the
 *           |  memory service and the conductor call. The weights are
 *           |  in src/context-compiler/table.ts and nowhere else;
 *           |  change one and the cases it breaks are named.
 * ------------------------------------------------------------------
 */

import { afterAll, describe, expect, it } from 'vitest';
import { assembleReceipt } from '../../src/context-compiler/store';
import { chooseMode, MODES, roomOf, sectionBudgets } from '../../src/context-compiler/table';
import { CASES } from './eval/cases';
import { runCase } from './eval/run';

const tally = new Map<string, { cases: number; passed: number }>();

describe('the compiler on twenty-eight fixtures', () => {
  it('has between twenty and thirty cases, each with its own id', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(20);
    expect(CASES.length).toBeLessThanOrEqual(30);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
  });

  it('covers every mode, so each is held to its own budget', () => {
    for (const mode of Object.keys(MODES))
      expect(
        CASES.some((c) => c.mode === mode),
        mode,
      ).toBe(true);
  });

  for (const c of CASES) {
    it(`${c.id}: ${c.proves}`, async () => {
      const t = tally.get(c.mode) ?? { cases: 0, passed: 0 };
      t.cases += 1;
      tally.set(c.mode, t);

      // The mode the turn should have.
      const asked = chooseMode({
        taskClass: c.taskClass ?? 'chat.default',
        handoff: c.handoff === true,
        window: c.window,
      });
      expect(asked.mode, 'the mode').toBe(c.mode);

      const o = await runCase(c);

      // What must be in is in, and what must be out says why.
      for (const id of c.must) expect(o.items.get(id)?.included, `${id} must be kept`).toBe(true);
      for (const [id, reason] of Object.entries(c.out ?? {}))
        expect(o.items.get(id), `${id} must be left out`).toMatchObject({ included: false, reason });

      // Every line is whole: kept ones have no reason, left-out ones have one.
      for (const i of o.items.values())
        expect(i.included ? i.reason : i.reason !== null, i.id).toBe(i.included ? null : true);

      // The receipt is true of what the packers took.
      const memory = [...o.items.values()].filter((i) => i.part !== 'evidence' && i.part !== 'task');
      expect(new Set(o.packed), 'the notes the packer took').toEqual(
        new Set(memory.filter((i) => i.included).map((i) => i.id)),
      );
      const evidence = [...o.items.values()].filter((i) => i.part === 'evidence');
      expect(new Set(o.grounded), 'the passages the model was given').toEqual(
        new Set(evidence.filter((i) => i.included).map((i) => i.id)),
      );
      expect(
        evidence
          .filter((i) => i.included)
          .sort((a, b) => (a.marker ?? 0) - (b.marker ?? 0))
          .map((i) => i.id),
        'in the order the model reads them',
      ).toEqual(o.grounded);

      // Nothing is kept past its room. The notes together stay inside the three sections' rooms they were
      // given, the passages inside the evidence room, except the best passage, which always goes in.
      for (const p of ['memory', 'ranked'] as const) {
        const part = o.parts[p];
        if (!part) continue;
        const kept = part.items.filter((i) => i.included).reduce((n, i) => n + i.tokens, 0);
        const room = Object.values(part.budgets).reduce((n, b) => n + b, 0);
        expect(kept, `${p} notes kept (tokens) against their room`).toBeLessThanOrEqual(room);
      }
      const ev = o.parts.evidence;
      if (ev) {
        const kept = ev.items.filter((i) => i.included).sort((a, b) => b.tokens - a.tokens);
        const spent = kept.reduce((n, i) => n + i.tokens, 0);
        const first = ev.items.find((i) => i.marker === 1 || i.id === 'chk_1');
        const rest = spent - (first?.included ? first.tokens : 0);
        expect(rest, 'passages kept (tokens) against the evidence room').toBeLessThanOrEqual(
          ev.budgets.evidence ?? 0,
        );
        expect(ev.budgets.evidence).toBe(sectionBudgets(ev.mode, roomOf(ev.mode, ev.window)).evidence);
      }

      // The assembled receipt counts what the parts hold.
      const r = assembleReceipt(o.row);
      const all = Object.values(o.parts).flatMap((p) => p?.items ?? []);
      expect(r.counts.included).toBe(all.filter((i) => i.included).length);
      expect(r.counts.left_out).toBe(all.filter((i) => !i.included).length);

      c.check?.(o);
      t.passed += 1;
    });
  }

  afterAll(() => {
    // One line per mode, so a tuning change can be read at a glance in the run's output.
    const lines = Object.keys(MODES).map((m) => {
      const t = tally.get(m) ?? { cases: 0, passed: 0 };
      return `${m.padEnd(9)} ${t.passed}/${t.cases} cases kept their must-haves within budget`;
    });
    console.log(`context compiler eval\n  ${lines.join('\n  ')}`);
  });
});
