/**
 * ------------------------------------------------------------------
 *  Title    |  Words of a turn: two refusals and a title
 *  Ref      |  HD1 · docs/errors.md (run.approved_unrun, compute.node_stopped)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The small pure pieces the conductor (pipeline.ts) says
 *           |  aloud: a run that ended with an approved call unrun, a
 *           |  GPU node that is stopped, and a thread's title taken
 *           |  from its first message.
 *  How      |  Moved out of pipeline.ts unchanged (it is at its line
 *           |  limit); pipeline.ts still exports all four, so nothing
 *           |  that imports them from there changes.
 * ------------------------------------------------------------------
 */

import { AncileError, type Part } from '@nvx/contracts';
import { textOf } from '../threads/repo';

/** HD1: the run reached its end with a call a person approved never run. It fails, and says which. */
export function approvedLeftUnrun(runId: string, tools: string[]): AncileError {
  return new AncileError({
    code: 'run.approved_unrun',
    title: 'Something you approved was not run',
    hint: `The run ended before ${[...new Set(tools)].join(', ')} ran. Nothing was run in its place. Ask again if it is still needed.`,
    status: 409,
    errorClass: 'permanent',
    context: { run_id: runId, count: tools.length },
  });
}

/** A turn for a GPU node's model that no route can answer while the node is stopped. */
export function nodeStopped(modelId: string): AncileError {
  return new AncileError({
    code: 'compute.node_stopped',
    title: 'Your GPU node is stopped',
    hint: `Start node to wake it (usually a minute or two), then try again. It serves ${modelId.replace(/^node\//, '')}.`,
    status: 409,
    errorClass: 'permanent',
    context: { model_id: modelId },
  });
}

/** One line of markdown as plain text: '## **Plan** for [Q3](x)' → 'Plan for Q3'. */
export function plainLine(l: string): string {
  return l
    .replace(/^\s*```.*$/, '')
    .replace(/^\s*[-*_]{3,}\s*$/, '')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`|\*|_)(\S(?:.*?\S)?)\1/g, '$2')
    .trim();
}

/** The first line of the user's message that says something, as a thread title. */
export function titleFrom(parts: Part[]): string {
  const line =
    textOf(parts)
      .replace(/^\/\w+\s*/, '')
      .split('\n')
      .map(plainLine)
      .find(Boolean) ?? '';
  const t = line.replace(/\s+/g, ' ').trim();
  if (!t) return 'New thread';
  return t.length > 60 ? `${t.slice(0, 57).trimEnd()}…` : t;
}
