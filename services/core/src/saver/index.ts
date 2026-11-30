/**
 * ------------------------------------------------------------------
 *  Title    |  Saver: fold a tool result, read a file once
 *  Ref      |  TX1 (spec TX1a) · RL6 · DESIGN.md §1.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the tool loop calls after a tool ran. With Saver
 *           |  on, a noisy result is folded and a file read twice is
 *           |  sent once. The full text is kept in RL6's store under a
 *           |  handle, so nothing is lost: the model opens it by line
 *           |  range or by search, and the person always sees it all.
 *  How      |  maybeFold() picks the text to fold (a string result, or
 *           |  the largest string field of an object, or the JSON),
 *           |  folds it (fold.ts), stores the original under the same
 *           |  run and call as RL6 would, and returns what the model
 *           |  is sent plus the tokens before and after. readOnce()
 *           |  matches a file read against the earlier reads of the
 *           |  same turn by path and content hash.
 *  Note     |  Folds are pure, so the same result gives the same bytes
 *           |  on every turn and the cached start of the request
 *           |  holds. If the store is down the result goes whole.
 *           |  TODO(phase-5): read-once also across earlier turns,
 *           |  once the tool loop knows which results compaction kept.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import type { CacheSaved, Part } from '@nvx/contracts';
import {
  FETCH_MAX_CHARS,
  FETCH_TOOL,
  MAX_STORED_CHARS,
  RETENTION_DAYS,
  type ToolArtifactStore,
  textOfResult,
} from '../tools/offload';
import { type FoldKind, foldOutput, type SaverMode, tokensOf } from './fold';

export type SaverKind = 'input_folding' | 'read_once';

/** What the tool loop puts on a result part: the model sees `summary`, the store holds the original. */
export interface SaverOutcome {
  artifactId: string | null;
  size: number;
  summary: string;
  saver: { kind: SaverKind; before_tokens: number; after_tokens: number; parser: FoldKind | 'read_once' };
}

/** Tools whose results are evidence or the way back to a fold: never folded. */
export const NEVER_FOLD: readonly string[] = [FETCH_TOOL];

const PRIMARY_FIELDS = ['stdout', 'output', 'content', 'text', 'log', 'body', 'result'];

/**
 * The text of a result to fold, and the rest of the result as a short line. A string is the text; an object
 * with one long string field has that field as the text; anything else is its JSON.
 */
export function foldableText(result: unknown): { text: string; kind: 'text' | 'json'; meta: string } | null {
  if (typeof result === 'string') return { text: result, kind: 'text', meta: '' };
  if (result && typeof result === 'object' && !Array.isArray(result) && !(result instanceof Uint8Array)) {
    const o = result as Record<string, unknown>;
    const field = PRIMARY_FIELDS.find((f) => typeof o[f] === 'string' && (o[f] as string).length >= 400);
    if (field) {
      const { [field]: text, ...rest } = o;
      const meta = Object.keys(rest).length ? JSON.stringify(rest) : '';
      return { text: text as string, kind: 'text', meta };
    }
  }
  const t = textOfResult(result);
  return t.kind === 'binary' ? null : { text: t.text, kind: t.kind, meta: '' };
}

const num = (n: number) => n.toLocaleString('en-GB');

const KIND_WORDS: Record<FoldKind, string> = {
  tests: 'a test run',
  build: 'build or lint output',
  json: 'JSON',
  table: 'a table',
  log: 'a log',
  trace: 'a stack trace',
  noise: 'output with terminal noise',
};

/** The line that names the handle and how to open it. */
export function handleLine(id: string, kind: FoldKind, before: number, after: number): string {
  return [
    `[Saver folded ${KIND_WORDS[kind]}: ${num(before)} characters to ${num(after)}. Nothing is lost: the full text is stored as ${id}.`,
    `Read lines with ${FETCH_TOOL} {"id":"${id}","from_line":1,"lines":120}, search with {"id":"${id}","find":"words"}, or read a range with {"id":"${id}","offset":0,"length":${FETCH_MAX_CHARS}}. It can be read in this thread for ${RETENTION_DAYS} days.]`,
  ].join(' ');
}

export interface FoldInput {
  result: unknown;
  mode: SaverMode;
  runId: string;
  threadId: string | null;
  notebookId: string | null;
  callId: string;
  tool: string;
}

/**
 * Fold a result if the mode and the result call for it. Null: send it as it was (off, small, nothing
 * recognised, too little saved, or the store failed).
 */
