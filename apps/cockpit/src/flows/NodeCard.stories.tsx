/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: a flow node on the canvas
 *  Ref      |  UR3 · contracts/flowNode.ts · ROADMAP.md FW3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The node card in each state its contract declares:
 *           |  idle, running, waiting on you, failed, skipped,
 *           |  switched off, with a problem to fix, Core away and a
 *           |  private notebook. The gallery holds the contract to
 *           |  these: a declared state with no drawing fails the build.
 *  How      |  The real NodeCard inside a small, still canvas, with
 *           |  an HTTP request step (a node that asks first and does
 *           |  not run in a private notebook).
 * ------------------------------------------------------------------
 */

import type { FlowIssue, FlowNode } from '@nvx/contracts';
import { ReactFlow, ReactFlowProvider } from '@xyflow/react';
import { useMemo } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import { flowNode } from '../contracts/flowNode';
import { type CardData, NODE_TYPES } from './NodeCard';
import type { LiveNode } from './store';

const http = (over: Partial<FlowNode> = {}): FlowNode =>
  ({
    id: 'fetch',
    kind: 'http',
    label: 'Get the status',
    position: { x: 0, y: 0 },
    params: {
      method: 'GET',
      url: 'https://api.example.com/status',
      headers: {},
      body: '',
      max_bytes: 200_000,
    },
    ...over,
  }) as FlowNode;

const live = (status: LiveNode['status'], over: Partial<LiveNode> = {}): LiveNode => ({
  status,
  model: null,
  ms: 820,
  cost: 0,
  tokensIn: 0,
  tokensOut: 0,
  text: '',
  reasoning: '',
  startedAt: 0,
  ...over,
});

function Card({
  node,
  run,
  issues = [],
  note,
}: {
  node: FlowNode;
  run?: LiveNode;
  issues?: FlowIssue[];
  note?: string;
}) {
  const nodes = useMemo(
    () => [
      {
        id: node.id,
        type: 'card',
        position: { x: 0, y: 0 },
        data: { node, issues, ...(run && { live: run }) } satisfies CardData,
      },
    ],
    [node, run, issues],
  );
  return (
    <div style={{ display: 'grid', gap: 6, padding: 8, minWidth: 0 }}>
      <div style={{ height: 150, width: '100%', minWidth: 0 }}>
        <ReactFlowProvider>
          <ReactFlow
            nodes={nodes}
            edges={[]}
            nodeTypes={NODE_TYPES}
            fitView
            fitViewOptions={{ padding: 0.12, maxZoom: 1 }}
            minZoom={0.3}
            maxZoom={1}
            proOptions={{ hideAttribution: true }}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            disableKeyboardA11y
            elementsSelectable={false}
            panOnDrag={false}
            zoomOnScroll={false}
            zoomOnPinch={false}
            zoomOnDoubleClick={false}
            preventScrolling={false}
          />
        </ReactFlowProvider>
      </div>
      {note ? <span className="mute">{note}</span> : null}
    </div>
  );
}

export default defineStories({
  id: 'flows.node',
  title: 'Flow node',
  minTile: [240, 250],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'medium' },
  contract: flowNode,
  states: {
    loading: na('A node is drawn from its flow, which is loaded before the canvas opens.'),
    empty: na('A card always has a kind and a name; an empty canvas is the flow editor’s state.'),
    error: () => (
      <Card
        node={http({
          params: { method: 'GET', url: '', headers: {}, body: '', max_bytes: 200_000 },
        } as never)}
        issues={[
          {
            level: 'error',
            code: 'flow.http_url',
            message: 'Fill in the address to call.',
            node_id: 'fetch',
          },
        ]}
        note="Fix what the card names before the flow can run."
      />
    ),
    partial: na('A node is whole or it is not drawn; a run in progress is the "running" state.'),
    cancelled: na('Stopping a run leaves each card as its last state; nothing else changes.'),
    offline: () => (
      <Card
        node={http()}
        note="Core is not answering, so this step cannot be checked or run. The card stays as drawn."
      />
    ),
    private: () => (
      <Card
        node={http()}
        run={live('failed', {
          error: 'Get the status would send something off this computer',
        })}
        note="In a private notebook this step does not run, and says why."
      />
    ),
    noKey: na(
      'This step calls no model, so there is no key to be missing; model steps show it with a setup chip.',
    ),
    overBudget: na('A Cost guard stops the run before the limit and its message is shown on the answer.'),
    modelUnavailable: na(
      'This step calls no model; a model step shows an unavailable model with a setup chip.',
    ),

    disabled: () => <Card node={http({ disabled: true })} />,
    idle: () => <Card node={http()} />,
    running: () => <Card node={http()} run={live('running', { text: 'Calling api.example.com' })} />,
    waitingOnYou: () => (
      <Card node={http()} run={live('waiting')} note="Held at the gate until you allow it." />
    ),
    failed: () => <Card node={http()} run={live('failed', { error: 'Get the status got HTTP 404' })} />,
    skipped: () => <Card node={http()} run={live('skipped')} />,
  },
});
