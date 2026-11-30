/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: asking for an answer in the bar
 *  Ref      |  K4a · item 1 · contracts keystone.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Ask Core for a short answer and keep what has come in as
 *           |  one plain state the bar draws: asking, streaming, done,
 *           |  or an error in words.
 *  How      |  `streamAnswer` posts the question and reads the reply a
 *           |  line at a time (one JSON event each). A refusal before
 *           |  the first line (a private notebook with no model on this
 *           |  computer) arrives as the same `error` event, so the bar
 *           |  has one way to show every failure. `reduce` is pure.
 *  Note     |  Nothing here decides what may be read: the chips the
 *           |  person confirmed travel in `read`, and Core reads
 *           |  nothing else. Never run as markup: the text is drawn as
 *           |  text.
 * ------------------------------------------------------------------
 */

import {
  ApiError,
  CLIENT_ID_HEADER,
  type KeystoneAnswerEvent,
  type KeystoneAnswerRequest,
  type KeystoneCitation,
  KeystoneAnswerEvent as KeystoneEvent,
  type KeystoneModel,
  type KeystoneRead,
  type KeystoneRung,
  type KeystoneStepSource,
  type KeystoneSurfaceBox,
  type Surface,
} from '@nvx/contracts';
import { API_BASE, newTraceparent, WINDOW_ID } from '../lib/api';

export interface AskError {
  code: string;
  title: string;
  hint: string;
}

/** DI3c: the surface an answer carries, the box it grows to once, and which rung drew it. */
export interface AskSurface {
  surface: Surface;
  box: KeystoneSurfaceBox;
  rung: KeystoneRung;
  /** Rung 1: where it was drawn from, and that no model was asked. */
  line: string | null;
  /** The view that drew it. */
  view: string | null;
  /** Data that arrived on the stream, by JSON Pointer path, in the order it came. */
  data: { path: string; value: unknown }[];
  /** Nothing more is coming for it. */
  done: boolean;
}

/** One thing the model looked up with a tool: "Looked up the weather in Hobart", with what it read. */
export interface AskStep {
  id: string;
  tool: string;
  label: string;
  state: 'running' | 'done' | 'failed';
  sources: KeystoneStepSource[];
}

export interface AskState {
  phase: 'idle' | 'asking' | 'streaming' | 'done' | 'error';
  /** The look-ups the model made while it answered, in order (none for a plain answer). */
  steps: AskStep[];
  /** The `answer_id` of the finished answer: "Open as a thread" carries its tool results and cards with it. */
  answerId?: string | null;
  question: string;
  /** Null while asking, and when no model answered (a view drew it). */
  model: KeystoneModel | null;
  /** The notebook in view is private: only models on this computer were considered. */
  private: boolean;
  /** What was read for this answer, as the person confirmed it. */
  read: KeystoneRead;
  citations: KeystoneCitation[];
  text: string;
  /** The citation numbers the answer used. */
  cited: number[];
  costUsd: number | null;
  error: AskError | null;
  surface: AskSurface | null;
  /** K5: surfaces drawn beside the first (a lookup's chart under its figures), in the order they came. */
  more: AskSurface[];
  /** GEN2: the model has begun writing a surface and none can be shown yet; the kind once it has named it. */
  building?: { kind: string | null } | null;
}

export const IDLE: AskState = {
  phase: 'idle',
  steps: [],
  question: '',
  model: null,
  private: false,
  read: { notebook: false, thread: false, note: false },
  citations: [],
  text: '',
  cited: [],
  costUsd: null,
  error: null,
  surface: null,
  more: [],
};

export const begin = (question: string): AskState => ({ ...IDLE, phase: 'asking', question });

