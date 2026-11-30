/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the short agent loop behind Enter on Answer
 *  Ref      |  K5 · design note: adaptive bar · DESIGN §13.11
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let the model that answers in the bar look things up
 *           |  before it answers, a few times at most, and show each
 *           |  look-up as one quiet line while it runs. The model, not a
 *           |  phrase list, decides whether a question is about the
 *           |  weather, a stock, NVX Ancile, the workspace or the web.
 *  How      |  Up to MAX_ROUNDS rounds of: ask the model (tools offered)
 *           |  -> run the tool calls it made (in parallel; a repeated
 *           |  call is answered from the first) -> give the results
 *           |  back. The last round offers only the card tool, so it
 *           |  must write its words. All of it ends at the wall-clock
 *           |  budget or when the person cancels. Words the model
 *           |  writes before a tool call are held a moment and dropped
 *           |  when a call follows (a short "let me check" is not part
 *           |  of the answer); a long text is the answer and streams.
 *           |  A lookup draws its own cards (the same views the free
 *           |  preview row draws); `surface_emit` cards are checked and
 *           |  stored as before, at most three. Sources a tool found are
 *           |  numbered after the first ones and sent as `citations`.
 *  Note     |  The loop knows no tool by name except the card tool: the
 *           |  toolbox (toolbox.ts) runs and gates them. A refusal or a
 *           |  miss is a tool result the model answers around.
 * ------------------------------------------------------------------
 */

import type { KeystoneAnswerEvent, KeystoneCitation, ModelConfig, Part, Surface } from '@nvx/contracts';
import { boxOfKind } from '@nvx/contracts';
import type { Gateway } from '../gateway/gateway';
import type { ModelMessage, ServerToolsRequest, ToolDef } from '../gateway/types';
import { priceOf } from '../gateway/usage';
import { log } from '../obs/logger';
import { nativeBarEvents } from './native';
import type { BarEmit } from './surfaceAnswer';
import { type BarCtx, isDataTool, type KeystoneToolbox, type ToolOutcome } from './toolbox';
import type { ViewOpened, ViewSaid } from './views';

export const MAX_ROUNDS = 4;
/** After this long no more tool rounds start: the model is asked to write. */
export const TOOLS_BUDGET_MS = 30_000;
/** Words before a call are held up to this many characters; longer is the answer, and streams. */
const HOLD_CHARS = 160;
/** Cards the model may add, besides the ones a lookup draws. */
export const MAX_CARDS = 3;
const RESULT_KEEP = 6000;

export interface AgentIn {
  gateway: Pick<Gateway, 'stream'>;
  chain: ModelConfig[];
  system: string;
  user: string;
  /** The data tools, then the card tool. */
  tools: ToolDef[];
  cardTool: string;
  maxOutput: number;
  stop: AbortSignal;
  toolbox: KeystoneToolbox;
  ctx: BarCtx;
  /** NW1: the model's own provider searches the web (webPlan); sent with each request. */
  serverTools?: ServerToolsRequest;
  /** A card the model asked for: gate, check, store (surfaceAnswer.ts `fromModel`). */
  emit(call: { tool: string; args: unknown; callId: string }, tainted: boolean): Promise<BarEmit>;
  /** The lookup's own views, made and stored. */
  draw(d: NonNullable<ToolOutcome['draw']>): Promise<ViewOpened | ViewSaid | null>;
  /** The line under a model's card. */
  cardLine(outside: boolean): string | undefined;
}

/** What the loop leaves behind for the caller: the totals, and what "Open as a thread" carries. */
export interface AgentOut {
  text: string;
  by: string;
  input: number;
  output: number;
  cost: number | null;
  /** A card was drawn (by a lookup or by the model). */
  drew: boolean;
  outside: boolean;
  guide: { title: string; section?: string | undefined }[];
  citations: KeystoneCitation[];
  surfaceIds: string[];
  steps: { callId: string; tool: string; args: unknown; ok: boolean; result: unknown }[];
}

export const newOut = (by: string): AgentOut => ({
  text: '',
  by,
  input: 0,
  output: 0,
  cost: null,
  drew: false,
  outside: false,
  guide: [],
  citations: [],
  surfaceIds: [],
  steps: [],
});

const kept = (v: unknown): unknown => {
  try {
    const s = JSON.stringify(v) ?? 'null';
    return s.length > RESULT_KEEP ? `${s.slice(0, RESULT_KEEP)}…` : v;
  } catch {
    return String(v).slice(0, RESULT_KEEP);
  }
};

