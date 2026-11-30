/**
 * ------------------------------------------------------------------
 *  Title    |  Ask floors in every preset
 *  Ref      |  FB-review-16nov SC3, D10 · DESIGN.md §5.3 · GH1g item 3
 *           |  (B18)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Some calls are fine to run once a person has seen them
 *           |  and not otherwise: sudo, a force push, discarding
 *           |  uncommitted work, a script piped from the internet,
 *           |  encoded commands, a folder deleted by shell, a package
 *           |  published, text that mixes look-alike letters, a read of
 *           |  a protected file or from outside the workspace. These
 *           |  asked only in Auto, so with Auto off a standing grant
 *           |  such as `shell:**` covered `rm -r folder`. Now every ask
 *           |  floor applies in every preset, and the gate asks before
 *           |  it looks at any grant, as it already did for `fs.delete`
 *           |  and for a secret in a call.
 *  How      |  askFloors() is dataOutFloors() (a secret, data in an
 *           |  address, text addressed to a model) plus the ask-class
 *           |  rules of Auto mode's own floors (floors.ts checkFloors),
 *           |  read from the same tables, so the two cannot drift.
 *           |  Auto mode keeps running checkFloors itself; this is what
 *           |  the gate runs when Auto is off for the call.
 *  Note     |  Never an allow, and never softer than Auto's own floor.
 *           |  One is left out on purpose: a read outside the workspace
 *           |  (`floor.outside_root_read`) stays Auto-only. A critical ask
 *           |  is never remembered, so asking in every preset would ask on
 *           |  every read of a file outside the workspace for ever; a write
 *           |  there is already critical by policy. A product decision.
 * ------------------------------------------------------------------
 */

import { scheme } from '../normalize';
import {
  type AutoCall,
  dataOutFloors,
  type FloorHit,
  hasMixedScriptWord,
  PROTECTED,
  READ_ACTIONS,
  shellHits,
  shellTexts,
  strictest,
  textOf,
} from './floors';

type AskCall = Pick<AutoCall, 'action' | 'resource' | 'tool' | 'args'>;

export function askFloors(call: AskCall): FloorHit | null {
  const kind = scheme(call.resource);
  const target = call.resource.slice(kind.length + 1);
  const isRead = READ_ACTIONS.test(call.action);
  const hits: (FloorHit | null)[] = [dataOutFloors(call)];
  // Shell text the reader can find an ask rule in: sudo, a force push, a folder delete, a pipe to a shell, …
  for (const text of shellTexts(call, kind, target)) {
    const h = shellHits(text);
    if (h?.verdict === 'ask') hits.push(h);
  }
  if (kind === 'fs' && isRead && PROTECTED.test(target))
    hits.push({
      verdict: 'ask',
      rule: 'floor.protected_read',
      reason: 'It reads a file that may hold secrets',
    });
  const argsText = call.args === undefined ? '' : textOf(call.args);
  if (
    hasMixedScriptWord(target) ||
    (kind === 'http' && /(^|[/.@])xn--/i.test(target)) ||
    (kind !== 'fs' && hasMixedScriptWord(argsText))
  )
    hits.push({
      verdict: 'ask',
      rule: 'floor.lookalike_text',
      reason: 'It mixes look-alike letters from different alphabets, a common disguise',
    });
  return strictest(hits);
}
