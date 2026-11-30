/**
 * ------------------------------------------------------------------
 *  Title    |  Hosted tools, as the lab sees them
 *  Ref      |  DESIGN.md §5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The MCP servers Core connects to are offered to the lab
 *           |  as one server, "ancile" (lab/mcp-server.ts). This file
 *           |  is what the endpoint and the permission bridge share:
 *           |  which tools are hosted, the name the engine gives each
 *           |  one, and the one-call passes a person's approval leaves.
 *  How      |  The engine names an MCP tool "<server>_<tool>", so a
 *           |  hosted "github__create_issue" asks as
 *           |  "ancile_github__create_issue". The bridge checks that
 *           |  ask on the hosted tool's own action and resource. When
 *           |  a person approves it once, the bridge leaves a pass, and
 *           |  the endpoint spends it on the call that follows: the
 *           |  endpoint still runs the gate first, and a deny always
 *           |  wins over a pass.
 *  Note     |  The lab's engine ask carries no arguments and no call
 *           |  id Core can match, so its pass is for "this tool, once,
 *           |  in the next two minutes", not for one exact call. A
 *           |  Claude Code session does tell Core the arguments it
 *           |  asked about, so its pass is bound to them (an argsHash):
 *           |  the call that follows spends it only if its arguments
 *           |  hash the same, and a bound pass is never spent by a
 *           |  caller that gives no arguments.
 * ------------------------------------------------------------------
 */

import type { ToolRegistry, ToolSpec } from '../tools/registry';

/** The key of Core's server in the lab's `mcp` config. */
export const LAB_MCP_SERVER = 'ancile';
/** What the engine puts before each of that server's tools. */
export const LAB_MCP_PREFIX = `${LAB_MCP_SERVER}_`;

/** Is this tool offered to engines over Ancile's MCP server? A tool from an MCP server Core hosts, or one that asks to be (CD1a). */
const isHosted = (t: ToolSpec): boolean => t.source.kind === 'mcp' || t.offerToEngines === true;

/** Tools that came from an MCP server Core hosts, and the built-ins that ask to be offered (the code tools). */
export function hostedTools(registry: Pick<ToolRegistry, 'list'>): ToolSpec[] {
  return registry.list().filter(isHosted);
}

/** The hosted tool behind a name, or undefined for a built-in or unknown name. */
export function hostedTool(registry: Pick<ToolRegistry, 'get'>, name: string): ToolSpec | undefined {
  const t = registry.get(name);
  return t && isHosted(t) ? t : undefined;
}

/** The hosted tool behind an engine permission name like "ancile_github__create_issue". */
export function hostedToolForAsk(
  registry: Pick<ToolRegistry, 'get'>,
  permission: string,
): ToolSpec | undefined {
  if (!permission.startsWith(LAB_MCP_PREFIX)) return undefined;
  return hostedTool(registry, permission.slice(LAB_MCP_PREFIX.length));
}

export const PASS_TTL_MS = 2 * 60_000;

interface Pass {
  until: number;
  /** The arguments the approval was for (argsHash.ts); absent: any call of the tool may spend it (the lab). */
  argsHash: string | null;
}

/** One-call passes left by a person's "approve once". In memory: a restart drops them. */
export class LabPasses {
  private readonly passes = new Map<string, Pass[]>();

  constructor(private readonly ttlMs = PASS_TTL_MS) {}

  grant(tool: string, opts: { argsHash?: string; now?: number } = {}): void {
    const now = opts.now ?? Date.now();
    const live = (this.passes.get(tool) ?? []).filter((p) => p.until > now);
    live.push({ until: now + this.ttlMs, argsHash: opts.argsHash ?? null });
    this.passes.set(tool, live);
  }

  /**
   * Spend one pass for this tool; false when there is none left. A pass bound to arguments is spent only on
   * a call with the same arguments (`argsHash`).
   */
  take(tool: string, opts: { argsHash?: string; now?: number } = {}): boolean {
    const now = opts.now ?? Date.now();
    const live = (this.passes.get(tool) ?? []).filter((p) => p.until > now);
    const at = live.findIndex((p) => p.argsHash === null || p.argsHash === opts.argsHash);
    const ok = at >= 0;
    if (ok) live.splice(at, 1);
    if (live.length) this.passes.set(tool, live);
    else this.passes.delete(tool);
    return ok;
  }
}
