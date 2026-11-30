/**
 * ------------------------------------------------------------------
 *  Title    |  The floor on environment names for MCP servers
 *  Ref      |  EH1e · docs/errors.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A server's settings may not set PATH, LD_PRELOAD,
 *           |  DYLD_*, NODE_OPTIONS and the family around them: they
 *           |  change which program runs or what it loads. No switch
 *           |  turns this off.
 *  How      |  The list is in @nvx/contracts (mcp-env.ts). This file is
 *           |  the check Core makes where a server is saved (service.ts)
 *           |  and where its environment is built (manager.ts), so a
 *           |  config/mcp.yaml server, a copy from another app and a
 *           |  server added by hand are all held to it.
 * ------------------------------------------------------------------
 */

import { AncileError, hijackReason, isHijackingEnvName } from '@nvx/contracts';

/** The names in `names` that the floor refuses, in the order given. */
export function refusedEnvNames(names: Iterable<string>): string[] {
  const out: string[] = [];
  for (const n of names) if (isHijackingEnvName(n) && !out.includes(n)) out.push(n);
  return out;
}

export const envNameRefused = (name: string) =>
  new AncileError({
    code: 'mcp.env_name_refused',
    title: `${name} cannot be set for an MCP server`,
    hint: `${hijackReason(name)} Take it out of the server's settings; the server runs with a safe default.`,
    status: 400,
    errorClass: 'permanent',
    context: { name },
  });

/** Throws for the first refused name. */
export function assertEnvNames(names: Iterable<string>): void {
  const [first] = refusedEnvNames(names);
  if (first) throw envNameRefused(first);
}
