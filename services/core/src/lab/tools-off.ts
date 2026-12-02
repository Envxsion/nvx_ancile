/**
 * ------------------------------------------------------------------
 *  Title    |  Engine tools that are switched off
 *  Ref      |  AE1 (engine) · vendor/opencode session/prompt.ts (tools)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The engine's prompt call takes a `tools` map. A `false`
 *           |  hides that tool for the session and every subagent of it.
 *           |  A `true` is not "on": the engine turns it into an allow
 *           |  rule, which skips the question Core's permission bridge
 *           |  answers. So this map may hold `false` and nothing else.
 *  How      |  `toolsOff(...names)` is the only way the lab builds one,
 *           |  and its type (`false` values only) and its code make a
 *           |  `true` impossible to build. `assertOnlyOff` checks a map
 *           |  again at the point it is sent.
 *  Note     |  `task` is off because a subagent's own permission asks go
 *           |  to a session the bridge does not follow, so they would
 *           |  wait until the run's deadline. TODO(phase-6): AE1 runs
 *           |  subagents on Core's own loop, and then this goes.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

/** Tool names and `false`: never `true`. */
export type ToolsOff = Readonly<Record<string, false>>;

/** A map that hides each named tool. There is no way to ask this for anything but `false`. */
export function toolsOff(...names: readonly string[]): ToolsOff {
  const out: Record<string, false> = {};
  for (const name of names) out[name] = false;
  return Object.freeze(out);
}

/** The tools the lab's engine is never offered: its subagent tool, until subagents run on Core's loop. */
export const LAB_TOOLS_OFF: ToolsOff = toolsOff('task');

/**
 * Refuse a tools map that holds anything but `false`. The type already says so; this is for a map that
 * came from somewhere the type could not follow (a cast, a spread of untyped data).
 */
export function assertOnlyOff(tools: Readonly<Record<string, unknown>>): ToolsOff {
  for (const [name, value] of Object.entries(tools))
    if (value !== false)
      throw new AncileError({
        code: 'lab.tool_switch_on',
        title: 'The lab was about to switch a tool on',
        hint: 'Core only ever hides engine tools; it does not switch them on. Report this as a bug. Nothing was sent to the lab.',
        status: 500,
        errorClass: 'permanent',
        context: { tool: name },
      });
  return tools as ToolsOff;
}
