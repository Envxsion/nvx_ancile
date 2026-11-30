/**
 * ------------------------------------------------------------------
 *  Title    |  Large tool results, stored aside
 *  Ref      |  RL6 (spec SB4) · DESIGN.md §1.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A tool result over a size limit is kept in full as a
 *           |  stored artifact. The model is sent a short summary and
 *           |  a reference, and fetches the detail only when it needs
 *           |  it. The person and the run's record keep the whole
 *           |  result, so nothing is lost: only what the model reads
 *           |  each round gets smaller. Connectors and long agent
 *           |  runs save the most.
 *  How      |  maybeOffload() is called by the conductor after a tool
 *           |  ran. The summary is made without a model: the start
 *           |  and the end of the text, and its shape (lines, or the
 *           |  keys and lengths of JSON), so it costs nothing. The
 *           |  result part carries `offloaded`, and gateway/convert.ts
 *           |  sends the summary in place of the result.
 *           |  tool_result_fetch is the tool that reads more. It goes
 *           |  through the permission gate like every tool, reads
 *           |  only artifacts of its own thread (any run of it, TX1b)
 *           |  and notebook (a private notebook's stay inside it), and
 *           |  spends the run's fetch budget.
 *  Note     |  Binary data is described and never stored or sent as
 *           |  bytes. If the store is down the result goes whole, as
 *           |  before: offloading never loses a result.
 *           |  TODO(phase-5): flows and Claude Code's own tool loop
 *           |  send their tool results whole.
 * ------------------------------------------------------------------
 */

import { randomUUID } from 'node:crypto';
import { AncileError } from '@nvx/contracts';
import type { Sql } from 'postgres';
import type { ToolSpec } from './registry';

/** The default size (characters) above which a result is stored aside; Settings → Models can change it. */
export const DEFAULT_OFFLOAD_CHARS = 16_000;
/** The most a result may be stored at; the rest is dropped from the stored copy and the summary says so. */
export const MAX_STORED_CHARS = 2_000_000;
/** Characters of the start and the end shown in a summary. */
const HEAD = 1_200;
const TAIL = 600;
/** One fetch returns at most this much. */
export const FETCH_MAX_CHARS = 6_000;
/** What a run may fetch in all: a count of fetches and a count of characters. */
export const FETCH_BUDGET = { fetches: 20, chars: 120_000 } as const;

export const FETCH_TOOL = 'tool_result_fetch';

/** TX1b: how long a stored result is kept (the daily sweep removes older ones), in days. */
export const RETENTION_DAYS = 7;

export type ArtifactKind = 'text' | 'json';

export interface ToolArtifact {
  id: string;
  run_id: string;
  thread_id: string | null;
  notebook_id: string | null;
  call_id: string;
  tool: string;
  kind: ArtifactKind;
  /** Characters in the full result. */
  size: number;
  content: string;
  created_at: string;
}

export type NewToolArtifact = Omit<ToolArtifact, 'id' | 'created_at'>;

export interface ToolArtifactStore {
  /** Store a result; the same run and call answer the row already there. */
  put(a: NewToolArtifact): Promise<ToolArtifact>;
  get(id: string): Promise<ToolArtifact | undefined>;
  /** Count a fetch against the run. False (and nothing counted) when it would pass the budget. */
  spend(runId: string, chars: number): Promise<boolean>;
  /** Remove artifacts older than this; the daily sweep. */
  purge(before: Date): Promise<number>;
}

export class MemoryToolArtifacts implements ToolArtifactStore {
  readonly rows = new Map<string, ToolArtifact>();
  readonly use = new Map<string, { fetches: number; chars: number }>();

