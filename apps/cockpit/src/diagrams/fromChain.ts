/**
 * ------------------------------------------------------------------
 *  Title    |  A run's model chain as a diagram
 *  Ref      |  roadmap DI1 item 6 · no model call
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The models one answer went through (each that could
 *           |  not answer, then the one that did) as a diagram spec,
 *           |  by plain code from the receipt's own record, so the
 *           |  one viewer draws it and no model is asked.
 *  How      |  chainToDiagram: your message, then each attempt in
 *           |  order with why it failed on the line to the next (a
 *           |  `fallback` link), then the model that answered.
 *  Note     |  Kept apart from the flow adapter so a receipt does
 *           |  not load the flow editor's tables to draw a chain.
 * ------------------------------------------------------------------
 */

import { DIAGRAM_LIMITS, type DiagramSpec, plainLine } from '@nvx/contracts';

/** At most `max` characters of one plain line, ending in an ellipsis when it was cut. */
export const clip = (s: string, max: number): string => {
  const chars = Array.from(plainLine(s));
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
};

/** Why a model could not answer, in a few words, for the line from it to the next. */
const REASON: Record<string, string> = {
  rate_limited: 'rate limited',
  timeout: 'timed out',
  server_error: 'server error',
  network: 'lost connection',
  no_key: 'no key',
  unavailable: 'unavailable',
};

export interface ChainInput {
  /** The models that could not answer, in the order they were tried, each with why. */
  attempts: readonly { name: string; reason: string }[];
  /** The model that did answer. */
  answeredBy: string;
}

/** The models one answer went through: each that failed, then the one that answered. */
export function chainToDiagram(i: ChainInput): DiagramSpec {
  const nodes: DiagramSpec['nodes'] = [{ id: 'ask', label: 'Your message', kind: 'actor' }];
  const links: DiagramSpec['links'] = [];
  let prev = 'ask';
  let why: string | undefined;
  const join = (to: string) =>
    links.push(
      prev === 'ask'
        ? { from: prev, to, kind: 'flow' }
        : { from: prev, to, kind: 'fallback', ...(why && { label: clip(why, DIAGRAM_LIMITS.linkLabel) }) },
    );
  for (const [n, a] of i.attempts.slice(0, 20).entries()) {
    const id = `try${n + 1}`;
    nodes.push({
      id,
      label: clip(a.name, DIAGRAM_LIMITS.nodeLabel),
      kind: 'service',
      detail: `Could not answer: ${REASON[a.reason] ?? clip(a.reason, 40)}.`,
    });
    join(id);
    prev = id;
    why = REASON[a.reason] ?? clip(a.reason, 30);
  }
  nodes.push({
    id: 'answer',
    label: clip(i.answeredBy, DIAGRAM_LIMITS.nodeLabel),
    kind: 'service',
    detail: 'The model that answered.',
  });
  join('answer');
  return { title: 'Models tried for this answer', direction: 'right', nodes, links, groups: [] };
}
