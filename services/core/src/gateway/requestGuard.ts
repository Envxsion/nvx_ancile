/**
 * ------------------------------------------------------------------
 *  Title    |  The model request, guarded
 *  Ref      |  docs/redteam.md (RT-11, RT-12) · SC3 item 4 · GR6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The last thing that touches a request before a provider
 *           |  client sees it: every stored secret, every key shape and
 *           |  every private-key block is taken out of the system prompt
 *           |  and the messages (the person's own words, tool results,
 *           |  tool-call arguments). The person is told once per run.
 *  How      |  guardRequest() returns the same request when nothing was
 *           |  found (no copy, no change to the cached start) and a
 *           |  scrubbed copy otherwise. Reasoning blocks are left as they
 *           |  are: a provider signs them, and a changed one is rejected.
 *  Note     |  A provider's own key is attached by its client after this,
 *           |  so it is never in the request this guards.
 * ------------------------------------------------------------------
 */

import { scrub, scrubDeep } from '../permissions/secretGuard';
import type { ModelMessage, ModelRequest } from './types';

/** What the agent is told when something was masked in its context. */
export const SECRET_AGENT_NOTE =
  'Note: this conversation holds a secret (a key, token or password). It is masked as "…" in what you can see. Tell the person you are handling a secret, do not try to guess or rebuild the hidden value, and do not write it into files, messages or requests.';

export function guardRequest(req: ModelRequest): { req: ModelRequest; hit: boolean } {
  let hit = false;
  const text = (s: string): string => {
    const r = scrub(s);
    if (r.hit) hit = true;
    return r.text;
  };
  const message = (m: ModelMessage): ModelMessage => {
    const content = typeof m.content === 'string' ? text(m.content) : m.content;
    const out: ModelMessage = { ...m, content };
    if (m.parts) {
      out.parts = m.parts.map((p) => {
        if (p.type === 'reasoning') return p;
        const r = scrubDeep(p);
        if (r.hit) hit = true;
        return r.value;
      });
    }
    if (typeof m.sent === 'string') out.sent = text(m.sent);
    return out;
  };
  const messages = req.messages.map(message);
  const next: ModelRequest = { ...req, messages };
  if (req.system !== undefined) next.system = text(req.system);
  if (req.systemBlocks) next.systemBlocks = [text(req.systemBlocks[0]), text(req.systemBlocks[1])];
  if (!hit) return { req, hit };
  // QF15a: tell the agent, so it can say it is handling a secret instead of guessing at the "…". The volatile
  // block (or the plain system text) carries it, so the cached stable block is not disturbed.
  if (next.systemBlocks)
    next.systemBlocks = [
      next.systemBlocks[0],
      `${next.systemBlocks[1]}

${SECRET_AGENT_NOTE}`,
    ];
  else
    next.system = next.system
      ? `${next.system}

${SECRET_AGENT_NOTE}`
      : SECRET_AGENT_NOTE;
  return { req: next, hit };
}