  /** `ids` lets a test know an id before the result exists. */
  constructor(
    private readonly ids: () => string = () => `rla_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
  ) {}

  async put(a: NewToolArtifact) {
    for (const r of this.rows.values()) if (r.run_id === a.run_id && r.call_id === a.call_id) return r;
    const row: ToolArtifact = { ...a, id: this.ids(), created_at: new Date().toISOString() };
    this.rows.set(row.id, row);
    return row;
  }

  async get(id: string) {
    return this.rows.get(id);
  }

  async spend(runId: string, chars: number) {
    const u = this.use.get(runId) ?? { fetches: 0, chars: 0 };
    if (u.fetches + 1 > FETCH_BUDGET.fetches || u.chars + chars > FETCH_BUDGET.chars) return false;
    this.use.set(runId, { fetches: u.fetches + 1, chars: u.chars + chars });
    return true;
  }

  async purge(before: Date) {
    let n = 0;
    for (const [id, r] of this.rows)
      if (Date.parse(r.created_at) < before.getTime()) {
        this.rows.delete(id);
        n++;
      }
    return n;
  }
}

export class PgToolArtifacts implements ToolArtifactStore {
  constructor(private readonly sql: Sql) {}

  async put(a: NewToolArtifact) {
    const id = `rla_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
    const rows = await this.sql<{ id: string; created_at: Date }[]>`
      insert into core.tool_artifacts (id, run_id, thread_id, notebook_id, call_id, tool, kind, size, content)
      values (${id}, ${a.run_id}, ${a.thread_id}, ${a.notebook_id}, ${a.call_id}, ${a.tool}, ${a.kind}, ${a.size}, ${a.content})
      on conflict (run_id, call_id) do update set call_id = excluded.call_id
      returning id, created_at`;
    const r = rows[0] as { id: string; created_at: Date };
    // A second try of the same call returns the first row's id; its stored copy is the same text.
    return { ...a, id: r.id, created_at: r.created_at.toISOString() };
  }

  async get(id: string) {
    const rows = await this.sql<(Omit<ToolArtifact, 'created_at'> & { created_at: Date })[]>`
      select id, run_id, thread_id, notebook_id, call_id, tool, kind, size, content, created_at
      from core.tool_artifacts where id = ${id}`;
    const r = rows[0];
    return r && { ...r, created_at: r.created_at.toISOString() };
  }

  async spend(runId: string, chars: number) {
    // One statement, so two fetches at once cannot both pass the last of the budget.
    const rows = await this.sql<{ fetches: number }[]>`
      insert into core.tool_artifact_use (run_id, fetches, chars) values (${runId}, 1, ${chars})
      on conflict (run_id) do update
        set fetches = core.tool_artifact_use.fetches + 1, chars = core.tool_artifact_use.chars + ${chars}
        where core.tool_artifact_use.fetches + 1 <= ${FETCH_BUDGET.fetches}
          and core.tool_artifact_use.chars + ${chars} <= ${FETCH_BUDGET.chars}
      returning fetches`;
    return rows.length > 0;
  }

  async purge(before: Date) {
    const rows = await this.sql`delete from core.tool_artifacts where created_at < ${before} returning id`;
    return rows.length;
  }
}

/* ---- the summary ---------------------------------------------------------------- */

const num = (n: number) => n.toLocaleString('en-GB');

/** A string that is bytes in disguise: a data URL, or one long unbroken run of base64. */
export function looksBinary(s: string): boolean {
  if (/^data:[a-z]+\/[\w.+-]+;base64,/i.test(s)) return true;
  const lead = s.slice(0, 2_000);
  if (s.length <= 2_000 || /\s/.test(lead) || !/^[A-Za-z0-9+/=_-]+$/.test(lead)) return false;
  // Base64 mixes upper case, lower case and digits; a long run of one letter is only text.
  return /[A-Z]/.test(lead) && /[a-z]/.test(lead) && /\d/.test(lead);
}

const isBytes = (v: unknown): v is Uint8Array | ArrayBuffer =>
  v instanceof Uint8Array || v instanceof ArrayBuffer;

