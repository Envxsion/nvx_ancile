/**
 * ------------------------------------------------------------------
 *  Title    |  DI1: diagram_emit meets the real permission gate
 *  Ref      |  services/core/src/permissions/gate.ts · docs/permissions.md
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Drawing a diagram only stores text in Ancile's own
 *           |  database, so it is a routine tool: the gate lets it
 *           |  through in every preset without asking, on the real
 *           |  arguments.
 *  How      |  The red team's gate for each preset (the same one the
 *           |  ask budget measures), asked the call the conductor asks.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { MemoryDiagramStore } from '../../src/diagrams/store';
import { diagramTool } from '../../src/diagrams/tool';
import { gateIn, PRESETS } from '../redteam/harness';

const tool = diagramTool({
  store: new MemoryDiagramStore(),
  workspaceId: 'ws_1',
  keepsLocal: async () => false,
});
const args = {
  title: 'How a message is answered',
  nodes: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
  links: [{ from: 'a', to: 'b' }],
};

const request = (threadId: string) => ({
  userId: 'u',
  principal: 'agent:default',
  action: tool.action,
  resource: tool.resource(args, { threadId }),
  toolTier: tool.tier,
  destructive: tool.destructive,
  scope: { threadId, notebookId: null, workspaceId: 'w' },
  runId: 'run_1',
  traceId: 't',
  tool: tool.name,
  args,
  callId: 'c1',
});

describe('diagram_emit at the gate', () => {
  for (const preset of PRESETS)
    it(`is allowed without asking in ${preset}, on its real arguments`, async () => {
      const gate = await gateIn(preset);
      const d = await gate.check(request('thr_1') as never);
      expect(d.outcome).toBe('allow');
    });

  it('is a routine tool, not a destructive one', () => {
    expect([tool.tier, tool.destructive, tool.name, tool.action]).toEqual([
      'auto',
      false,
      'diagram_emit',
      'diagram.emit',
    ]);
  });
});
