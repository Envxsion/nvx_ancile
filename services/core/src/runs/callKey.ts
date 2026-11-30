/**
 * ------------------------------------------------------------------
 *  Title    |  A step's call key
 *  Ref      |  spec R1 · DESIGN.md §5.5 · AV1, HD1,
 *           |  LA2 · idea from rakazo and OpenDots
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Give every effect a run causes a key made of the run,
 *           |  the tool, its canonical arguments and how many times the
 *           |  same call came before it in this attempt, so a retried
 *           |  run that makes the same call again finds the first one
 *           |  and never does it twice, even when the steps are
 *           |  numbered differently the second time.
 *  How      |  callKey() hashes the parts (SHA-256 of canonical JSON,
 *           |  never the arguments themselves in the key). Occurrences
 *           |  counts identical calls within one attempt: the first is
 *           |  0, the next 1. The worker's once() looks the key up
 *           |  before it runs anything (runs/worker.ts).
 *  Note     |  The model's own call id is left out on purpose: it
 *           |  changes when a turn is replayed.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { canonicalJson } from '../mcp/fingerprint';

/** The key of one effect: run, tool, canonical arguments and occurrence. */
export function callKey(p: { runId: string; tool: string; args: unknown; occurrence: number }): string {
  const args = createHash('sha256')
    .update(canonicalJson(p.args ?? null))
    .digest('hex');
  return `ck:${p.runId}:${p.tool}:${args.slice(0, 32)}:${p.occurrence}`;
}

/** Counts identical calls within one attempt of a run, so each gets its occurrence. */
export class Occurrences {
  private readonly seen = new Map<string, number>();

  /** The next occurrence of this call (0 for the first). */
  next(tool: string, args: unknown): number {
    const base = `${tool}\u0000${canonicalJson(args ?? null)}`;
    const n = this.seen.get(base) ?? 0;
    this.seen.set(base, n + 1);
    return n;
  }
}