/** The result as text, and what kind of text. Bytes have no text. */
export function textOfResult(
  result: unknown,
): { kind: ArtifactKind; text: string } | { kind: 'binary'; bytes: number; note: string } {
  if (isBytes(result)) return { kind: 'binary', bytes: result.byteLength, note: 'binary data' };
  if (typeof result === 'string') {
    if (looksBinary(result))
      return { kind: 'binary', bytes: Math.floor((result.length * 3) / 4), note: 'encoded binary data' };
    return { kind: 'text', text: result };
  }
  try {
    const json = JSON.stringify(result, null, 2);
    if (json === undefined) return { kind: 'text', text: String(result) };
    // A string inside the JSON keeps its line breaks, so lines can be counted, found and read as lines.
    return { kind: 'json', text: json.replace(/\\n/g, '\n') };
  } catch {
    return { kind: 'text', text: String(result) };
  }
}

function typeName(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return `array of ${num(v.length)}`;
  if (typeof v === 'string') return `text, ${num(v.length)} characters`;
  if (typeof v === 'object') return `object with ${num(Object.keys(v as object).length)} keys`;
  return typeof v;
}

/** The shape of JSON in a line or two: its top-level keys and what each holds. */
export function shapeOf(value: unknown): string {
  if (Array.isArray(value)) {
    const first = value[0];
    const inner =
      first && typeof first === 'object' && !Array.isArray(first)
        ? `; each looks like an object with keys ${Object.keys(first).slice(0, 10).join(', ')}`
        : first === undefined
          ? ''
          : `; the first is ${typeName(first)}`;
    return `An array of ${num(value.length)}${inner}.`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.entries(value as Record<string, unknown>);
    const shown = keys.slice(0, 12).map(([k, v]) => `${k} (${typeName(v)})`);
    return `An object with ${num(keys.length)} keys: ${shown.join(', ')}${keys.length > 12 ? ', and more' : ''}.`;
  }
  return `A ${typeName(value)}.`;
}

export interface Offload {
  artifactId: string | null;
  size: number;
  summary: string;
}

