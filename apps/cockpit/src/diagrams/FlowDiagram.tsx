/**
 * ------------------------------------------------------------------
 *  Title    |  A flow as a diagram
 *  Ref      |  roadmap DI1 item 6 · no model call
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show the flow open in the editor as a diagram the
 *           |  person can read, move things in, save as SVG, PNG or a
 *           |  page, and paste into a note or a message.
 *  How      |  Opens from the flow editor's toolbar and draws the flow
 *           |  as it is in the editor now (even unsaved), through
 *           |  fromFlow.ts and the one viewer. While a test run is on,
 *           |  the links into the node that is running move; nothing
 *           |  else does.
 *  Note     |  Drawn by plain code from the flow's own data. No model
 *           |  writes or checks it, so it works in a private notebook.
 * ------------------------------------------------------------------
 */

import { Dialog } from '@nvx/aperture';
import type { FlowEdge, FlowNode } from '@nvx/contracts';
import { useMemo } from 'react';
import type { LiveRun } from '../flows/store';
import { OwnDiagram } from './DiagramBlock';
import { flowToDiagram } from './fromFlow';

/** The links a running test run is on: those into a node that is working or waiting. */
export function liveLinks(
  edges: readonly Pick<FlowEdge, 'from' | 'to'>[],
  live: Pick<LiveRun, 'nodes'> | null | undefined,
): Set<string> {
  const out = new Set<string>();
  if (!live) return out;
  for (const e of edges) {
    const status = live.nodes[e.to]?.status;
    if (status === 'running' || status === 'waiting') out.add(`${e.from}>${e.to}`);
  }
  return out;
}

export function FlowDiagramDialog({
  flowId,
  name,
  nodes,
  edges,
  live,
  onClose,
}: {
  flowId: string;
  name: string;
  nodes: readonly FlowNode[];
  edges: readonly FlowEdge[];
  live?: LiveRun | null;
  onClose: () => void;
}) {
  const spec = useMemo(() => flowToDiagram({ name, nodes, edges }), [name, nodes, edges]);
  const moving = useMemo(() => liveLinks(edges, live), [edges, live]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Flow as a diagram" size="lg">
      <OwnDiagram nudgeKey={`flow:${flowId}`} spec={spec} live={moving} />
    </Dialog>
  );
}
