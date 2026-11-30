/**
 * ------------------------------------------------------------------
 *  Title    |  Tools offered to a turn
 *  Ref      |  DESIGN.md §5.2 · conductor/epoch.ts (the tool superset) · tools/demand.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Three reasons a registered tool is left out of the epoch's
 *           |  tool superset. A tool that says `offerWhen() === false`
 *           |  (the code tools, until a language server is turned on,
 *           |  CD1a). The 22 git and GitHub tools are about
 *           |  1,900 of the 2,600 tokens of tool schemas every turn
 *           |  carries; with no repository registered they cannot do
 *           |  anything, so they are left out. And above the cap
 *           |  (MC4, TD1) the tools of connectors are found on demand,
 *           |  so find_tools and load_tools are offered in their place.
 *  How      |  Both are decided from stable facts (whether any
 *           |  repository is registered; the connected tools and the
 *           |  person's cap), not from the wording of a question: the
 *           |  epoch's tool block must stay the same from turn to turn
 *           |  for prompt caches to hold. find_tools and load_tools are
 *           |  never offered while every tool is.
 *  Note     |  Capability is unchanged: nothing a tool could have done
 *           |  is lost. One exception is the person's own: with Web
 *           |  search Off for a thread (NW1), web_search and read_page
 *           |  are not offered to it; a call to one that an earlier
 *           |  epoch declared is still refused at the permission gate.
 * ------------------------------------------------------------------
 */

import { WEB_TOOL_NAMES } from '../search/web-mode';
import { type DemandConfig, type DemandSplit, isDemandTool, splitDemand } from '../tools/demand';
import type { ToolSpec } from '../tools/registry';

const REPO_TOOL = /^(git|gh)_/;

export interface OfferInput {
  hasRepos: boolean;
  /** The person's cap and pins. Absent: every tool is offered, as before tools on demand. */
  demand?: DemandConfig | undefined;
  /** NW1: Web search is Off for this thread (its own value, its notebook's, or everywhere): NVX Ancile's web tools are not offered. */
  webOff?: boolean | undefined;
}

export interface Offer {
  offered: ToolSpec[];
  /** Set when connector tools are found on demand. */
  split: DemandSplit | null;
}

export function offerSplit(all: ToolSpec[], input: OfferInput): Offer {
  const wanted = all.filter(
    (t) =>
      t.offerWhen?.() !== false &&
      !(input.webOff && t.source.kind === 'builtin' && WEB_TOOL_NAMES.includes(t.name)),
  );
  const base = input.hasRepos
    ? wanted
    : wanted.filter((t) => !REPO_TOOL.test(t.name) || t.source.kind !== 'builtin');
  const plain = base.filter((t) => !isDemandTool(t));
  if (!input.demand) return { offered: plain, split: null };
  const split = splitDemand(base, input.demand);
  if (!split.active) return { offered: plain, split: null };
  return { offered: [...split.always, ...base.filter(isDemandTool)], split };
}

export function offeredTools(all: ToolSpec[], input: OfferInput): ToolSpec[] {
  return offerSplit(all, input).offered;
}
