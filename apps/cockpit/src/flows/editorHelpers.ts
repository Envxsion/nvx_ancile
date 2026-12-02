/**
 * ------------------------------------------------------------------
 *  Title    |  The flow editor: the first view, the maps from a flow,
 *           |  and key matching
 *  Ref      |  LF1 · moved out of FlowEditor.tsx unchanged · DESIGN.md
 *           |  §16.6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hold what the editor reads without drawing anything: the
 *           |  zoom a flow opens at, the editor meta and graph made
 *           |  from a flow, and whether a key event matches a binding.
 *  How      |  matches handles an Option key that rewrites letters on
 *           |  macOS by reading the physical key. metaOf and graphOf
 *           |  copy a saved flow into the editor store’s shapes.
 *  Note     |  No state is kept here.
 * ------------------------------------------------------------------
 */

import type { Flow, FlowGraph } from '@nvx/contracts';
import type { KeyboardEvent } from 'react';
import { chordOf } from '../keys/dispatch';
import { keysFor, normalise } from '../keys/registry';
import type { FlowMeta } from './store';

/** A phone opens the canvas at actual size: ports are 24px targets there (flows.css). */
export const PHONE_ZOOM = 1;
/** A flow opens no smaller than this: at 0.8 the 13 px text of a node is about 10 px. */
export const READABLE_ZOOM = 0.8;

export const metaOf = (f: Flow): FlowMeta => ({
  id: f.id,
  name: f.name,
  description: f.description,
  version: f.version,
  published: f.published_version ?? null,
  scope: f.scope,
  scopeRef: f.scope_ref,
  active: f.active,
});

export const graphOf = (f: Flow): FlowGraph => ({
  nodes: f.nodes,
  edges: f.edges,
  settings: f.settings,
  ...(f.viewport && { viewport: f.viewport }),
});

/** Does this key event match a binding (handles ⌥ rewriting letters on macOS)? */
export function matches(e: KeyboardEvent, id: string): boolean {
  const keys = keysFor(id);
  if (!keys) return false;
  const want = normalise(keys);
  const chord = chordOf(e.nativeEvent);
  if (chord === want) return true;
  if (e.altKey && e.code.startsWith('Key')) {
    const parts = chord.split('+');
    parts[parts.length - 1] = e.code.slice(3).toLowerCase();
    return parts.join('+') === want;
  }
  return false;
}
