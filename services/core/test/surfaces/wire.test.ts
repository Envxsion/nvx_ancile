/**
 * ------------------------------------------------------------------
 *  Title    |  DI3a: the wiring gives the surfaces service the real gate
 *  Ref      |  roadmap DI1, GU1 · services/core/src/wiring/di3.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Without a gate the service refuses every press
 *           |  (surface.bad_press). main.ts hands the gate in through
 *           |  newHeldRuns(), and wireDi3() must bind it.
 *  How      |  Runs wireDi3() over stand-ins and reads the service it
 *           |  gives to the held-runs object.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import type { SurfaceService } from '../../src/surfaces/ask';
import { newHeldRuns, wireDi3 } from '../../src/wiring/di3';

const wire = (gate?: { check: () => Promise<never> }) => {
  const held = newHeldRuns(60_000, gate);
  let service: SurfaceService | undefined;
  const bind = held.bind.bind(held);
  held.bind = (s) => {
    service = s as SurfaceService;
    bind(s);
  };
  // The database is a stand-in that throws on use: start() swallows that, and nothing here reads a row.
  const sql = (() => {
    throw new Error('no database in this test');
  }) as never;
  wireDi3(
    sql,
    { register: () => undefined, addAfter: () => undefined } as never,
    { effective: async () => ({}) } as never,
    { workspaceId: 'ws' },
    { for: () => ({ tier: 'balanced' as const }) },
    { pendingApprovals: async () => [] },
    { resume: async () => true },
    { state: async () => null },
    held,
    null,
  );
  return service;
};

describe('wireDi3 and the gate', () => {
  it('binds the gate it was given, so a press is decided there', () => {
    const gate = { check: async () => ({}) as never };
    expect(wire(gate)?.deps.gate).toBe(gate);
  });

  it('leaves the service without a gate when none was given (a press is then refused)', () => {
    expect(wire()?.deps.gate).toBeUndefined();
  });
});
