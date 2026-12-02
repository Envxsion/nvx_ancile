/**
 * ------------------------------------------------------------------
 *  Title    |  Lab event mirror: text, reasoning and tool steps
 *  Ref      |  LF1 · moved out of event-mirror.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn what the engine streams (text, reasoning, a tool
 *           |  call and its result) into the run’s events and into
 *           |  the parts of the answer.
 *  How      |  PartMirror keeps no state of its own: each call is given
 *           |  the session’s record (Live). A tool result is
 *           |  clipped for the run’s log and previewed in a line,
 *           |  and a finished tool step is told to the shadow store.
 *  Note     |  event-mirror.ts owns the sessions and the permission
 *           |  bridge; this file only reads parts.
 * ------------------------------------------------------------------
 */

import { type Part, stepTitle } from '@nvx/contracts';
import type { RunEventLog } from '../runs/events';
import type { Live, MirrorDeps } from './mirror-types';
import { mapAsk } from './permission-map';

const MAX_RESULT = 4_000;

function clip(v: unknown): unknown {
  const s = typeof v === 'string' ? v : JSON.stringify(v ?? null);
  return s.length > MAX_RESULT ? `${s.slice(0, MAX_RESULT)}…` : v;
}

function preview(v: unknown): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v ?? null);
  return s.length > 280 ? `${s.slice(0, 280)}…` : s;
}

export class PartMirror {
  constructor(private readonly deps: Pick<MirrorDeps, 'events' | 'onStep'>) {}

  private emit(l: Live, e: Parameters<RunEventLog['append']>[1]) {
    return this.deps.events.append(l.turn.runId, e);
  }

  async onDelta(l: Live, partId: string, field: string, delta: string) {
    if (field !== 'text' || !delta) return;
    const s = l.parts.get(partId) ?? { kind: 'text' as const, text: '' };
    s.text += delta;
    l.parts.set(partId, s);
    if (s.kind !== 'tool')
      await this.emit(l, {
        type: s.kind === 'reasoning' ? 'reasoning.delta' : 'text.delta',
        message_id: l.turn.messageId,
        delta,
      });
  }

  async onPart(l: Live, part: Record<string, unknown>) {
    const id = part.id as string;
    const type = part.type as string;
    if (type === 'text' || type === 'reasoning') {
      const s = l.parts.get(id) ?? { kind: type, text: '' };
      s.kind = type;
      const full = (part.text as string | undefined) ?? '';
      if (full.length > s.text.length && full.startsWith(s.text)) {
        const delta = full.slice(s.text.length);
        s.text = full;
        l.parts.set(id, s);
        await this.emit(l, {
          type: type === 'reasoning' ? 'reasoning.delta' : 'text.delta',
          message_id: l.turn.messageId,
          delta,
        });
      } else {
        l.parts.set(id, s);
      }
      return;
    }
    if (type !== 'tool') return;
    const state = part.state as { status: string; input?: unknown; output?: unknown; error?: unknown };
    const tool = part.tool as string;
    const callId = part.callID as string;
    let s = l.parts.get(id);
    if (!s) {
      s = { kind: 'tool', text: '', call: { callId, tool, args: state.input ?? {} } };
      l.parts.set(id, s);
      const tier = mapAsk({ permission: tool, patterns: [], metadata: {} }, l.turn.place).tier;
      await this.emit(l, {
        type: 'tool.call',
        call_id: callId,
        tool,
        args_preview: state.input ?? {},
        tier,
        title: stepTitle(tool, state.input),
      });
    } else if (s.call && state.input !== undefined) s.call.args = state.input;
    if (!s.result && (state.status === 'completed' || state.status === 'error')) {
      const ok = state.status === 'completed';
      s.result = { ok, output: clip(ok ? state.output : state.error) };
      await this.emit(l, {
        type: 'tool.result',
        call_id: callId,
        ok,
        preview: preview(ok ? state.output : state.error),
      });
      await this.deps
        .onStep?.({
          runId: l.turn.runId,
          folder: l.turn.place.realDir,
          call: callId,
          tool,
          input: state.input ?? {},
        })
        .catch(() => undefined);
    }
  }

  partsOf(l: Live): Part[] {
    const out: Part[] = [];
    for (const s of l.parts.values()) {
      if (s.kind === 'text' && s.text) out.push({ type: 'text', text: s.text });
      else if (s.kind === 'reasoning' && s.text) out.push({ type: 'reasoning', text: s.text });
      else if (s.kind === 'tool' && s.call) {
        out.push({ type: 'tool_call', call_id: s.call.callId, tool: s.call.tool, args: s.call.args });
        if (s.result)
          out.push({ type: 'tool_result', call_id: s.call.callId, ok: s.result.ok, result: s.result.output });
      }
    }
    return out;
  }
}
