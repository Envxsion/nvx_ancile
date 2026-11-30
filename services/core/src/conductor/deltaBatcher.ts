/**
 * ------------------------------------------------------------------
 *  Title    |  Conductor: the scrubbing delta batcher
 *  Ref      |  DESIGN.md §5.8 · QF15f (security review 2)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Batch text and reasoning deltas so the event log gets a
 *           |  row per ~40 ms, and take a secret out of them before a
 *           |  row is written or sent. A key that the stream cuts in
 *           |  half is never emitted in part.
 *  How      |  Raw text waits here. A timed flush emits only what is
 *           |  well behind the end (only the trailing partial word stays back),
 *           |  cut at a line end or a space and before any label word
 *           |  near the cut, so no pattern straddles two rows. The
 *           |  final flush (a tool call, the end of the turn) emits the
 *           |  rest. An unfinished private key block is held whole.
 *  Note     |  maskReasoning masks the stored reasoning parts the same
 *           |  way maskAnswerSecrets masks the text parts.
 * ------------------------------------------------------------------
 */

import { logFor } from '../obs/logger';
import { lastLabelIndex } from '../obs/redact';
import { scrub } from '../permissions/secretGuard';
import type { RunEventInput } from '../runs/events';

const log = logFor('conductor');

/** The longest label-to-value span the detector reads (label, up to 60 characters, separator, value). */
const NL = String.fromCharCode(10);
const LABEL_SPAN = 140;
/** A held block this long is let go whole, so a missing END line cannot hold the stream for ever. */
const HOLD_LIMIT = 40_000;

/** Where a vendor-shaped key can start (its prefix), for backing a cut off in a run with no space. */
const KEY_PREFIX = /sk-|AIza|rpa_|hf_|gh[pousr]_|github_pat_|NVX-|Bearer|-----BEGIN/;

export type DeltaKind = 'text.delta' | 'reasoning.delta';

export class ScrubbingBatcher {
  private raw = '';
  private kind: DeltaKind = 'text.delta';
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly emit: (e: RunEventInput) => Promise<unknown>,
    private readonly messageId: string,
    private readonly ms: number,
  ) {}

  push(kind: DeltaKind, delta: string) {
    if (kind !== this.kind) this.quiet(this.drain(true));
    this.kind = kind;
    this.raw += delta;
    if (this.ms === 0) this.quiet(this.drain(false));
    else this.timer ??= setTimeout(() => this.quiet(this.drain(false)), this.ms);
  }

  /** A flush nobody awaits: a failed write loses a live delta, never the answer (parts are checkpointed). */
  private quiet(p: Promise<unknown>) {
    void p.catch((err) => log.warn({ err }, 'could not write a text delta'));
  }

  /** Where a timed flush may cut: nothing before it can be part of a pattern that goes on after it. */
  private safeCut(): number {
    const text = this.raw;
    const open = text.lastIndexOf('-----BEGIN ');
    if (open >= 0 && !/-----END [A-Z0-9 ]*-----/.test(text.slice(open)) && text.length - open < HOLD_LIMIT)
      return open;
    // Only the trailing partial word waits: what we mask has no whitespace, and the patterns that do are
    // covered by the label cut below and the PEM hold above.
    let cut = Math.max(text.lastIndexOf('\n'), text.lastIndexOf(' '), text.lastIndexOf('\t')) + 1;
    if (cut === 0 && text.length > HOLD_LIMIT) {
      // A run with no space: cut near the end, but never inside a vendor-shaped key that starts in the last 200
      // characters before the cut.
      cut = text.length - 200;
      const win = text.slice(Math.max(0, cut - 200), cut);
      const k = win.search(KEY_PREFIX);
      if (k >= 0) cut = Math.max(0, cut - 200) + k;
    }
    if (cut === 0) return 0;
    // A label just before the cut may belong to a value just after it: stop before the label. A label that ends
    // the line above ("password:, then the value") counts too.
    const lineStart = text.lastIndexOf(NL, cut - 1) + 1;
    let from = Math.max(lineStart, cut - LABEL_SPAN);
    if (lineStart > 0 && from === lineStart) {
      const prevStart = text.lastIndexOf(NL, lineStart - 2) + 1;
      if (/[:=]["']?\s*$/.test(text.slice(prevStart, lineStart)))
        from = Math.max(prevStart, lineStart - LABEL_SPAN);
    }
    const at = lastLabelIndex(text.slice(from, cut));
    if (at >= 0) cut = from + at;
    return cut;
  }

  private drain(final: boolean): Promise<unknown> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const cut = final ? this.raw.length : this.safeCut();
    if (cut <= 0) {
      return Promise.resolve();
    }
    const delta = scrub(this.raw.slice(0, cut)).text;
    this.raw = this.raw.slice(cut);
    return delta ? this.emit({ type: this.kind, message_id: this.messageId, delta }) : Promise.resolve();
  }

  /**
   * GEN2: a drawing call has begun (`tool_start`) or its arguments are arriving (`tool_args`): the text before it
   * goes first, then the event, with a secret in the arguments masked. True when the chunk was one of those.
   */
  async early(c: { type: string; callId?: string; tool?: string; partial?: string }): Promise<boolean> {
    const started = c.type === 'tool_start';
    if (!started && c.type !== 'tool_args') return false;
    try {
      await this.flush();
      await this.emit(
        started
          ? { type: 'tool.call.started', call_id: c.callId ?? '', tool: c.tool ?? '' }
          : { type: 'tool.call.args', call_id: c.callId ?? '', partial: scrub(c.partial ?? '').text },
      );
    } catch (err) {
      log.warn({ err }, 'could not write the start of a tool call');
    }
    return true;
  }

  /** Everything still held is scrubbed and sent: a tool call, the end of a turn. */
  flush(): Promise<unknown> {
    return this.drain(true);
  }
}

/**
 * QF15h: a masked reasoning part and the part as the model wrote it. Anthropic signs a thinking block over its
 * text, so masked text must never travel under the old signature. The copy that is shown and stored is masked
 * and carries no provider metadata; this turn's next round replays the original, in memory, to the model that
 * wrote it. A later turn has only the masked copy, which a signed-block replay leaves out.
 */
const ORIGINALS = new WeakMap<object, object>();

/** Reasoning parts with a secret masked, like maskAnswerSecrets does for text. `hit` says one was. */
export function maskReasoning<P extends { type: string; text?: string }>(
  parts: P[],
): { parts: P[]; hit: boolean } {
  let hit = false;
  const out = parts.map((p) => {
    if (p.type !== 'reasoning' || typeof p.text !== 'string') return p;
    const r = scrub(p.text);
    if (!r.hit) return p;
    hit = true;
    const { provider_meta: _signed, ...rest } = p as P & { provider_meta?: unknown };
    const masked = { ...rest, text: r.text } as P;
    ORIGINALS.set(masked, ORIGINALS.get(p) ?? p);
    return masked;
  });
  return { parts: hit ? out : parts, hit };
}

/** The parts for the next round of this turn: a masked reasoning part is swapped back for what the model wrote. */
export function inTurnParts<P extends object>(parts: P[]): P[] {
  return parts.some((p) => ORIGINALS.has(p))
    ? parts.map((p) => (ORIGINALS.get(p) as P | undefined) ?? p)
    : parts;
}
