/**
 * ------------------------------------------------------------------
 *  Title    |  Path rules for grants and plans
 *  Ref      |  DESIGN.md §5.3, §5.4 · docs/permissions.md#patterns ·
 *           |  0.2.0 rows PT3, PT3b
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A remembered rule (a grant, a plan step) names a file or
 *           |  folder. The disk may treat another spelling of that name
 *           |  as the same one: other capitals on Windows and macOS,
 *           |  the decomposed form of an accent. A deny rule that only
 *           |  matched its own spelling could be walked past by typing
 *           |  the path differently, and an allow rule must never reach
 *           |  further than the disk would.
 *  How      |  Exact first: if the contracts matcher says yes, that is
 *           |  the answer and the disk is never asked. Only when the two
 *           |  paths match without case and Unicode form (and not
 *           |  before) the folder the rule is about is looked up with
 *           |  files/pathrules.ts, and the rule is read the way that
 *           |  volume reads names: a deny (protects) matches unless the
 *           |  volume is known to be case-sensitive, an allow (grants)
 *           |  matches only when the volume is known to ignore case.
 *           |  Unicode form is compared as NFC on Windows and macOS
 *           |  whatever the volume says, as in pathrules. Only two
 *           |  fs: strings are compared this way; a URL, a command, a
 *           |  search, a tool name or an id keeps its exact matching.
 *  Note     |  The matcher in @nvx/contracts stays exact and pure (the
 *           |  Cockpit bundles it). Linux is exact unless the probe
 *           |  finds a mount that ignores case. A caller that cannot
 *           |  wait for the disk should use the exact matcher: that is
 *           |  only ever the stricter answer for an allow, and for a
 *           |  deny the gate's own decision always comes through here.
 * ------------------------------------------------------------------
 */

import { type CaseProbe, caseModeOf, comparisonKey, foldsCase } from '../files/pathrules';
import { matchResource } from './glob';

export type RuleEffect = 'allow' | 'deny';

/** What stands in for the disk and the operating system: a test fakes both, Core uses the real ones. */
export interface DiskView {
  platform?: NodeJS.Platform;
  /** How to tell whether a folder's volume ignores letter case. Tests give one; Core asks the disk. */
  caseProbe?: CaseProbe;
}

const isFs = (resource: string) => resource.startsWith('fs:');

/**
 * The folder an fs: rule is about: its literal start up to the first wildcard,
 * cut back to a whole folder. It is the folder whose volume decides how the
 * names below it compare.
 */
export function anchorOf(pattern: string): string {
  const path = pattern.slice(3);
  const star = path.indexOf('*');
  const literal = star < 0 ? path : path.slice(0, star);
  if (star >= 0 && literal.endsWith('/')) return literal.length > 1 ? literal.slice(0, -1) : '/';
  const cut = literal.lastIndexOf('/');
  return cut > 0 ? literal.slice(0, cut) : '/';
}

/**
 * Does this rule cover this resource? For fs: paths, the way the disk compares
 * names (see the header); for everything else, the contracts matcher unchanged.
 * `deny` rules protect and fail closed; `allow` rules grant and fail exact.
 */
export async function matchOnDisk(
  pattern: string,
  resource: string,
  effect: RuleEffect,
  view: DiskView = {},
): Promise<boolean> {
  if (matchResource(pattern, resource)) return true;
  if (!isFs(pattern) || !isFs(resource)) return false;
  const platform = view.platform ?? process.platform;
  // Cheap test first: the paths must match once case and Unicode form are set aside.
  const loose = (text: string) => comparisonKey(text, platform, true);
  if (!matchResource(loose(pattern), loose(resource))) return false;
  const mode = await caseModeOf(anchorOf(pattern), platform, view.caseProbe);
  const fold = foldsCase(mode, effect === 'deny' ? 'protect' : 'allow');
  const key = (text: string) => comparisonKey(text, platform, fold);
  return matchResource(key(pattern), key(resource));
}
