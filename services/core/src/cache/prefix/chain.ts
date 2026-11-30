/**
 * ------------------------------------------------------------------
 *  Title    |  The chain of chunk hashes behind a request's start
 *  Ref      |  ROADMAP.md CA6 (CA6a) · docs/prompt-caching.md (The prefix guard)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say, from the bytes alone, whether the start of one
 *           |  request is the start the last one sent, and where it
 *           |  first stopped being.
 *  How      |  A request's stable layers are chunks in the order a
 *           |  provider reads them: the tools, the rules, the frozen
 *           |  snapshot, then each message as converted for the model.
 *           |  Each chunk is already hashed by the cache ledger's
 *           |  `fingerprintOf`; the chain folds each hash into its
 *           |  parent's, so link n names everything above it. The
 *           |  first link that differs names the layer. Pure functions:
 *           |  no I/O, no clock.
 *  Note     |  Only the hashes are kept, never a word of the text. A
 *           |  request that is a shorter start of the last one is not
 *           |  a break: what is shared is still a prefix.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import type { CacheMissReason, PrefixLayer } from '@nvx/contracts';
import { type Fingerprint, layerChanged } from '../../usage/cache-ledger';

/** Chunks before the history: the tools, the rules and the snapshot. */
export const HEAD_CHUNKS = 3;

const fold = (parent: string, chunk: string) =>
  createHash('sha256').update(`${parent}\n${chunk}`).digest('hex').slice(0, 16);

/**
 * The chain of a fingerprint: link i covers chunk i and every link above it. A request with no
 * snapshot block (the system prompt went whole) has an empty third chunk, so every request has
 * the same head and the history starts at the same link.
 */
export function chainOf(fp: Fingerprint): string[] {
  const chunks = [fp.tools, fp.rules, fp.snapshot ?? '', ...fp.msgs];
  const out: string[] = [];
  let parent = '';
  for (const c of chunks) {
    parent = fold(parent, c);
    out.push(parent);
  }
  return out;
}

/** The first link, from the top, where `now` is not the start `stored` sent; null when it is (or only shorter). */
export function firstBreak(stored: readonly string[], now: readonly string[]): number | null {
  const n = Math.min(stored.length, now.length);
  for (let i = 0; i < n; i++) if (stored[i] !== now[i]) return i;
  return null;
}

export interface BrokenAt {
  layer: PrefixLayer;
  reason: CacheMissReason;
  /** 0 for the head; the message's place in the history otherwise. */
  index: number;
}

const LAYERS: readonly [PrefixLayer, CacheMissReason][] = [
  ['tools', 'tools_changed'],
  ['system', 'system_changed'],
  ['memory', 'snapshot_changed'],
];

/**
 * Name a break at chain link `at`. The reason is the ledger's own (`layerChanged`, so a moved window
 * is told from a rewritten message the same way in both places); when the two disagree on a
 * borderline case the layer's usual reason stands.
 */
export function describeBreak(at: number, prev: Fingerprint, now: Fingerprint): BrokenAt {
  const head = LAYERS[at];
  if (head) return { layer: head[0], reason: head[1], index: 0 };
  const reason = layerChanged(prev, now);
  return {
    layer: 'history',
    reason: reason === 'window_moved' ? 'window_moved' : 'history_rewritten',
    index: at - HEAD_CHUNKS,
  };
}
