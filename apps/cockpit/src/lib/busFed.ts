/**
 * ------------------------------------------------------------------
 *  Title    |  Queries a bus topic keeps fresh
 *  Ref      |  EF1 §1 (Rest) · IB1 part a · lib/events.ts (the table)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Some screens used to ask Core again on a timer; now a
 *           |  message on the window stream says when what they show
 *           |  changed. Their data is never "getting old": it is right
 *           |  until a message says otherwise, so no clock marks it
 *           |  stale and it is not refetched for its age when the
 *           |  window regains focus or the screen opens again.
 *  How      |  A key is fed when it starts with one of these. The
 *           |  query client (lib/query.ts) gives such a query an
 *           |  infinite staleTime, so no timer runs for it and only an
 *           |  invalidation (a message, or the stream reconnecting)
 *           |  makes it stale. test/queryTimers.test.tsx checks every
 *           |  entry against the topic table in lib/events.ts.
 *  Note     |  Only a query every change of which reaches the window
 *           |  as a message belongs here. The thread and notebook
 *           |  lists do not (another window can rename one without a
 *           |  message), so they keep the age rule. This file imports
 *           |  nothing: the query client reads it.
 * ------------------------------------------------------------------
 */

/** Key prefixes. `['compute']` covers everything under it: one compute.changed makes all of it stale. */
const FED: readonly (readonly string[])[] = [
  // health.changed, health.probed
  ['system-health'],
  ['ops', 'health'],
  // license.changed
  ['license'],
  ['ops', 'licence'],
  ['system', 'pro-data'],
  // license.changed, desktop.changed
  ['system', 'update-offer'],
  // desktop.changed
  ['update-offer'],
  ['desktop-state'],
  // compute.changed
  ['compute'],
  // automation.changed
  ['ops', 'automations'],
  // approval.requested, approval.resolved
  ['approvals'],
];

/** Does a bus topic keep this query fresh? */
export function isBusFed(queryKey: readonly unknown[]): boolean {
  return FED.some((prefix) => prefix.every((part, i) => queryKey[i] === part));
}
