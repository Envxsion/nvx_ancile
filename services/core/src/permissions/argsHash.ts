/**
 * ------------------------------------------------------------------
 *  Title    |  The hash an approval is bound to
 *  Ref      |  docs/permissions.md (An approval belongs to the call you
 *           |  saw) · 0.2.0 row AV1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An approval says yes to one call with one set of
 *           |  arguments. The hash is how a run that resumes tells that
 *           |  the call it is about to run is that call.
 *  How      |  SHA-256 over the canonical JSON of the arguments (object
 *           |  keys sorted at every depth, the same function the MCP
 *           |  fingerprints use), after the same clean-up the database
 *           |  gives them, so what was stored and what is read back
 *           |  hash alike. Key order and the spacing between JSON
 *           |  tokens never change it; any change to a value does,
 *           |  including the spaces and line endings inside a string
 *           |  (a draft's text is its content). A tool may name volatile
 *           |  fields (a timestamp, a request id that is new on every
 *           |  try): their dotted paths are left out first, in every
 *           |  element of an array on the way. Nothing is left out by
 *           |  default, because a field that looks like noise in one
 *           |  tool (a date) is the content in another.
 *  Note     |  The tool, action and resource are compared as they are
 *           |  stored on the approval (approvedFor), not folded into
 *           |  the hash, so the hash of a no-argument call is the same
 *           |  for every tool and only means something beside them.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { pgSafe } from '../db/json';
import { canonicalJson } from '../mcp/fingerprint';

/** Dotted paths of fields a tool declares volatile: new on every try, so not part of what was approved. */
export type VolatilePaths = readonly string[];

function strip(value: unknown, path: readonly string[]): unknown {
  if (path.length === 0 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => strip(v, path));
  const [head, ...rest] = path as [string, ...string[]];
  const obj = value as Record<string, unknown>;
  if (!Object.hasOwn(obj, head)) return value;
  const entries = Object.entries(obj);
  return Object.fromEntries(
    rest.length === 0
      ? entries.filter(([k]) => k !== head)
      : entries.map(([k, v]) => [k, k === head ? strip(v, rest) : v]),
  );
}

/** The arguments as they are hashed: without the fields the tool says are volatile. */
export function bindingArgs(args: unknown, volatile?: VolatilePaths): unknown {
  let out = args;
  for (const p of volatile ?? []) {
    const path = p.split('.').filter(Boolean);
    if (path.length) out = strip(out, path);
  }
  return out;
}

export function hashArgs(args: unknown, volatile?: VolatilePaths): string {
  return createHash('sha256')
    .update(canonicalJson(pgSafe(bindingArgs(args, volatile) ?? null)))
    .digest('hex');
}

/**
 * Is this the call a person approved? An approval with no hash (made before hashes) vouches for nothing.
 * When the call names its tool and action, they must be the approval's own: a reused call id, or a call
 * with no arguments, cannot ride another tool's yes.
 */
export function approvedFor(
  approval: { approved_args_hash: string | null; tool?: string; action?: string },
  args: unknown,
  call: { volatile?: VolatilePaths; tool?: string; action?: string } = {},
): boolean {
  if (call.tool !== undefined && approval.tool !== undefined && approval.tool !== call.tool) return false;
  if (call.action !== undefined && approval.action !== undefined && approval.action !== call.action)
    return false;
  return (
    approval.approved_args_hash !== null && approval.approved_args_hash === hashArgs(args, call.volatile)
  );
}