export async function* agentLoop(a: AgentIn, out: AgentOut): AsyncGenerator<KeystoneAnswerEvent> {
  const messages: ModelMessage[] = [{ role: 'user', content: a.user }];
  const began = Date.now();
  const same = new Map<string, Promise<ToolOutcome>>();
  let cards = 0;
  // 26 Nov: a card the checker refused ended the answer without one (Westeros, "Nothing in this card could be drawn").
  // The model is shown why and may send it again once, fixed, with no more words.
  let repair = false;
  let shown = 0;
  let building: string | undefined;

  /** A surface onto the stream: the first plain, the rest beside it. */
  const open = (surface: Surface, line?: string): KeystoneAnswerEvent[] => {
    const first = shown === 0;
    shown += 1;
    out.drew = true;
    out.surfaceIds.push(surface.id);
    return [
      {
        type: 'surface_open',
        surface,
        size: boxOfKind(surface.kind),
        rung: 3,
        ...(first ? (line ? { line } : {}) : { also: true }),
      },
      { type: 'surface_done', surface_id: surface.id },
    ];
  };

  for (let round = 0; ; round++) {
    const withTools = round < MAX_ROUNDS && Date.now() - began < TOOLS_BUDGET_MS;
    const tools = withTools && !repair ? a.tools : a.tools.filter((t) => t.name === a.cardTool);
    let drawnHere = 0;
    const calls: { callId: string; tool: string; args: unknown; meta?: Record<string, unknown> }[] = [];
    const runs = new Map<string, Promise<ToolOutcome>>();
    const cardResults = new Map<string, { ok: boolean; result: unknown }>();
    let held = '';
    let live = false;
    let sawCall = false;
    let roundText = '';

    // 29 Nov: the repair round is optional. If its request fails, the words already given are the answer, never an
    // error (before the repair round existed a refused card simply ended the answer).
    try {
      for await (const ev of a.gateway.stream(
        a.chain,
        {
          system: a.system,
          messages,
          temperature: 0.2,
          maxOutputTokens: a.maxOutput,
          ...(tools.length && { tools }),
          ...(a.serverTools && { serverTools: a.serverTools }),
        },
        a.stop,
        { purpose: 'keystone' },
      )) {
        if (ev.type === 'model') out.by = ev.modelId;
        if (ev.type !== 'chunk') continue;
        const c = ev.chunk;
        if (c.type === 'text' && repair) {
          // The words were given before the card was refused; the repair round sends only the card.
          roundText += c.delta;
        } else if (c.type === 'text') {
          roundText += c.delta;
          if (live) {
            out.text += c.delta;
            yield { type: 'delta', text: c.delta };
          } else {
            held += c.delta;
            if (!sawCall && held.length > HOLD_CHARS) {
              live = true;
              out.text += held;
              yield { type: 'delta', text: held };
              held = '';
            }
          }
        } else if (c.type === 'tool_start' || c.type === 'tool_args') {
          if (c.tool === a.cardTool) {
            // GEN2: the model has begun writing a card; the bar shows the wireframe until it opens.
            if (shown > 0 || cards >= MAX_CARDS) continue;
            const kind = c.type === 'tool_args' ? kindOf(c.partial) : undefined;
            if (c.type === 'tool_start' || (kind && kind !== building)) {
              building = kind ?? building;
              yield { type: 'surface_building', ...(kind && { kind }) };
            }
          } else sawCall = true;
        } else if (c.type === 'tool_call') {
          if (c.tool === a.cardTool) {
            if (cards >= MAX_CARDS) {
              cardResults.set(c.callId, { ok: false, result: { dropped: 'at most three cards an answer' } });
              continue;
            }
            cards += 1;
            const made = await a.emit(c, out.outside || out.citations.length > 0);
            if (made.ok) {
              drawnHere += 1;
              for (const e of open(made.surface, a.cardLine(out.outside))) yield e;
              cardResults.set(c.callId, { ok: true, result: { shown: true } });
            } else {
              log.info({ reason: made.reason, detail: made.detail }, 'keystone.surface_dropped');
              cards -= 1;
              cardResults.set(c.callId, {
                ok: false,
                result: { dropped: made.reason, ...(made.detail && { detail: made.detail }) },
              });
            }
            calls.push({ callId: c.callId, tool: c.tool, args: c.args, ...(c.meta && { meta: c.meta }) });
          } else if (withTools && isDataTool(c.tool)) {
            sawCall = true;
            calls.push({ callId: c.callId, tool: c.tool, args: c.args, ...(c.meta && { meta: c.meta }) });
            const key = `${c.tool}:${JSON.stringify(c.args)}`;
            const again = same.get(key);
            yield {
              type: 'step',
              id: c.callId,
              tool: c.tool,
              label: a.toolbox.runningLabel(c.tool, c.args),
              state: 'running',
            };
            const p = again ?? a.toolbox.run({ name: c.tool, args: c.args, callId: c.callId }, a.ctx);
            if (!again) same.set(key, p);
            runs.set(c.callId, p);
          }
        } else if (c.type === 'server_tool') {
          for (const e of nativeBarEvents(c, a.ctx, out)) yield e; // NW1: what the model searched, shown
        } else if (c.type === 'finish') {
          out.input += c.usage.inputTokens;
          out.output += c.usage.outputTokens;
          // A provider that bills per call says what it charged (OpenRouter); for the rest it is the model's price, as
          // the ledger records it (26 Nov: every Claude answer in the bar said $0).
          const m = a.chain.find((x) => x.id === out.by);
          out.cost = (out.cost ?? 0) + (c.costUsd ?? priceOf(m, c.usage));
        }
      }
    } catch (err) {
      if (!repair) throw err;
      log.info({ err: String(err).slice(0, 200) }, 'keystone.repair_failed');
      return;
    }

    const dataCalls = calls.filter((c) => runs.has(c.callId));
    const refused = calls.filter((c) => cardResults.get(c.callId)?.ok === false);
    const mend =
      !dataCalls.length &&
      !repair &&
      refused.length > 0 &&
      !drawnHere &&
      Date.now() - began < TOOLS_BUDGET_MS;
    if (!dataCalls.length) {
      // The round that wrote the answer (words, perhaps a card): whatever was held is the answer.
      if (!live && held) {
        out.text += held;
        yield { type: 'delta', text: held };
      }
      if (!mend) return;
      repair = true;
      const parts: Part[] = [];
      if (roundText.trim()) parts.push({ type: 'text', text: roundText });
      for (const c of refused) {
        const r = cardResults.get(c.callId);
        parts.push({
          type: 'tool_call',
          call_id: c.callId,
          tool: c.tool,
          args: c.args,
          ...(c.meta && { provider_meta: c.meta }), // Gemini's thought signature, as the ordinary tool round keeps it
        });
        parts.push({
          type: 'tool_result',
          call_id: c.callId,
          ok: false,
          result: {
            ...(r?.result as object),
            next: 'Send this card again with surface_emit, fixed. Write no words.',
          },
        });
      }
      messages.push({ role: 'assistant', content: roundText, parts });
      held = '';
      continue;
    }

    // A tool round: run the calls, show each result as a line, hand the results back.
    const parts: Part[] = [];
    if (roundText.trim() && live) parts.push({ type: 'text', text: roundText });
    for (const c of calls)
      parts.push({
        type: 'tool_call',
        call_id: c.callId,
        tool: c.tool,
        args: c.args,
        ...(c.meta && { provider_meta: c.meta }),
      });
    for (const c of calls) {
      const card = cardResults.get(c.callId);
      if (card) {
        parts.push({ type: 'tool_result', call_id: c.callId, ok: card.ok, result: card.result });
        continue;
      }
      const o = await (runs.get(c.callId) as Promise<ToolOutcome>);
      out.steps.push({ callId: c.callId, tool: c.tool, args: c.args, ok: o.ok, result: kept(o.result) });
      yield {
        type: 'step',
        id: c.callId,
        tool: c.tool,
        label: o.label,
        state: o.ok ? 'done' : 'failed',
        ...(o.sources.length && { sources: o.sources }),
      };
      if (o.also)
        yield {
          type: 'step',
          id: `${c.callId}-read`,
          tool: c.tool,
          label: o.also.label,
          state: 'done',
          ...(o.also.sources.length && { sources: o.also.sources }),
        };
      if (o.cites.length) {
        out.citations.push(...o.cites);
        yield { type: 'citations', add: o.cites };
      }
      if (o.outside) out.outside = true;
      if (o.guide) out.guide.push(...o.guide);
      if (o.draw) {
        const drawn = await a.draw(o.draw).catch(() => null);
        if (drawn && 'surface' in drawn) {
          for (const e of open(drawn.surface, drawn.line)) yield e;
          for (const m of drawn.more ?? []) for (const e of open(m)) yield e;
        }
      }
      parts.push({ type: 'tool_result', call_id: c.callId, ok: o.ok, result: o.result });
    }
    messages.push({ role: 'assistant', content: roundText, parts });
    held = '';
  }
}

const kindOf = (partial: string): string | undefined =>
  /"kind"\s*:\s*"([a-z0-9_-]{1,24})"/i.exec(partial)?.[1]?.toLowerCase();
