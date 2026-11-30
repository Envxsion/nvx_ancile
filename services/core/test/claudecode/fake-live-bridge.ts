/**
 * The fake bridge the live-session tests drive Claude Code through: records every open, send,
 * reply, control and close; a `script` answers each send with the messages a session would push.
 * `textAnswer` is the plain script: init, a streamed text answer, and a result. Moved out of
 * live.test.ts (DX6: that file may only shrink) so other test files can open sessions the same way.
 */
import type {
  LiveBridge,
  LiveControlOp,
  LiveEvent,
  LiveOpenParams,
  LivePermissionReply,
} from '../../src/claudecode/bridge-protocol';

export type Script = (
  b: FakeBridge,
  handle: string,
  text: string,
  uuid: string | undefined,
) => Promise<void> | void;

export class FakeBridge implements LiveBridge {
  opened: LiveOpenParams[] = [];
  closed: string[] = [];
  sent: { handle: string; text: string; uuid?: string }[] = [];
  replies: { handle: string; request_id: string; r: LivePermissionReply }[] = [];
  controls: { handle: string; op: LiveControlOp; args?: Record<string, unknown> }[] = [];
  interrupted: string[] = [];
  script: Script = () => undefined;
  controlAnswers: Partial<Record<LiveControlOp, unknown>> = {};
  private listeners = new Set<(e: LiveEvent) => void>();
  private n = 0;
  keepAlive: () => boolean = () => false;

  async open(p: LiveOpenParams) {
    this.opened.push(p);
    return { handle: `h${++this.n}` };
  }
  async send(handle: string, text: string, opts: { uuid?: string } = {}) {
    this.sent.push({ handle, text, ...(opts.uuid && { uuid: opts.uuid }) });
    setTimeout(() => void this.script(this, handle, text, opts.uuid), 0);
  }
  async interrupt(handle: string) {
    this.interrupted.push(handle);
    this.push({
      event: 'session.message',
      data: { handle, message: { type: 'result', subtype: 'error_during_execution', is_error: true } },
    });
  }
  async control<T>(handle: string, op: LiveControlOp, args?: Record<string, unknown>) {
    this.controls.push({ handle, op, ...(args && { args }) });
    return (this.controlAnswers[op] ?? { ok: true }) as T;
  }
  async close(handle: string) {
    this.closed.push(handle);
  }
  async reply(handle: string, requestId: string, r: LivePermissionReply) {
    this.replies.push({ handle, request_id: requestId, r });
  }
  onEvent(fn: (e: LiveEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  setKeepAlive(fn: () => boolean) {
    this.keepAlive = fn;
  }
  push(e: LiveEvent) {
    for (const fn of this.listeners) fn(e);
  }
  msg(handle: string, message: Record<string, unknown>) {
    this.push({ event: 'session.message', data: { handle, message } });
  }
  ask(handle: string, id: string, tool: string, input: unknown, toolUseId: string) {
    this.push({
      event: 'session.permission',
      data: { handle, request_id: id, tool_name: tool, input, tool_use_id: toolUseId, via: 'hook' },
    });
  }
}

export const textAnswer =
  (sessionId: string, uuid: string, text: string, cost = 0.02): Script =>
  (b, h) => {
    b.msg(h, {
      type: 'system',
      subtype: 'init',
      session_id: sessionId,
      model: 'claude-opus-5-5',
      permissionMode: 'default',
    });
    b.msg(h, {
      type: 'stream_event',
      parent_tool_use_id: null,
      session_id: sessionId,
      event: { type: 'message_start', message: { id: `api-${uuid}`, model: 'claude-opus-5-5' } },
    });
    b.msg(h, {
      type: 'stream_event',
      parent_tool_use_id: null,
      event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    });
    const half = Math.ceil(text.length / 2);
    for (const piece of [text.slice(0, half), text.slice(half)])
      b.msg(h, {
        type: 'stream_event',
        parent_tool_use_id: null,
        event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } },
      });
    b.msg(h, {
      type: 'assistant',
      uuid,
      session_id: sessionId,
      parent_tool_use_id: null,
      message: {
        id: `api-${uuid}`,
        role: 'assistant',
        model: 'claude-opus-5-5',
        content: [{ type: 'text', text }],
        usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 100 },
      },
    });
    b.msg(h, {
      type: 'result',
      subtype: 'success',
      is_error: false,
      total_cost_usd: cost,
      session_id: sessionId,
    });
  };
