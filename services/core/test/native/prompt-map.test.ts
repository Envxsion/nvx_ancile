/**
 * EH1c: every engine's own permission prompts map to NVX Ancile's gate in one table. One test per engine in the
 * catalogue, and a kind nobody knows yet asks the person. The behaviour itself (asked, allowed, denied) is tested
 * end to end in test/acp/live.test.ts (ACP) and test/native/codex.test.ts (Codex's app-server).
 */
import { describe, expect, it } from 'vitest';
import { CATALOGUE } from '../../src/acp/catalog';
import { mapTool } from '../../src/claudecode/permission-map';
import { answerFor } from '../../src/native/codex';
import { ACP_KINDS, channelOf, PROMPT_TABLE, promptRule } from '../../src/native/prompt-map';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';

const CTX = { cwd: process.cwd(), notebookId: null, workspaceId: 'wsp_1' };

/** The kinds each channel's engines ask with. */
const KINDS = {
  acp: [...ACP_KINDS],
  codex: PROMPT_TABLE.filter((r) => r.channel === 'codex').map((r) => r.kind),
} as const;

/** What the gate decides for a gated question an engine asks that maps to no tool of Ancile's. */
async function gateOnUnknown(kind: string) {
  const gate = createGate({
    policy: new BuiltinPolicy(),
    store: new MemoryPermissionStore(),
    workspaceRoot: CTX.cwd,
  });
  return gate.check({
    userId: 'usr_1',
    principal: 'agent:acp:x',
    action: `engine.x.${kind}`,
    resource: `engine:x/${kind}`,
    toolTier: 'gated',
    destructive: false,
    scope: { threadId: 'thr_1', notebookId: null, workspaceId: 'wsp_1' },
    runId: null,
    traceId: 'trc_1',
    tool: `x.${kind}`,
    args: {},
    callId: 'call_1',
  });
}

describe('the prompt table', () => {
  it('names only tools the gate maps, never an allow-always answer', () => {
    for (const r of PROMPT_TABLE) {
      // `Mcp` names the MCP tool a call carries (mcp__<server>__<tool>): the gate maps that.
      const name = r.tool === 'Mcp' ? 'mcp__docs__search' : r.tool;
      if (name) expect(mapTool(name, {}, CTX).action).not.toMatch(/^claude_code\./);
      expect(r.words).not.toMatch(/always|for session/i);
    }
  });

  it('a kind nobody knows yet asks, on either channel', async () => {
    expect(promptRule('acp', 'teleport')).toMatchObject({ treatment: 'ask', tool: null, as: 'other' });
    expect(promptRule('codex', 'item/teleport/requestApproval')).toMatchObject({
      treatment: 'ask',
      tool: null,
    });
    // Something Codex ran that the table does not know is checked as it starts, never let through.
    expect(promptRule('codex', 'item:teleport')).toMatchObject({ treatment: 'check' });
    expect((await gateOnUnknown('teleport')).outcome).toBe('ask');
  });

  for (const def of CATALOGUE) {
    it(`${def.name}: every prompt it can send maps to the gate, and an unknown one asks`, () => {
      const channel = channelOf(def);
      // EH1d: Copilot's SDK asks are asked as ACP kinds (native/copilot-sdk.ts); only Codex has its own channel.
      expect(channel).toBe(def.native === 'codex' ? 'codex' : 'acp');
      for (const kind of KINDS[channel]) {
        const r = promptRule(channel, kind);
        expect(r.channel).toBe(channel);
        expect(['gate', 'ask', 'check', 'decline']).toContain(r.treatment);
        // A gated prompt that names a tool decides on that tool; one that names none is asked or declined.
        if (r.treatment === 'gate' && r.tool) expect(mapTool(r.tool, {}, CTX).tier).not.toBe('critical');
        if (!r.tool) expect(['ask', 'decline', 'check', 'gate']).toContain(r.treatment);
      }
      expect(promptRule(channel, `${def.id}-new-kind`).treatment).toBe('ask');
    });
  }

  it('maps Codex’s own asks onto the same tools as ACP’s', () => {
    expect(promptRule('codex', 'item/commandExecution/requestApproval')).toMatchObject({
      as: 'execute',
      tool: 'Bash',
    });
    expect(promptRule('codex', 'item/fileChange/requestApproval')).toMatchObject({
      as: 'edit',
      tool: 'Write',
    });
    expect(promptRule('codex', 'item/permissions/requestApproval')).toMatchObject({ treatment: 'ask' });
    // EH1d: an elicitation with no fields is Codex asking before an MCP tool: gated as that tool.
    expect(promptRule('codex', 'mcpServer/elicitation/request')).toMatchObject({
      treatment: 'gate',
      tool: 'Mcp',
    });
    expect(promptRule('codex', 'command:read')).toMatchObject({ tool: 'Read', treatment: 'check' });
    expect(promptRule('acp', 'execute').tool).toBe(
      promptRule('codex', 'item/commandExecution/requestApproval').tool,
    );
  });
});

describe('what Codex is told', () => {
  it('yes once or no, never for the session and never a standing rule', () => {
    expect(answerFor('item/commandExecution/requestApproval', true)).toEqual({ decision: 'accept' });
    expect(answerFor('item/commandExecution/requestApproval', false)).toEqual({ decision: 'decline' });
    expect(answerFor('item/fileChange/requestApproval', true)).toEqual({ decision: 'accept' });
    expect(answerFor('execCommandApproval', true)).toEqual({ decision: 'approved' });
    expect(answerFor('applyPatchApproval', false)).toEqual({ decision: 'denied' });
    // Wider sandbox permissions: exactly what was asked, for this turn only; a no grants nothing.
    const asked = { permissions: { network: { enabled: true } } };
    expect(answerFor('item/permissions/requestApproval', true, asked)).toEqual({
      permissions: { network: { enabled: true } },
      scope: 'turn',
    });
    expect(answerFor('item/permissions/requestApproval', false, asked)).toEqual({ permissions: {} });
    for (const allowed of [true, false])
      expect(JSON.stringify(answerFor('item/commandExecution/requestApproval', allowed))).not.toMatch(
        /ForSession|Execpolicy|session/,
      );
  });
});
