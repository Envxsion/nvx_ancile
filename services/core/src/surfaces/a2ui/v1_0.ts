/**
 * ------------------------------------------------------------------
 *  Title    |  A2UI 1.0 adapter (out)
 *  Ref      |  roadmap DI1, GU1, XP7 · spec DI3 §1.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one place that knows A2UI 1.0's message names: a
 *           |  stored surface as the messages an A2UI client reads,
 *           |  for an MCP or A2A client that asks.
 *  How      |  surfaceToA2ui(surface) is the create message
 *           |  (contracts/surface-wire.ts), followed by one data model
 *           |  update when the person has already answered, so a late
 *           |  client sees the surface as it now stands. By default it
 *           |  is written against Ancile's own catalogue id; with
 *           |  catalog "basic" it is lowered to A2UI's basic catalogue
 *           |  (contracts/surface-basic.ts) so any A2UI client can
 *           |  draw it. A2UI coming in is in inbound.ts beside this
 *           |  file. The next protocol version is a new file beside
 *           |  this one; the store never changes.
 *  Note     |  A2UI is Apache-2.0; its pinned schemas are test data
 *           |  in packages/contracts/test/fixtures/a2ui-1.0.
 * ------------------------------------------------------------------
 */

import {
  type A2uiMessage,
  compileSurface,
  lowerSurface,
  type Surface,
  updateDataModel,
} from '@nvx/contracts';

/** Which catalogue a stored surface is written against: Ancile's own (the default) or A2UI's basic one. */
export type A2uiCatalog = 'ours' | 'basic';

export function surfaceToA2ui(s: Surface, catalog: A2uiCatalog = 'ours'): A2uiMessage[] {
  if (catalog === 'basic') return lowerSurface(s);
  const out: A2uiMessage[] = [compileSurface(s)];
  const a = s.answer;
  if (s.status === 'answered' && a) {
    if (a.picked !== undefined) out.push(updateDataModel(s.id, '/picked', a.picked));
    if (a.values !== undefined) out.push(updateDataModel(s.id, '/values', a.values));
  }
  return out;
}
