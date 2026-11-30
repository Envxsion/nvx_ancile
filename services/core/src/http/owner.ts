/**
 * ------------------------------------------------------------------
 *  Title    |  Owner actions: a capability, not a route list
 *  Ref      |  docs/permissions.md (Owner actions) · docs/redteam.md
 *           |  (RT-06, RT-07) · SC3 item 1 · GR9
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A change to the licence, to permissions, to privacy, to a
 *           |  safety cap, to Auto mode or to what runs unattended is the
 *           |  person's, from their paired browser. HTTP already refuses
 *           |  a script for these (guard.ts); this closes the other door:
 *           |  code running inside Core (a job, an automation, one day a
 *           |  Keystone tool) calls the same services without HTTP.
 *  How      |  An `OwnerAction` is minted by exactly one function, which
 *           |  only the request guard calls, for a request that proved
 *           |  the browser session (the cookie, and an Origin on a
 *           |  change). A service method that changes one of the things
 *           |  above takes an `OwnerAction` as an argument and calls
 *           |  requireOwnerAction() first. The type has a private brand,
 *           |  so code cannot write one by hand; and a value that is not
 *           |  one the guard minted (a cast, a copy, a JSON round trip)
 *           |  is refused at run time too. test/redteam/owner-action.test.ts
 *           |  proves both, and that nothing else imports the minter.
 *  Note     |  The route inventory (test/redteam/route-inventory.test.ts)
 *           |  lists every route that changes something and fails until
 *           |  each is classified `session` or `any`.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';
import type { Context } from 'hono';
import type { AppEnv } from '../app';

declare const ownerBrand: unique symbol;

/** Proof that this change was asked for by the person, in their paired browser. Only the request guard can make one. */
export interface OwnerAction {
  readonly [ownerBrand]: true;
  readonly at: number;
}

/** The ones the guard made. A copy, a cast or a parsed JSON of one is not in here. */
const minted = new WeakSet<object>();

/**
 * Make an OwnerAction. Called only by http/guard.ts, for a request that proved the browser session.
 * (A test lists every importer of this name and fails on any other.)
 */
export function mintOwnerAction(now: () => number = Date.now): OwnerAction {
  const o = Object.freeze({ at: now() }) as unknown as OwnerAction;
  minted.add(o);
  return o;
}

export const ownerActionRequired = (what?: string) =>
  new AncileError({
    code: 'auth.owner_action_required',
    title: 'Only you can do that, in the NVX Ancile app',
    ...(what && { detail: what }),
    hint: 'Change it in Settings, in the paired browser or the desktop app. An agent, an automation, an extension or a script cannot change permissions, privacy, safety limits or your licence.',
    status: 403,
    errorClass: 'permanent',
  });

/** Throws unless `o` is an OwnerAction the request guard minted. */
export function requireOwnerAction(o: unknown, what?: string): asserts o is OwnerAction {
  if (typeof o !== 'object' || o === null || !minted.has(o)) throw ownerActionRequired(what);
}

/** The capability the guard attached to this request, or the refusal. */
export function ownerOf(c: Context<AppEnv>, what?: string): OwnerAction {
  const o = c.get('owner');
  requireOwnerAction(o, what);
  return o;
}
