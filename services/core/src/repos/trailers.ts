/**
 * ------------------------------------------------------------------
 *  Title    |  Who made a commit
 *  Ref      |  DESIGN.md §17 · RP1a item 7 · authorship trailers
 *           |  (packages/contracts/src/authorship.ts)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A commit an agent makes through NVX Ancile names the
 *           |  agent, its run and its model in the commit message, so
 *           |  the history can say who made it. A person's own commit
 *           |  stays exactly as they wrote it.
 *  How      |  The same trailers memory uses (Ancile-Author, -Run,
 *           |  -Model). Any Ancile-* line already in an agent's message
 *           |  is removed first, so a model cannot name someone else.
 *           |  Reading is parseAuthorship over the commit's trailer
 *           |  block; a commit with none reads as null, never guessed.
 *  Note     |  Ids only, never content. A trailer is shown, never
 *           |  trusted for permission.
 * ------------------------------------------------------------------
 */

import { type Authorship, authorshipTrailers, parseAuthorship } from '@nvx/contracts';

const TRAILER_LINE = /^Ancile-[A-Za-z-]+: .*$/;

/** A commit message without its Ancile trailers, and without the blank lines they leave behind. */
export function messageWithoutTrailers(message: string): string {
  const lines = message
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => !TRAILER_LINE.test(l));
  while (lines.length && lines[lines.length - 1]?.trim() === '') lines.pop();
  return lines.join('\n');
}

/** The agent making a commit through a tool: the run it belongs to, and the model when it is known. */
export interface CommitWho {
  run: string | null;
  model: string | null;
}

/** The trailer lines for an agent's commit. An author that is not an id falls back to `agent:tool`. */
export function agentTrailers(who: CommitWho): Record<string, string> {
  const named = authorshipTrailers({ run: who.run, author: `agent:${who.run ?? 'tool'}`, model: who.model });
  return named['Ancile-Author']
    ? named
    : authorshipTrailers({ run: who.run, author: 'agent:tool', model: who.model });
}

/** A message with the trailers appended after a blank line, and any Ancile-* line the sender wrote taken out. */
export function withTrailers(message: string, trailers: Record<string, string>): string {
  const body = messageWithoutTrailers(message);
  const lines = Object.entries(trailers).map(([k, v]) => `${k}: ${v}`);
  return lines.length ? `${body}\n\n${lines.join('\n')}\n` : body;
}

/** What a commit's trailer block says about who made it; null when it says nothing usable. */
export function authorshipOfTrailers(block: string): Authorship | null {
  return block.trim() ? parseAuthorship(block) : null;
}
