/**
 * ------------------------------------------------------------------
 *  Title    |  The start of a drawing call, before its arguments are written
 *  Ref      |  GEN2 · docs/events.md (tool.call.started, tool.call.args)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A model that draws a surface spends most of its wait
 *           |  writing the call's arguments. The name of the tool
 *           |  arrives first, so the person can see the wireframe
 *           |  start the moment the call begins, not once it is
 *           |  complete.
 *  How      |  An adapter that streams a call's arguments (the AI SDK
 *           |  parts tool-input-start / -delta / -end) hands them to
 *           |  EarlyToolCalls. For a tool in EARLY_TOOLS it returns a
 *           |  `tool_start` chunk at once, then `tool_args` chunks:
 *           |  the first characters of the arguments so far, at most
 *           |  about five a second, none once they pass the cap. Any
 *           |  other tool returns nothing. No token and no request is
 *           |  spent: it only reads the stream already open.
 *  Note     |  A provider that does not stream arguments never calls
 *           |  this, and so never sends the early chunks. The
 *           |  complete `tool_call` follows either way and is the
 *           |  only one the run acts on.
 * ------------------------------------------------------------------
 */

import type { StreamChunk } from './types';

/** The tools whose calls start a wireframe: the surface tool, in the name the model sees. */
export const EARLY_TOOLS: ReadonlySet<string> = new Set(['surface_emit']);

/** Arguments are cut here: the skeleton needs only the kind, which a model writes first. */
export const EARLY_ARGS_CAP = 1200;

/** About five a second. */
export const EARLY_ARGS_MS = 200;

type Early = Extract<StreamChunk, { type: 'tool_start' | 'tool_args' }>;

interface Open {
  tool: string;
  text: string;
  sentAt: number;
  sent: boolean;
  /** What the last `tool_args` carried, so an unchanged text is never sent twice. */
  last: string;
}

/** For the offline model: the early chunks a streaming provider would send for a call it is about to make whole. */
export function earlyChunksOf(callId: string, tool: string, args: unknown): Early[] {
  const e = new EarlyToolCalls();
  return [...e.start(callId, tool), ...e.delta(callId, JSON.stringify(args ?? {}))];
}

export class EarlyToolCalls {
  private readonly open = new Map<string, Open>();

  constructor(
    /** The tool name as the caller knows it (the adapter maps a provider's shortened name back). */
    private readonly nameOf: (providerName: string) => string = (n) => n,
    private readonly now: () => number = Date.now,
  ) {}

  /** A call begins: a `tool_start` for a drawing tool, nothing for any other. */
  start(callId: string, providerName: string): Early[] {
    const tool = this.nameOf(providerName);
    if (!EARLY_TOOLS.has(tool)) return [];
    this.open.set(callId, { tool, text: '', sentAt: this.now(), sent: false, last: '' });
    return [{ type: 'tool_start', callId, tool }];
  }

  /** More of the arguments arrived: a `tool_args` when the throttle allows and there is something new. */
  delta(callId: string, text: string): Early[] {
    const o = this.open.get(callId);
    if (!o || o.last.length >= EARLY_ARGS_CAP) return [];
    o.text = (o.text + text).slice(0, EARLY_ARGS_CAP);
    const at = this.now();
    if (o.sent && at - o.sentAt < EARLY_ARGS_MS) return [];
    return this.send(callId, o, at);
  }

  /** The arguments are complete: forget the call (the whole `tool_call` follows). */
  end(callId: string): void {
    this.open.delete(callId);
  }

  private send(callId: string, o: Open, at: number): Early[] {
    const partial = o.text;
    if (partial === o.last) return [];
    o.sentAt = at;
    o.sent = true;
    o.last = partial;
    return [{ type: 'tool_args', callId, tool: o.tool, partial }];
  }
}