export async function maybeFold(store: ToolArtifactStore, i: FoldInput): Promise<SaverOutcome | null> {
  if (i.mode === 'off' || NEVER_FOLD.includes(i.tool)) return null;
  const src = foldableText(i.result);
  if (!src || src.text.length > MAX_STORED_CHARS) return null;
  const folded = foldOutput(src.text, i.mode);
  if (!folded) return null;
  try {
    const row = await store.put({
      run_id: i.runId,
      thread_id: i.threadId,
      notebook_id: i.notebookId,
      call_id: i.callId,
      tool: i.tool,
      kind: src.kind,
      size: src.text.length,
      content: src.text,
    });
    const head = handleLine(row.id, folded.kind, src.text.length, folded.text.length);
    const summary = [head, ...(src.meta ? [src.meta] : []), folded.text].join('\n');
    // What the model would have been sent whole, against what it is sent now (the handle line included).
    const before = tokensOf(JSON.stringify(i.result) ?? src.text);
    const after = tokensOf(summary);
    if (after >= before) return null;
    return {
      artifactId: row.id,
      size: src.text.length,
      summary,
      saver: { kind: 'input_folding', before_tokens: before, after_tokens: after, parser: folded.kind },
    };
  } catch {
    return null;
  }
}

/* ---- read once ---------------------------------------------------------------- */

/** Tools whose result is a file, and the argument that names it. */
export const FILE_READ_TOOLS: Readonly<Record<string, string>> = { fs_read: 'path' };

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export interface EarlierRead {
  tool: string;
  path: string;
  hash: string;
  /** The place of that call among the turn's tool calls, counting from 1. */
  step: number;
  /** The id the model gave that call, so it can find the result. */
  callId: string;
  /** Where it can be read again, when it was stored aside. */
  artifactId: string | null;
  /** TX1b: in this turn's own calls (default), or in an earlier answer of the thread. */
  from?: 'turn' | 'earlier';
}

/**
 * What the Saver kept out of one request, from the tool results in its messages: tokens saved by kind, and
 * the folded results' tokens before and after. Undefined when nothing was folded. A fold stays in the
 * history, so each later call of the thread saves it again: that is what would have been sent.
 */
export function savedOf(
  messages: readonly { parts?: readonly Part[] }[],
  /** TX1b: the memory index of this turn, when the pack was sent as an index. */
  memoryIndex?: { before_tokens: number; after_tokens: number } | null,
): CacheSaved | undefined {
  let folding = 0;
  let once = 0;
  let before = 0;
  let after = 0;
  for (const m of messages)
    for (const p of m.parts ?? []) {
      const s = p.type === 'tool_result' && p.ok ? p.offloaded?.saver : undefined;
      if (!s) continue;
      before += s.before_tokens;
      after += s.after_tokens;
      if (s.kind === 'read_once') once += s.before_tokens - s.after_tokens;
      else folding += s.before_tokens - s.after_tokens;
    }
  const memory = memoryIndex ? Math.max(0, memoryIndex.before_tokens - memoryIndex.after_tokens) : 0;
  if (!folding && !once && !memory) return undefined;
  return {
    ...(folding && { input_folding: folding }),
    ...(once && { read_once: once }),
    ...(memory && { memory_index: memory }),
    before_tokens: before + (memory ? memoryIndex!.before_tokens : 0),
    after_tokens: after + (memory ? memoryIndex!.after_tokens : 0),
  };
}

/** What a file-reading result says about the file: its path and the hash of its text, or null. */
export function fileReadOf(
  tool: string,
  args: unknown,
  result: unknown,
): { path: string; hash: string } | null {
  const arg = FILE_READ_TOOLS[tool];
  if (!arg) return null;
  const path = (args as Record<string, unknown> | null)?.[arg];
  const content = typeof result === 'string' ? result : (result as { content?: unknown } | null)?.content;
  if (typeof path !== 'string' || typeof content !== 'string') return null;
  return { path, hash: sha(content) };
}

/**
 * A file the turn already read, unchanged: say so instead of sending it again. `earlier` holds the turn's
 * earlier reads, oldest first. Null: this is a first read, or the file changed.
 */
export function readOnce(
  mode: SaverMode,
  i: { tool: string; args: unknown; result: unknown },
  earlier: readonly EarlierRead[],
): SaverOutcome | null {
  if (mode === 'off') return null;
  const now = fileReadOf(i.tool, i.args, i.result);
  if (!now) return null;
  const hit = earlier.findLast((e) => e.tool === i.tool && e.path === now.path && e.hash === now.hash);
  if (!hit) return null;
  const before = tokensOf(JSON.stringify(i.result) ?? '');
  const where = hit.from === 'earlier' ? `step ${hit.step} of an earlier answer` : `step ${hit.step}`;
  const summary = `[Unchanged since your read at ${where} (call ${hit.callId}): ${now.path} has the same content. It is not sent again; use the result of ${where}${hit.artifactId ? `, or ${FETCH_TOOL} {"id":"${hit.artifactId}","from_line":1,"lines":120}` : ''}.]`;
  const after = tokensOf(summary);
  if (after >= before) return null;
  return {
    artifactId: hit.artifactId,
    size: typeof i.result === 'string' ? i.result.length : (JSON.stringify(i.result) ?? '').length,
    summary,
    saver: { kind: 'read_once', before_tokens: before, after_tokens: after, parser: 'read_once' },
  };
}
