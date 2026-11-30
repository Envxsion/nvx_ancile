/**
 * ------------------------------------------------------------------
 *  Title    |  Gate helpers that read a call's shell text
 *  Ref      |  DESIGN.md §5.3 · moved out of gate.ts (GH1g, DX6 ratchet)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  leavesComputer(): does the call send something to
 *           |  another computer (a web or tool-server call, or a shell
 *           |  command that uses the network)? shellCommand(): the
 *           |  command a shell call will run, as written.
 *  How      |  Pure functions of the request; no state.
 * ------------------------------------------------------------------
 */

import type { GateRequest } from './gate';

/** A call that sends something to another computer: a web or tool-server call, or a shell command that uses the network. */
const NETWORK_SHELL =
  /\b(curl|wget|iwr|invoke-webrequest|irm|invoke-restmethod|nc|ncat|netcat|scp|sftp|ftp|ssh|rsync)\b/i;
export function leavesComputer(req: Pick<GateRequest, 'action' | 'resource' | 'args'>): boolean {
  if (/^(http|web|mcp|github|email|slack|net)\./i.test(req.action)) return true;
  if (/^http:/i.test(req.resource)) return true;
  if (req.action === 'shell.exec' || /^shell:/i.test(req.resource))
    return NETWORK_SHELL.test(
      `${req.resource}\n${typeof req.args === 'string' ? req.args : JSON.stringify(req.args ?? '')}`,
    );
  return false;
}

/**
 * The command a shell call will run, as written: its `shell:` resource, or the engine's `command`
 * argument. Null when the call is not a shell call, or when the two disagree (then nothing is eased).
 */
export function shellCommand(req: Pick<GateRequest, 'action' | 'resource' | 'args'>): string | null {
  if (req.action !== 'shell.exec') return null;
  const a = req.args as { command?: unknown } | string | undefined;
  const fromArgs =
    typeof a === 'string'
      ? a
      : a && typeof a === 'object' && typeof a.command === 'string'
        ? a.command
        : null;
  const fromResource = /^shell:/i.test(req.resource) ? req.resource.slice(6) : null;
  if (fromArgs !== null && fromResource !== null && fromArgs.trim() !== fromResource.trim()) return null;
  return fromArgs ?? fromResource;
}
