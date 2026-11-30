/**
 * ------------------------------------------------------------------
 *  Title    |  DI3a: surface_emit at the permission gate
 *  Ref      |  roadmap DI1, GU1 · services/core/src/surfaces/tool.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A model asking is routine work: the real gate allows
 *           |  surface_emit without asking in every preset, on its
 *           |  real arguments, and the Read only preset (which allows
 *           |  no drawing) does not offer it.
 * ------------------------------------------------------------------
 */

import { BUILTIN_TOOL_PRESETS } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { SurfaceService } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { surfaceTool } from '../../src/surfaces/tool';
import { gateIn, PRESETS } from '../redteam/harness';

const service = new SurfaceService({
  store: new MemorySurfaceStore(),
  workspaceId: 'ws_1',
  keepsLocal: async () => false,
  tier: async () => 'balanced',
  tainted: async () => false,
  openApproval: async () => false,
  resume: async () => true,
});
const tool = surfaceTool(service);
const args = {
  kind: 'choices',
  spec: {
    ask: 'Which motion for the drawer?',
    options: [
      { id: 'slide', label: 'Slide in' },
      { id: 'fade', label: 'Fade' },
    ],
    default: 'slide',
  },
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

describe('surface_emit at the gate', () => {
  for (const preset of PRESETS)
    it(`is allowed without asking in ${preset}, on its real arguments`, async () => {
      const gate = await gateIn(preset);
      const d = await gate.check(request('thr_1') as never);
      expect(d.outcome).toBe('allow');
    });

  it('is a routine tool with a stable name, action and resource', () => {
    expect([tool.tier, tool.destructive, tool.name, tool.action]).toEqual([
      'auto',
      false,
      'surface_emit',
      'surface.emit',
    ]);
    expect(tool.resource(args, { threadId: 'thr_9' })).toBe('surface:thread/thr_9');
  });

  it('has a schema that never changes shape, so a new kind never changes the tools block', () => {
    const s = tool.inputSchema as { properties: Record<string, { type: string; enum?: string[] }> };
    expect(Object.keys(s.properties)).toEqual(['kind', 'spec']);
    expect(s.properties.kind?.enum).toBeUndefined();
  });

  it('is in the presets that draw, and not in Read only', () => {
    const allows = (name: string) => BUILTIN_TOOL_PRESETS.find((p) => p.id === name)?.tools_allow ?? [];
    expect(allows('research')).toContain('surface.emit');
    expect(allows('coding')).toContain('surface.emit');
    expect(allows('read_only')).not.toContain('surface.emit');
  });
});
