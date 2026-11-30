/**
 * ------------------------------------------------------------------
 *  Title    |  Where A2UI comes in from: an MCP result, an A2A part
 *  Ref      |  roadmap XP7 · spec DI3 §1.3, §12.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Find A2UI 1.0 messages in what an MCP server's tool
 *           |  returned, or in an A2A agent's message parts, so they
 *           |  can be drawn in the thread in place of their raw JSON.
 *           |  Nothing here draws or runs anything: it only finds,
 *           |  and says nothing about a result that is not A2UI.
 *  How      |  a2uiFromResult(result) reads, in order: a marker the
 *           |  MCP manager leaves where an embedded resource of the
 *           |  A2UI MIME type (application/json+a2ui) would have been
 *           |  flattened to text; structured content that is an A2UI
 *           |  message, a list of them or { messages }; and a string
 *           |  that is such JSON. a2uiMarker(res, text) is the one
 *           |  call the MCP manager makes where the result is read
 *           |  (an embedded resource carries its text in the content
 *           |  list, which the manager flattens). a2uiFromA2aParts
 *           |  reads A2A message parts: a data part whose metadata
 *           |  names the A2UI MIME type, or whose data is A2UI.
 *  Note     |  TODO(phase-6): an MCP Apps result that points at a
 *           |  `ui://` resource (`_meta.ui.resourceUri`) needs the
 *           |  client's resources/read; only a resource embedded in
 *           |  the result is read today. Core has no A2A client yet:
 *           |  a2uiFromA2aParts is ready for the one that arrives
 *           |  (extension catalogues are Pro, XP7b).
 * ------------------------------------------------------------------
 */

import { A2UI_IN_LIMITS, type A2uiMessage, parseA2uiMessages } from '@nvx/contracts';

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** What the MCP manager hands on in place of a result whose A2UI would otherwise be flattened to `[resource ...]`. */
export interface A2uiMarker {
  __a2ui: true;
  messages: A2uiMessage[];
  /** The text the result had without the resource. */
  text: string;
}

const isMarker = (v: unknown): v is A2uiMarker => isObj(v) && v.__a2ui === true && Array.isArray(v.messages);

const isA2uiMime = (m: unknown): boolean => typeof m === 'string' && m.toLowerCase().includes('a2ui');

/** Read a value that may be A2UI (not yet parsed, or parsed): the messages, or null. */
function read(v: unknown): A2uiMessage[] | null {
  const p = parseA2uiMessages(v);
  return p.ok ? p.messages : null;
}

/**
 * For the MCP manager, at the one place a tool's result is read: an embedded resource of the A2UI MIME type is the
 * only form that is lost when the content list is flattened to text. Null when there is none (the result is then
 * read as it always was).
 */
export function a2uiMarker(res: unknown, text: string): A2uiMarker | null {
  const body = isObj(res) ? res.content : undefined;
  const content = Array.isArray(body) ? body : [];
  const messages: A2uiMessage[] = [];
  for (const c of content.slice(0, 20)) {
    if (!isObj(c) || c.type !== 'resource' || !isObj(c.resource)) continue;
    const r = c.resource;
    if (!isA2uiMime(r.mimeType) || typeof r.text !== 'string' || r.text.length > A2UI_IN_LIMITS.bytes)
      continue;
    const m = read(r.text);
    if (m) messages.push(...m);
  }
  return messages.length ? { __a2ui: true, messages, text } : null;
}

/** The A2UI messages in a tool's result, if it carries any. Cheap on a result that does not (no parse unless it looks right). */
export function a2uiFromResult(result: unknown): A2uiMessage[] | null {
  if (isMarker(result)) return result.messages;
  if (typeof result === 'string') {
    const t = result.trimStart();
    if (t.length > A2UI_IN_LIMITS.bytes || !(t.startsWith('{') || t.startsWith('['))) return null;
    if (!t.includes('createSurface')) return null;
    return read(t);
  }
  if (Array.isArray(result) || isObj(result)) {
    // A value already parsed (structured content): only look if it names a surface being made.
    const peek = Array.isArray(result) ? result[0] : result;
    const looks = isObj(peek) && (peek.createSurface !== undefined || Array.isArray(peek.messages));
    return looks ? read(result) : null;
  }
  return null;
}

/** An A2A message's parts: A2UI in a data part (named by its MIME type, or plainly A2UI), as the spec's A2A binding carries it. */
export function a2uiFromA2aParts(parts: unknown): A2uiMessage[] | null {
  if (!Array.isArray(parts)) return null;
  const out: A2uiMessage[] = [];
  for (const part of parts.slice(0, 50)) {
    if (!isObj(part)) continue;
    const meta = isObj(part.metadata) ? part.metadata : {};
    const data = part.data ?? (part.kind === 'data' ? part.value : undefined);
    if (data === undefined) continue;
    const named = isA2uiMime(meta.mimeType) || isA2uiMime(meta['mime-type']) || isA2uiMime(part.mimeType);
    const m = named || (isObj(data) && data.version === '1.0') || Array.isArray(data) ? read(data) : null;
    if (m) out.push(...m);
  }
  return out.length ? out : null;
}
