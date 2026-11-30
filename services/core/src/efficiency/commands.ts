/**
 * ------------------------------------------------------------------
 *  Title    |  The commands a turn ran, as sightings of project facts
 *  Ref      |  RF1b · efficiency/facts.ts · terminal/agent/tools.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read a finished turn's parts and list each command it
 *           |  ran with whether it held (exit code 0) or failed, and
 *           |  the files the turn wrote, so the fact ledger can count
 *           |  them.
 *  How      |  terminal_run and test_run calls paired with their
 *           |  results by call id. A command still running (no exit
 *           |  code), a declined call and a test_run without an
 *           |  explicit command give no sighting.
 *  Note     |  Pure.
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';

export interface CommandSighting {
  command: string;
  ok: boolean;
  files: string[];
}

export function commandsRun(parts: readonly Part[]): CommandSighting[] {
  const calls = new Map<string, { tool: string; args: Record<string, unknown> }>();
  const files: string[] = [];
  for (const p of parts)
    if (p.type === 'tool_call') {
      const args = (p.args && typeof p.args === 'object' ? p.args : {}) as Record<string, unknown>;
      calls.set(p.call_id, { tool: p.tool, args });
      if (p.tool === 'fs_write' && typeof args.path === 'string') files.push(args.path);
    }
  const out: CommandSighting[] = [];
  for (const p of parts) {
    if (p.type !== 'tool_result' || p.declined_reason) continue;
    const c = calls.get(p.call_id);
    if (!c || (c.tool !== 'terminal_run' && c.tool !== 'test_run')) continue;
    const command = typeof c.args.command === 'string' ? c.args.command : '';
    const code = (p.result as { exit_code?: unknown } | null)?.exit_code;
    if (!command || typeof code !== 'number') continue;
    out.push({ command, ok: code === 0, files: [...new Set(files)] });
  }
  return out;
}
