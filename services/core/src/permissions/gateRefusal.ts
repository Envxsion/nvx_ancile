/**
 * ------------------------------------------------------------------
 *  Title    |  The permission gate: what refuses a call in every preset
 *  Ref      |  LF1 · moved out of gate.ts unchanged · DESIGN.md §5.3 ·
 *           |  docs/scopes.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say no, in this order, to a call that reaches Core’s own
 *           |  API or key, the data folder, a block floor, a cloud
 *           |  metadata address, a stored secret, a harm floor, the
 *           |  scope, the web setting, a private notebook’s tool
 *           |  server, or an MCP tool changed since you approved it.
 *  How      |  createRefusal is given the gate’s dependencies and the
 *           |  own-data check, and returns the one function the gate
 *           |  asks first. It returns the refusal with its rule as the
 *           |  policy id, or null when nothing here refuses.
 *  Note     |  With Auto mode on, its own floors run the same block
 *           |  rules and keep the record, so they are skipped here.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope } from '@nvx/contracts';
import type { McpToolCheck } from '../mcp/guard';
import { checkToolCall, keepsLocal } from '../scopes';
import { webRefusal } from '../search/web-mode';
import { blockFloors, type FloorHit } from './auto/floors';
import { leavesComputer } from './gateShell';
import type { Denied, GateDeps, GateRequest } from './gateTypes';
import type { createOwnData } from './ownData';
import { carriesKnownSecret } from './secretGuard';
import { currentSelfTargets, selfFloor } from './selfguard';

export function createRefusal(deps: GateDeps, ownData: ReturnType<typeof createOwnData>) {
  /**
   * What refuses a call in every preset, in this order: Core's own API and key (selfguard.ts), the
   * scope, and an MCP tool its server added or changed after you approved it. Null when none does.
   */
  return async (
    req: GateRequest,
    resource: string,
    scope: EffectiveScope | null,
    resolved: boolean,
    harmHit: FloorHit | null,
    netBlock: FloorHit | null,
    autoOn: boolean,
  ): Promise<Denied | null> => {
    const own =
      selfFloor({ action: req.action, resource, args: req.args }, deps.self ?? currentSelfTargets()) ??
      (await ownData(req, resource));
    if (own)
      return {
        outcome: 'deny',
        via: 'floor',
        tier: req.toolTier,
        resource,
        reason: own.reason,
        policyId: own.rule,
        code: own.rule,
      };
    // The floors that only ever refuse hold in every preset. With Auto mode on, its own floors (the same
    // rules, plus the ones that ask) run below, with their record; with it off, they run here.
    if (!autoOn) {
      const hit = blockFloors({
        action: req.action,
        resource,
        ...(req.tool && { tool: req.tool }),
        ...(req.args !== undefined && { args: req.args }),
      });
      if (hit)
        return {
          outcome: 'deny',
          via: 'floor',
          tier: req.toolTier,
          resource,
          reason: hit.reason,
          policyId: hit.rule,
          code: hit.rule,
        };
    }
    // SC6: a cloud metadata address, by any spelling or after DNS, is never reached, in any preset.
    if (netBlock)
      return {
        outcome: 'deny',
        via: 'floor',
        tier: req.toolTier,
        resource,
        reason: netBlock.reason,
        policyId: netBlock.rule,
        code: netBlock.rule,
      };
    // SC3a: a stored secret's value in a call that leaves this computer is never sent, in any preset.
    if (leavesComputer(req) && carriesKnownSecret({ resource: req.resource, args: req.args }))
      return {
        outcome: 'deny',
        via: 'floor',
        tier: req.toolTier,
        resource,
        reason:
          'It carries a key or token that NVX Ancile has stored, in a call to another place, so it was not sent. Use the connection in Settings that holds the key instead of putting it in a call',
        policyId: 'floor.known_secret',
        code: 'floor.known_secret',
      };
    // SC3a: the fixed harm floors that refuse (too many requests to one host, password guessing, too many recipients).
    if (harmHit?.verdict === 'block')
      return {
        outcome: 'deny',
        via: 'floor',
        tier: req.toolTier,
        resource,
        reason: harmHit.reason,
        policyId: harmHit.rule,
        code: harmHit.rule,
      };
    if (scope && resolved) {
      const s = checkToolCall(scope, { action: req.action, resource });
      if (!s.ok)
        return {
          outcome: 'deny',
          via: 'scope',
          tier: req.toolTier,
          resource,
          reason: s.reason,
          policyId: `scope.${s.field}`,
          code: s.code,
        };
    }
    // NW1: Off means off. NVX Ancile's own web tools in a thread follow the person's Web search setting for it
    // (its own value, its notebook's, else everywhere), the way the scope's limits do.
    const web = await webRefusal({ tool: req.tool, action: req.action, scope: req.scope });
    if (web)
      return {
        outcome: 'deny',
        via: 'scope',
        tier: req.toolTier,
        resource,
        reason: web.reason,
        policyId: 'scope.web_search',
        code: web.code,
      };
    // A private notebook sends nothing to a tool server away from this computer unless that server is allowed for it.
    if (deps.mcpPrivate && scope && keepsLocal(scope) && req.action.startsWith('mcp.')) {
      const server = req.action.split('.')[1] ?? '';
      const p = await deps.mcpPrivate.check(server, req.scope.notebookId).catch(
        () =>
          ({
            ok: false,
            code: 'privacy.mcp_remote',
            reason: 'NVX Ancile could not check this tool server against the private notebook’s settings',
          }) as const,
      );
      if (!p.ok)
        return {
          outcome: 'deny',
          via: 'scope',
          tier: req.toolTier,
          resource,
          reason: p.reason,
          policyId: 'privacy.mcp_remote',
          code: p.code,
        };
    }
    if (deps.mcpTools && req.action.startsWith('mcp.')) {
      const m = await deps.mcpTools.check(req.principal, req.action).catch(
        (): McpToolCheck => ({
          ok: false,
          code: 'mcp.tools_changed',
          reason: 'NVX Ancile could not check this MCP tool against the list you approved',
        }),
      );
      if (!m.ok)
        return {
          outcome: 'deny',
          via: 'mcp_changed',
          tier: req.toolTier,
          resource,
          reason: m.reason,
          policyId: m.code,
          code: m.code,
        };
    }
    return null;
  };
}
