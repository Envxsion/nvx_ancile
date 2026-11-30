/**
 * ------------------------------------------------------------------
 *  Title    |  Nudges kept on this computer
 *  Ref      |  roadmap DI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Keep where a person moved nodes in a diagram that
 *           |  Ancile drew from its own data (a flow, a run's model
 *           |  chain), which has no row on Core to hold them.
 *  How      |  localStorage under one key per diagram; a value that is
 *           |  not nudges, or storage that refuses, is no nudges. At
 *           |  most 60 diagrams are remembered, the oldest forgotten.
 *  Note     |  The same nudge shape as Core's (contracts DiagramNudges),
 *           |  so a diagram that later gets a row moves across as it is.
 * ------------------------------------------------------------------
 */

import { type DiagramNudges, DiagramNudges as Schema } from '@nvx/contracts';

const PREFIX = 'ancile.diagram.nudges.';
const INDEX = 'ancile.diagram.nudges.index';
const KEEP = 60;

export function readNudges(key: string): DiagramNudges {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return {};
    const parsed = Schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

export function writeNudges(key: string, nudges: DiagramNudges): void {
  try {
    const has = Object.keys(nudges).length > 0;
    if (!has) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify(nudges));
    const index: string[] = JSON.parse(localStorage.getItem(INDEX) ?? '[]');
    const next = [...index.filter((k) => k !== key), ...(has ? [key] : [])];
    for (const old of next.splice(0, Math.max(0, next.length - KEEP))) localStorage.removeItem(PREFIX + old);
    localStorage.setItem(INDEX, JSON.stringify(next));
  } catch {
    // Storage is full or refused: the nudge is for this look only.
  }
}
