/**
 * ------------------------------------------------------------------
 *  Title    |  An automation's webhook is gated
 *  Ref      |  DESIGN.md §13.6 (A3), §5.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  `net.send` from an automation, on the real address,
 *           |  under Balanced with no grant, is never simply allowed.
 *  How      |  The real gate, the real built-in policy, an in-memory
 *           |  permission store. The webhook action is wired to it
 *           |  exactly as main.ts does, with `automation: true`.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { actionJobs } from '../../src/automations/actionJobs';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';

describe('A3 webhook under the gate', () => {
  it('asks or denies on Balanced with no grant, and sends nothing', async () => {
    const gate = createGate({
      policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('balanced'), true),
      store: new MemoryPermissionStore(),
      workspaceRoot: process.cwd(),
    });
    const sent: string[] = [];
    const jobs = actionJobs({
      gate: async (a) =>
        (
          await gate.check({
            userId: 'usr_1',
            principal: `automation:${a.automationId}`,
            action: a.action,
            resource: a.resource,
            toolTier: 'gated',
            destructive: a.destructive,
            scope: { notebookId: a.notebookId, workspaceId: 'wsp_1' },
            runId: null,
            traceId: 't',
            automation: true,
            tool: a.tool,
            args: a.args,
          })
        ).outcome,
      send: async (url) => {
        sent.push(url);
        return { status: 200 };
      },
    });
    const r = await jobs.webhook(
      { url: 'https://hooks.example/x', body: 'hi' },
      new AbortController().signal,
      { id: 'aut_1', title: 'Hook', event: null },
    );
    expect(r.status).toBe('skipped');
    expect(r.detail).toMatch(/approval|refuse/);
    expect(sent).toEqual([]);
  });
});