export function reduce(s: AskState, e: KeystoneAnswerEvent): AskState {
  switch (e.type) {
    case 'start':
      return {
        ...s,
        phase: 'streaming',
        model: e.model,
        private: e.private,
        read: e.read,
        citations: e.citations,
      };
    case 'delta':
      return { ...s, phase: 'streaming', text: s.text + e.text };
    case 'done':
      return {
        ...s,
        phase: 'done',
        cited: e.cited,
        costUsd: e.cost_usd,
        building: null,
        answerId: e.answer_id ?? null,
        // A step still running when the answer ends did not finish.
        steps: s.steps.map((x) => (x.state === 'running' ? { ...x, state: 'failed' as const } : x)),
      };
    case 'step': {
      const step: AskStep = {
        id: e.id,
        tool: e.tool,
        label: e.label,
        state: e.state,
        sources: e.sources ?? [],
      };
      const at = s.steps.findIndex((x) => x.id === e.id);
      return {
        ...s,
        phase: s.phase === 'asking' ? 'streaming' : s.phase,
        steps: at < 0 ? [...s.steps, step] : s.steps.map((x, i) => (i === at ? step : x)),
      };
    }
    case 'citations':
      return {
        ...s,
        citations: [...s.citations, ...e.add.filter((c) => !s.citations.some((x) => x.n === c.n))],
      };
    case 'error':
      return { ...s, phase: 'error', error: e.error, building: null };
    case 'surface_building':
      return { ...s, building: { kind: e.kind ?? s.building?.kind ?? null } };
    case 'surface_open':
      if (e.also)
        return {
          ...s,
          more: [
            ...s.more,
            { surface: e.surface, box: e.size, rung: e.rung, line: null, view: null, data: [], done: false },
          ],
        };
      // Rung 1 sends this before anything else: the surface is on screen before any model has been asked.
      return {
        ...s,
        phase: s.phase === 'asking' ? 'streaming' : s.phase,
        building: null,
        surface: {
          surface: e.surface,
          box: e.size,
          rung: e.rung,
          line: e.line ?? null,
          view: e.view ?? null,
          data: [],
          done: false,
        },
      };
    case 'surface_data':
      return s.surface && s.surface.surface.id === e.surface_id
        ? { ...s, surface: { ...s.surface, data: [...s.surface.data, { path: e.path, value: e.value }] } }
        : s;
    case 'surface_done':
      if (s.more.some((m) => m.surface.id === e.surface_id))
        return { ...s, more: s.more.map((m) => (m.surface.id === e.surface_id ? { ...m, done: true } : m)) };
      return s.surface && s.surface.surface.id === e.surface_id
        ? { ...s, surface: { ...s.surface, done: true } }
        : s;
  }
}

/** Whole lines of JSON out of what has arrived; the rest waits for its end of line. */
export function splitLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split('\n');
  const rest = parts.pop() ?? '';
  return { lines: parts.filter((l) => l.trim() !== ''), rest };
}

const unreachable = (): AskError => ({
  code: 'keystone.unreachable',
  title: 'NVX Ancile could not be reached',
  hint: 'Check that it is running, then ask again.',
});

/** The answer's events, one at a time. Never throws: every failure is an `error` event. */
export async function* streamAnswer(
  req: KeystoneAnswerRequest,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): AsyncGenerator<KeystoneAnswerEvent> {
  let res: Response;
  try {
    res = await fetchImpl(`${API_BASE}/keystone/answer`, {
      method: 'POST',
      credentials: 'same-origin',
      signal,
      headers: {
        accept: 'application/x-ndjson',
        'content-type': 'application/json',
        traceparent: newTraceparent().header,
        [CLIENT_ID_HEADER]: WINDOW_ID,
      },
      body: JSON.stringify(req),
    });
  } catch {
    if (!signal.aborted) yield { type: 'error', error: unreachable() };
    return;
  }
  if (!res.ok) {
    const parsed = ApiError.safeParse(await res.json().catch(() => null));
    yield {
      type: 'error',
      error: parsed.success
        ? { code: parsed.data.error.code, title: parsed.data.error.title, hint: parsed.data.error.hint }
        : { ...unreachable(), code: 'http.unexpected', title: `The server answered ${res.status}` },
    };
    return;
  }
  const reader = res.body?.getReader();
  if (!reader) {
    yield { type: 'error', error: unreachable() };
    return;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { lines, rest } = splitLines(buffer);
      buffer = rest;
      for (const line of lines) {
        const ev = KeystoneEvent.safeParse(safeJson(line));
        if (ev.success) yield ev.data;
      }
    }
    const tail = KeystoneEvent.safeParse(safeJson(buffer));
    if (tail.success) yield tail.data;
  } catch {
    if (!signal.aborted) yield { type: 'error', error: unreachable() };
  }
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

/** Scripts that are written with no spaces between words: a few characters already say a sentence. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;

/** True for a question that is worth sending to a model: more than a word or two (or a few characters where words are not spaced). */
export const askable = (text: string): boolean => {
  const t = text.trim();
  return t.split(/\s+/).filter(Boolean).length >= 3 || (UNSPACED.test(t) && [...t].length >= 4);
};
