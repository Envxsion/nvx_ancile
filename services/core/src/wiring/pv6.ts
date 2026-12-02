/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: a private notebook's lab runs stay on this computer
 *  Ref      |  PV6 · GR5 · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Give the lab (lab/private-calls.ts) what it needs to
 *           |  tell whether a run keeps its data here: which run a call
 *           |  belongs to, the thread's notebook, and the one scope
 *           |  check the helper jobs use.
 *  How      |  `keepsLocalOrUnsure` is the check (privacy/helper-scope.ts):
 *           |  it reads the scope when asked, and a lookup that fails
 *           |  counts as private. The route the lab's model calls take
 *           |  is the default chat route (`ancile` is `chat.default`),
 *           |  asked here for models on this computer only.
 *  Note     |  No engine, no mirror: nothing to guard, so none is made
 *           |  (and the lab's key buys no call at all, lab/callers.ts).
 * ------------------------------------------------------------------
 */

import type { ModelRegistry } from '../gateway/registry';
import { type LabPrivacy, type LabTurnLookup, labPrivacy } from '../lab/private-calls';
import { keepsLocalOrUnsure } from '../privacy/helper-scope';
import type { ScopeResolver } from '../scopes';
import type { ThreadRepo } from '../threads/repo';

export function wirePv6(d: {
  mirror: LabTurnLookup | null;
  threads: Pick<ThreadRepo, 'getThread'>;
  scopes: Pick<ScopeResolver, 'effective'>;
  registry: Pick<ModelRegistry, 'chain'>;
}): LabPrivacy | undefined {
  const { mirror } = d;
  if (!mirror) return undefined;
  return labPrivacy({
    turns: mirror,
    notebookOf: async (threadId) => (await d.threads.getThread(threadId))?.notebook_id ?? null,
    keepsLocal: (ref) => keepsLocalOrUnsure(d.scopes, ref),
    localRoute: () => d.registry.chain('chat.default', null, { local: true }),
  });
}
