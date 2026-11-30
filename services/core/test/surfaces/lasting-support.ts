/**
 * ------------------------------------------------------------------
 *  Title    |  Test support: the tool as it reads a model's own names
 *  Ref      |  roadmap DI1, GU1 · packages/contracts/src/surface-kinds
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  surface_emit reads the names models already use
 *           |  (surface-normalise.ts) before it checks a call. The two
 *           |  kinds of DI3f bring their own readers; until they are
 *           |  registered beside the others, a test that wants a model's
 *           |  first try wraps the real tool with them. Idempotent: a
 *           |  tool that already does this changes nothing.
 * ------------------------------------------------------------------
 */

import { normaliseMemory, normaliseSchedule } from '@nvx/contracts';
import type { ToolSpec } from '../../src/tools/registry';

type Call = { kind?: unknown; spec?: unknown };

const norm = (raw: unknown): unknown => {
  const c = raw as Call;
  if (!c || typeof c !== 'object' || !c.spec || typeof c.spec !== 'object') return raw;
  if (c.kind === 'schedule') return { ...c, spec: normaliseSchedule(structuredClone(c.spec) as never, []) };
  if (c.kind === 'memory') return { ...c, spec: normaliseMemory(structuredClone(c.spec) as never, []) };
  return raw;
};

export const normalising = (t: ToolSpec): ToolSpec => ({
  ...t,
  ...(t.hold && { hold: (a, c) => (t.hold as NonNullable<ToolSpec['hold']>)(norm(a), c) }),
  execute: (a, c) => t.execute(norm(a), c),
});