/** The text model sees in place of a large result: its size, its shape, its start and its end. */
export function summarise(
  text: string,
  size: number,
  artifactId: string,
  truncated: boolean,
  /** The result itself, when it is data: its shape is told from it. */
  shapeValue?: unknown,
): string {
  const lines = text.split('\n').length;
  let shape = `${num(lines)} lines.`;
  if (shapeValue !== undefined) shape = `${shapeOf(shapeValue)} ${num(lines)} lines.`;
  else if (/^\s*[{[]/.test(text)) {
    try {
      shape = `${shapeOf(JSON.parse(text))} ${num(lines)} lines.`;
    } catch {
      // Text that only looks like JSON.
    }
  }
  const head = text.slice(0, HEAD);
  const tail = size > HEAD + TAIL ? text.slice(-TAIL) : '';
  return [
    `[Large result stored aside: ${num(size)} characters. ${shape}${truncated ? ` Only the first ${num(MAX_STORED_CHARS)} characters are kept.` : ''}`,
    'Start:',
    head,
    ...(tail ? ['End:', tail] : []),
    `The full result is stored as ${artifactId}. Read more with ${FETCH_TOOL} {"id":"${artifactId}","offset":0,"length":${FETCH_MAX_CHARS}}, or {"id":"${artifactId}","find":"words"} for the lines that contain them. It can be read in this thread for ${RETENTION_DAYS} days; fetch only what you need.]`,
  ].join('\n');
}

export interface OffloadInput {
  result: unknown;
  /** Characters above which a result is stored aside; 0 sends every result whole. */
  limit: number;
  runId: string;
  threadId: string | null;
  notebookId: string | null;
  callId: string;
  tool: string;
}

/**
 * Store a result aside if it is over the limit and return what the model is sent instead. Null: send it
 * whole (small, switched off, or the store failed).
 */
export async function maybeOffload(store: ToolArtifactStore, i: OffloadInput): Promise<Offload | null> {
  if (i.limit <= 0 || i.tool === FETCH_TOOL) return null;
  const t = textOfResult(i.result);
  if (t.kind === 'binary') {
    // Bytes are never stored or sent: a description of what they are.
    if (t.bytes <= i.limit) return null;
    return {
      artifactId: null,
      size: t.bytes,
      summary: `[Large result not shown: ${t.note}, about ${num(t.bytes)} bytes. It is not text, so it cannot be read here. The person can see it in the thread.]`,
    };
  }
  if (t.text.length <= i.limit) return null;
  const truncated = t.text.length > MAX_STORED_CHARS;
  const content = truncated ? t.text.slice(0, MAX_STORED_CHARS) : t.text;
  try {
    const row = await store.put({
      run_id: i.runId,
      thread_id: i.threadId,
      notebook_id: i.notebookId,
      call_id: i.callId,
      tool: i.tool,
      kind: t.kind,
      size: t.text.length,
      content,
    });
    return {
      artifactId: row.id,
      size: t.text.length,
      summary: summarise(content, t.text.length, row.id, truncated, t.kind === 'json' ? i.result : undefined),
    };
  } catch {
    return null;
  }
}

/* ---- the fetch tool ------------------------------------------------------------- */

const refused = (code: string, title: string, hint: string, status = 403) =>
  new AncileError({ code, title, hint, status, errorClass: 'permanent' });

export const notAvailable = () =>
  refused(
    'offload.not_available',
    'That stored result is not available here: it was cleared after 7 days, or it belongs to another thread or notebook. Run the tool again.',
    `Stored results are kept for ${RETENTION_DAYS} days and can be read only in the thread that made them. Run the tool again to get its result.`,
  );

export const overBudget = () =>
  refused(
    'offload.budget',
    'This run has read as much stored output as it may.',
    `A run may fetch ${FETCH_BUDGET.fetches} times or ${num(FETCH_BUDGET.chars)} characters of stored output. Work from what you have, or ask the person to continue in a new message.`,
    429,
  );

interface FetchArgs {
  id: string;
  offset: number;
  length: number;
  find: string | null;
  /** TX1: a line range, 1-based; read lines instead of characters. */
  fromLine: number | null;
  lines: number;
}

/** A line range returns at most this many lines in one fetch (and FETCH_MAX_CHARS characters). */
export const FETCH_MAX_LINES = 200;

function parseArgs(raw: unknown): FetchArgs {
  const a = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (typeof a.id !== 'string' || !a.id.trim())
    throw refused(
      'offload.bad_args',
      'That fetch needs the id of a stored result.',
      'Give `id`, as written in the summary.',
      400,
    );
  const int = (v: unknown, d: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : d;
  return {
    id: a.id.trim(),
    offset: int(a.offset, 0),
    length: Math.min(Math.max(int(a.length, FETCH_MAX_CHARS), 1), FETCH_MAX_CHARS),
    find: typeof a.find === 'string' && a.find.trim() ? a.find.trim().slice(0, 200) : null,
    fromLine:
      typeof a.from_line === 'number' && Number.isFinite(a.from_line)
        ? Math.max(1, Math.floor(a.from_line))
        : null,
    lines: Math.min(Math.max(int(a.lines, 120), 1), FETCH_MAX_LINES),
  };
}

/** Lines of the stored text that contain `find`, with their line numbers, up to one fetch's worth. */
function matchingLines(content: string, find: string): { text: string; count: number } {
  const needle = find.toLowerCase();
  const out: string[] = [];
  let chars = 0;
  let count = 0;
  const lines = content.split('\n');
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n] as string;
    if (!line.toLowerCase().includes(needle)) continue;
    count++;
    // A very long line is shown around the words, not from its start.
    const at = Math.max(0, line.toLowerCase().indexOf(needle) - 150);
    const shown = `${n + 1}: ${at > 0 ? '…' : ''}${line.slice(at, at + 400)}${line.length > at + 400 ? '…' : ''}`;
    if (chars + shown.length > FETCH_MAX_CHARS) continue;
    out.push(shown);
    chars += shown.length + 1;
  }
  return { text: out.join('\n'), count };
}

/** TX1: the lines `from`..`from + count - 1` of the stored text, numbered, up to one fetch's worth of characters. */
function lineRange(
  content: string,
  from: number,
  count: number,
): { text: string; last: number; total: number } {
  const lines = content.split('\n');
  const out: string[] = [];
  let chars = 0;
  let last = from - 1;
  for (let n = from; n < from + count && n <= lines.length; n++) {
    const shown = `${n}: ${lines[n - 1]}`;
    if (chars + shown.length > FETCH_MAX_CHARS && out.length > 0) break;
    out.push(shown.length > FETCH_MAX_CHARS ? `${shown.slice(0, FETCH_MAX_CHARS)}…` : shown);
    chars += shown.length + 1;
    last = n;
  }
  return { text: out.join('\n'), last, total: lines.length };
}

export function resultFetchTool(
  store: ToolArtifactStore,
  /** TX1: told each time a stored output is opened, so the saver can back off from a tool the model keeps opening. */
  onOpen?: (a: ToolArtifact, runId: string) => void,
): ToolSpec {
  return {
    name: FETCH_TOOL,
    description: `Read part of a large tool result that was stored aside. The summary of that result names its id. Give \`offset\` and \`length\` (at most ${num(FETCH_MAX_CHARS)} characters) for a range, or \`find\` for the lines that contain some words. Works in the thread that made the result, for ${RETENTION_DAYS} days. Each fetch counts toward the run's budget, so fetch only what you need.`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The id in the summary, like rla_….' },
        offset: { type: 'integer', minimum: 0, description: 'First character to read. Default 0.' },
        length: { type: 'integer', minimum: 1, maximum: FETCH_MAX_CHARS },
        find: {
          type: 'string',
          description: 'Words to look for; returns the matching lines with their numbers.',
        },
        from_line: {
          type: 'integer',
          minimum: 1,
          description: 'First line to read (1-based); returns numbered lines. Use with `lines`.',
        },
        lines: {
          type: 'integer',
          minimum: 1,
          maximum: FETCH_MAX_LINES,
          description: 'How many lines to read from from_line. Default 120.',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
    action: 'tool.result_fetch',
    tier: 'auto',
    destructive: false,
    readOnly: true,
    source: { kind: 'builtin' },
    resource(args, scope) {
      const id = typeof (args as { id?: unknown })?.id === 'string' ? (args as { id: string }).id : 'unknown';
      return `result:${scope?.notebookId ?? 'none'}/${id.replace(/[^\w-]/g, '_').slice(0, 64)}`;
    },
    async execute(raw, ctx) {
      const a = parseArgs(raw);
      const row = await store.get(a.id);
      // The same answer for a result that does not exist and one that belongs elsewhere.
      // TX1b: any run of the same thread may read it (a fold from an earlier turn stays reopenable); a result
      // made outside a thread (a flow step, an automation) is still read only by its own run.
      const here = ctx.scope?.threadId ?? null;
      const mine =
        row && (row.thread_id && here ? row.thread_id === here : !!ctx.runId && row.run_id === ctx.runId);
      if (!row || !ctx.runId || !mine || (row.notebook_id ?? null) !== (ctx.scope?.notebookId ?? null))
        throw notAvailable();
      const found = a.find ? matchingLines(row.content, a.find) : null;
      const range = !found && a.fromLine !== null ? lineRange(row.content, a.fromLine, a.lines) : null;
      const text = found ? found.text : range ? range.text : row.content.slice(a.offset, a.offset + a.length);
      if (!(await store.spend(ctx.runId, text.length))) throw overBudget();
      onOpen?.(row, ctx.runId);
      if (range)
        return {
          id: row.id,
          from_line: a.fromLine,
          to_line: range.last,
          total_lines: range.total,
          ...(range.last < range.total && { next_line: range.last + 1 }),
          text: range.text || 'There are no lines there.',
        };
      if (found)
        return {
          id: row.id,
          find: a.find,
          matching_lines: found.count,
          text: found.text || 'No line contains those words.',
        };
      const end = a.offset + text.length;
      return {
        id: row.id,
        offset: a.offset,
        returned: text.length,
        total: row.content.length,
        ...(end < row.content.length && { next_offset: end }),
        text,
      };
    },
  };
}
