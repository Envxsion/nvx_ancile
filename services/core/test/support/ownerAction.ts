/**
 * ------------------------------------------------------------------
 *  Title    |  A test's own OwnerAction
 *  Ref      |  SC3a-owner · docs/permissions.md (Owner actions)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A service method that changes a grant, a licence, a
 *           |  privacy rule, Auto mode, a credential or an automation
 *           |  needs the capability the request guard makes for the
 *           |  person's own browser. Tests that are not about that
 *           |  capability take one from here so they stay short.
 *  How      |  This file is for tests only. Nothing under src/ imports
 *           |  it, and the owner-action test fails if anything under
 *           |  src/ makes a capability other than the request guard.
 *           |  A test that is about the refusal passes none (or a
 *           |  copy) and expects `auth.owner_action_required`.
 * ------------------------------------------------------------------
 */

import type { MiddlewareHandler } from 'hono';
import { mintOwnerAction, type OwnerAction } from '../../src/http/owner';

export function testOwnerAction(): OwnerAction {
  return mintOwnerAction();
}

/**
 * For a test app built without the request guard: every request in it is the person's own, as if it had
 * come from the paired browser. A test about the guard builds the real app instead (support/harness.ts).
 */
export const ownerMiddleware: MiddlewareHandler = async (c, next) => {
  c.set('owner' as never, testOwnerAction() as never);
  await next();
};
