/**
 * ------------------------------------------------------------------
 *  Title    |  Sources as tools
 *  Ref      |  ROADMAP.md S1, S3 · docs/sources.md (The model reads
 *           |  your sources itself) · claudecode/mcp-server.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let the model look at a notebook's sources itself:
 *           |  list_sources (titles, summaries, sizes, version),
 *           |  search_sources (its own query, passages with markers)
 *           |  and read_source (a range of one source, at a version).
 *           |  A Claude Code thread has the same abilities through
 *           |  its MCP server; this file holds the code both use.
 *  How      |  The three tools share one budget per turn, in calls and
 *           |  tokens, kept on the turn's SourceTurn (in the
 *           |  checkpoint, so a restart does not give it back). The
 *           |  call that spends the last of it says so; the next is
 *           |  refused in the same words. A query already searched
 *           |  this turn answers "already searched" with the markers
 *           |  it gave, and costs nothing. What a search or read gives
 *           |  is numbered on from the passages given up front, and
 *           |  the numbers are the turn's citations: a read cites the
 *           |  exact version and range it returned. Results leave as
 *           |  text; gateway/convert.ts marks them untrusted.
 *           |  Access is the retrieval rule: the notebook's scope, the
 *           |  sources a scope allows, and linked notebooks only as a
 *           |  context link allows (SourceAccess).
 *  Note     |  In "Read up front" the tools stay declared (the tools
 *           |  block must not change between turns) and answer that
 *           |  the sources are already given.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type ModelTier,
  type RetrievalTrace,
  type SearchHit,
  SOURCE_TOOL_LIMITS,
  SOURCE_TOOLS,
  type Source,
  type SourcesMode,
  TIER_RANK,
} from '@nvx/contracts';
import { searchWithLinks } from '../conductor/links';
import { capPerSource, DEFAULT_LIMITS, type RetrievalLimits, type Retriever } from '../conductor/retrieval';
import type { LinkedNotebook } from '../links/service';
import { logFor } from '../obs/logger';
import type { ToolScope, ToolSpec } from '../tools/registry';
import { citedVersion } from './citations';
import { passageHash } from './integrity';

const log = logFor('source-tools');

/** What a citation needs of the passage it quotes. */
export interface TurnSpan {
  char_start: number;
  char_end: number;
  text: string;
  version?: number | null | undefined;
  /** The hash of the whole range when `text` holds only its start (a read). */
  sha256?: string | undefined;
}

/**
 * What one turn has spent looking at sources, and the passages it gave. Lives on the turn's checkpoint:
 * the tools change it in place, so a restart keeps the count and the numbers.
 */
export interface SourceTurn {
  /** How sources reach the model on this turn, as resolved for its first model. */
  mode: SourcesMode;
  calls: number;
  tokens: number;
  /** The budget-spent sentence has been given. */
  spent: boolean;
  /** Query (normalised) → the markers it gave. */
  searched: Record<string, number[]>;
  /** The last marker given up front; tool passages are numbered on from here. */
  base: number;
  /** Passages given up front, by chunk id: a search that finds one again gives its number. */
  known: Record<string, number>;
  /** The last marker handed out (0: none yet; then base + 1). */
  last: number;
  hits: RetrievalTrace['hits'];
  spans: [number, TurnSpan][];
}

export const newSourceTurn = (mode: SourcesMode, base = 0): SourceTurn => ({
  mode,
  calls: 0,
  tokens: 0,
  spent: false,
  searched: {},
  base,
  known: {},
  last: 0,
  hits: [],
  spans: [],
});

/**
 * How sources reach this turn's model. A model that cannot call tools always gets them up front, whatever
 * the notebook chose. Otherwise the notebook's choice; with none, models that call tools well (balanced
 * tier or better) get both, and smaller ones get them up front.
 */
export function resolveSourcesMode(
  chosen: SourcesMode | null | undefined,
  model: { capabilities: readonly string[] } | undefined,
  tier: ModelTier,
): SourcesMode {
  if (!model?.capabilities.includes('tools')) return 'up_front';
  if (chosen) return chosen;
  return TIER_RANK[tier] >= TIER_RANK.balanced ? 'both' : 'up_front';
}

/**
 * The line in the turn's context block that tells the model it may look at the sources itself. Empty when
 * the sources are given up front only. The tools stay declared either way (the tools block must not move).
 */
export function lookNote(mode: SourcesMode, hadPassages: boolean): string {
  if (mode === 'up_front') return '';
  const how =
    `${SOURCE_TOOLS.list} shows the sources, ${SOURCE_TOOLS.search} finds passages with your own words, and ${SOURCE_TOOLS.read} reads part of one. ` +
    'Each passage they give is numbered: cite what you use by that number in square brackets, like [2], and never invent one.';
  return mode === 'look'
    ? `Nothing was searched for you. The sources of this notebook are yours to look at. ${how}`
    : hadPassages
      ? `You may look further than the passages above. ${how} Their numbers go on from the ones above.`
      : `You may look at the sources yourself. ${how}`;
}

/** Where the person's reading stands for a tool call: what it may touch. */
export interface SourceAccess {
  own: { notebookId: string; title: string | null; sourceIds: string[] | undefined } | null;
  linked: LinkedNotebook[];
  /** The reader keeps its data on this computer (private, or data leaving switched off). */
  localOnly: boolean;
}

export interface SourceToolDeps {
  retriever: Retriever;
  workspaceId: string;
  limits?: RetrievalLimits;
  /** Per turn: calls and tokens (defaults in contracts). */
  budget?: { calls: number; tokens: number };
  /** What this call may read; null when it has no notebook. */
  access(scope: ToolScope | undefined): Promise<SourceAccess>;
  /** A notebook's sources, as Knowledge lists them. */
  sources(notebookId: string): Promise<Source[]>;
  content(sourceId: string, version?: number): Promise<{ markdown: string; version: number }>;
  /** Source ids marked "Always include" in a notebook (the list says they are already in the request). */
  always?(notebookId: string): Promise<string[]>;
}

/* ---- Shared text: used by the Claude Code server too ----------------------- */

export const PASSAGE_CHARS = 1_800;

export interface Passage {
  marker: number;
  hit: SearchHit;
}

/** Passages as the model reads them. */
export function formatPassages(passages: Passage[]): string {
  return passages
    .map(({ marker, hit: h }) => {
      const where = [
        h.source_title,
        h.page != null ? `page ${h.page}` : null,
        h.heading_path.length ? h.heading_path.join(' › ') : null,
      ]
        .filter(Boolean)
        .join(' · ');
      const body = h.text.length > PASSAGE_CHARS ? `${h.text.slice(0, PASSAGE_CHARS)}…` : h.text;
      return `[${marker}] ${where} (source ${h.source_id}, chunk ${h.chunk_id})\n"""\n${body.replace(/"""/g, '"​""')}\n"""`;
    })
    .join('\n\n');
}

const n = (x: number) => x.toLocaleString('en-GB');

/** The part of a source a read gives, with the line that says where it sits. */
export function readWindow(
  markdown: string,
  offset: number,
  limit: number,
): { part: string; start: number; end: number; head: string } {
  const start = Math.min(Math.max(0, Math.floor(offset)), markdown.length);
  const part = markdown.slice(start, start + limit);
  const end = start + part.length;
  const more = end < markdown.length ? ` (read on with offset ${end})` : '';
  return {
    part,
    start,
    end,
    head: `Characters ${n(start)}–${n(end)} of ${n(markdown.length)}${more}.`,
  };
}

const approxTokens = (chars: number) => Math.ceil(chars / 4);
const tokensOf = (s: string) => approxTokens(s.length);

/** A query as compared for "already searched": case, spacing and trailing marks do not make a new one. */
export const normaliseQuery = (q: string): string =>
  q
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s.?!]+$/g, '')
    .trim();

const SPENT = (calls: number) =>
  `You have used what you may spend on looking at sources in this turn (${calls} looks). Answer with what you have, and say plainly what you could not check.`;
const LAST = ' That was your last look in this turn: the budget for looking at sources is spent. Answer now.';

/** Whether the budget allows another look; the refusal when it does not. */
function allow(turn: SourceTurn, budget: { calls: number; tokens: number }): string | null {
  if (turn.calls >= budget.calls || turn.tokens >= budget.tokens) {
    turn.spent = true;
    return SPENT(turn.calls);
  }
  return null;
}

/** Charge a look; the sentence to append when it used the last of the budget. */
function charge(turn: SourceTurn, budget: { calls: number; tokens: number }, tokens: number): string {
  turn.calls += 1;
  turn.tokens += tokens;
  if (turn.calls >= budget.calls || turn.tokens >= budget.tokens) {
    turn.spent = true;
    return LAST;
  }
  return '';
}

/** Tokens left of the budget, for a read that must not pass it. */
const leftTokens = (turn: SourceTurn, budget: { tokens: number }) => Math.max(0, budget.tokens - turn.tokens);

/* ---- Numbering ------------------------------------------------------------- */

function nextMarker(turn: SourceTurn): number {
  turn.last = Math.max(turn.last, turn.base) + 1;
  return turn.last;
}

const readId = (sourceId: string, version: number, start: number, end: number) =>
  `${sourceId}:${version}:r${start}-${end}`;

/** Give a search hit its marker (the one it already has if this turn gave it before). */
function markHit(turn: SourceTurn, h: SearchHit, via?: LinkedNotebook): number {
  const upFront = turn.known[h.chunk_id];
  if (upFront) return upFront;
  const seen = turn.hits.find((x) => x.chunk_id === h.chunk_id);
  if (seen) return seen.marker;
  const marker = nextMarker(turn);
  turn.hits.push({
    marker,
    kind: h.kind,
    chunk_id: h.chunk_id,
    source_id: h.source_id,
    source_title: h.source_title,
    page: h.page,
    score: h.score,
    rerank_score: h.rerank_score,
    ranks: h.ranks,
    cited: false,
    ...(via && { via: { link_id: via.linkId, notebook_id: via.notebookId, notebook_title: via.title } }),
  });
  turn.spans.push([
    marker,
    {
      char_start: h.char_start,
      char_end: h.char_end,
      text: h.text,
      version: h.kind === 'chunk' ? citedVersion(h) : null,
    },
  ]);
  return marker;
}

/** Give a range read its marker; reading the same range of the same version again gives the same one. */
function markRead(
  turn: SourceTurn,
  r: {
    sourceId: string;
    title: string;
    version: number;
    start: number;
    end: number;
    text: string;
    via?: LinkedNotebook | undefined;
  },
): number {
  const id = readId(r.sourceId, r.version, r.start, r.end);
  const seen = turn.hits.find((x) => x.chunk_id === id);
  if (seen) return seen.marker;
  const marker = nextMarker(turn);
  turn.hits.push({
    marker,
    kind: 'chunk',
    chunk_id: id,
    source_id: r.sourceId,
    source_title: r.title,
    page: null,
    score: 1,
    rerank_score: null,
    ranks: { vector: null, text: null },
    cited: false,
    ...(r.via && {
      via: { link_id: r.via.linkId, notebook_id: r.via.notebookId, notebook_title: r.via.title },
    }),
  });
  turn.spans.push([
    marker,
    {
      char_start: r.start,
      char_end: r.end,
      // A long range keeps its start and its hash: the whole text is in the source, at that version.
      text: r.text.length > 400 ? r.text.slice(0, 400) : r.text,
      version: r.version,
      sha256: passageHash(r.text),
    },
  ]);
  return marker;
}

/** The turn's tool passages merged into what retrieval gave up front, for citations and the Why view. */
export function withToolPassages<
  G extends { trace: RetrievalTrace; spans: [number, TurnSpan][]; block: string },
>(grounding: G | null | undefined, turn: SourceTurn | undefined, notebookId: string | null): G | null {
  if (!turn?.hits.length) return grounding ?? null;
  const base: RetrievalTrace = grounding?.trace ?? {
    query: '',
    notebook_id: notebookId,
    mode: 'hybrid',
    embedder: null,
    ms: 0,
    hits: [],
    invalid_markers: 0,
    grounded: false,
  };
  const have = new Set(base.hits.map((h) => h.marker));
  const hits = [...base.hits, ...turn.hits.filter((h) => !have.has(h.marker))];
  const spans = [...(grounding?.spans ?? []), ...turn.spans.filter(([m]) => !have.has(m))];
  return { block: '', ...(grounding ?? {}), trace: { ...base, hits }, spans } as G;
}

/* ---- The tools -------------------------------------------------------------- */

const upFront = () =>
  'This notebook gives you its sources up front, in the context block of the question, so there is nothing to look up. Answer from those passages.';

const noNotebook = () => 'This thread is not in a notebook and has no linked notebook, so it has no sources.';

interface Reach {
  notebookId: string;
  title: string | null;
  sourceIds: string[] | undefined;
  via?: LinkedNotebook;
}

const reachOf = (a: SourceAccess): Reach[] => [
  ...(a.own ? [{ notebookId: a.own.notebookId, title: a.own.title, sourceIds: a.own.sourceIds }] : []),
  ...a.linked.map(
    (l) => ({ notebookId: l.notebookId, title: l.title, sourceIds: l.sourceIds, via: l }) as Reach,
  ),
];

const kb = (bytes: number | null): string =>
  bytes == null ? '' : bytes < 1024 ? `${bytes} B` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** One source in a list, and what the list says about where it is from. */
export interface ListedSource {
  source: Source;
  /** The linked notebook it is lent by. */
  linked?: string;
  always?: boolean;
}

/** The list a model reads: id, title, version, size, pages and a short summary for each ready source. */
export function listText(entries: ListedSource[]): string {
  const ready = entries.filter((e) => e.source.status === 'ready');
  const lines: string[] = [];
  let chars = 0;
  for (const { source: s, linked, always } of ready) {
    const bits = [
      s.version > 0 ? `version ${s.version}` : null,
      kb(s.bytes),
      s.pages ? `${s.pages} pages` : null,
      always ? 'always included' : null,
      linked ? `linked notebook "${linked}"` : null,
    ].filter(Boolean);
    const summary = s.summary ? `\n  ${clip(s.summary.replace(/\s+/g, ' ').trim(), 220)}` : '';
    const line = `- ${s.id}: ${clip(s.title.replace(/\s+/g, ' '), 120)} (${bits.join(', ')})${summary}`;
    // A list stays under the size at which a tool result is stored aside, so the model reads it whole.
    if (lines.length && chars + line.length > SOURCE_TOOL_LIMITS.resultChars) break;
    chars += line.length + 1;
    lines.push(line);
  }
  const shown = lines;
  const notReady = entries.length - ready.length;
  if (!shown.length) return 'No source here is ready to read yet.';
  return [
    `${n(ready.length)} source${ready.length === 1 ? '' : 's'}${notReady ? `, ${n(notReady)} still being read` : ''}:`,
    ...lines,
    ...(ready.length > shown.length
      ? [`(${n(ready.length - shown.length)} more; search to find them.)`]
      : []),
  ].join('\n');
}

/**
 * Whether a thread has at least one source it may read: a source of its notebook (within the scope's list) or of
 * a linked notebook (within the link's), not switched off for questions. A notebook that cannot be listed counts
 * as having none; a failure to list is not an answer, so the caller offers the tools.
 */
export async function anyReadableSource(
  access: SourceAccess,
  list: (notebookId: string) => Promise<Source[]>,
): Promise<boolean> {
  for (const r of reachOf(access)) {
    const found = await list(r.notebookId);
    if (found.some((s) => s.context_level !== 'off' && (!r.sourceIds || r.sourceIds.includes(s.id))))
      return true;
  }
  return false;
}

export function sourceTools(deps: SourceToolDeps): ToolSpec[] {
  const budget = deps.budget ?? { calls: SOURCE_TOOL_LIMITS.calls, tokens: SOURCE_TOOL_LIMITS.tokens };
  const limits = deps.limits ?? DEFAULT_LIMITS;

  const base = {
    action: 'knowledge.search',
    tier: 'auto' as const,
    destructive: false,
    readOnly: true,
    source: { kind: 'builtin' as const },
    resource: (_args: unknown, scope?: ToolScope) => `notebook:${scope?.notebookId ?? 'none'}`,
  };

  /** The sources each reachable notebook lists that a call may touch (ready, on, within the scope's list). */
  async function visible(reach: Reach[]): Promise<{ s: Source; r: Reach }[]> {
    const lists = await Promise.all(
      reach.map(async (r) => {
        try {
          return (await deps.sources(r.notebookId)).map((s) => ({ s, r }));
        } catch (err) {
          // A linked notebook that cannot be read is left out, as retrieval does; the thread's own is an error.
          if (r.via) {
            log.warn({ err, link: r.via.linkId }, 'a linked notebook could not be listed; left out');
            return [];
          }
          throw err;
        }
      }),
    );
    const seen = new Set<string>();
    return lists.flat().filter(({ s, r }) => {
      if (seen.has(s.id)) return false;
      if (r.sourceIds && !r.sourceIds.includes(s.id)) return false;
      if (s.context_level === 'off') return false;
      seen.add(s.id);
      return true;
    });
  }

  const fail = (err: unknown): string => {
    if (err instanceof AncileError) return `${err.title}. ${err.hint}`;
    log.warn({ err }, 'a source tool failed');
    return 'The sources could not be reached just now. Try again, or answer from what you have.';
  };

  const turnOf = (scope: ToolScope | undefined): SourceTurn | null => scope?.sources ?? null;

  const list: ToolSpec = {
    ...base,
    name: SOURCE_TOOLS.list,
    description:
      "List this notebook's sources: id, title, version, size and a short summary. Use it to decide which source to search or read. Sources marked always included are already in your context.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async execute(_args, ctx) {
      const turn = turnOf(ctx.scope);
      if (!turn) return noNotebook();
      if (turn.mode === 'up_front') return upFront();
      const refused = allow(turn, budget);
      if (refused) return refused;
      try {
        const access = await deps.access(ctx.scope);
        const reach = reachOf(access);
        if (!reach.length) return noNotebook();
        const all = await visible(reach);
        const alwaysBy = new Map<string, Set<string>>();
        for (const r of reach)
          if (!r.via && deps.always) alwaysBy.set(r.notebookId, new Set(await deps.always(r.notebookId)));
        const text = listText(
          all.map(({ s, r }) => ({
            source: s,
            ...(r.via && { linked: r.via.title }),
            always: alwaysBy.get(r.notebookId)?.has(s.id) === true,
          })),
        );
        return text + charge(turn, budget, tokensOf(text));
      } catch (err) {
        return fail(err);
      }
    },
  };

  const search: ToolSpec = {
    ...base,
    name: SOURCE_TOOLS.search,
    description:
      "Search this notebook's sources with your own query. Returns numbered passages; cite one you use by its [n] marker exactly as returned. Searching the same words again returns nothing new, so change the words.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to look for' },
        k: {
          type: 'integer',
          minimum: 1,
          maximum: SOURCE_TOOL_LIMITS.searchMaxK,
          description: `How many passages (default ${SOURCE_TOOL_LIMITS.searchK}). Each source gives only a few.`,
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    async execute(args, ctx) {
      const turn = turnOf(ctx.scope);
      if (!turn) return noNotebook();
      if (turn.mode === 'up_front') return upFront();
      const a = (args ?? {}) as { query?: unknown; k?: unknown };
      const query = typeof a.query === 'string' ? a.query.trim().slice(0, 2_000) : '';
      if (!query) return 'Give a query: the words to look for in the sources.';
      const key = normaliseQuery(query);
      // The same words again: no search, no cost, and the markers it gave before.
      const earlier = turn.searched[key];
      if (earlier) {
        return earlier.length
          ? `Already searched for this in this turn. It gave ${earlier.map((m) => `[${m}]`).join(' ')}, which you have. Change the words to look for something else.`
          : 'Already searched for this in this turn and nothing matched. Change the words to look for something else.';
      }
      const refused = allow(turn, budget);
      if (refused) return refused;
      const k =
        typeof a.k === 'number'
          ? Math.min(Math.max(Math.floor(a.k), 1), SOURCE_TOOL_LIMITS.searchMaxK)
          : Math.min(limits.k, SOURCE_TOOL_LIMITS.searchK);
      try {
        const access = await deps.access(ctx.scope);
        const reach = reachOf(access);
        if (!reach.length) return noNotebook();
        const { response, via } = await searchWithLinks({
          retriever: deps.retriever,
          workspaceId: deps.workspaceId,
          query,
          limits: { k, perSource: limits.perSource },
          own: access.own ? { notebookId: access.own.notebookId, sourceIds: access.own.sourceIds } : null,
          linked: access.linked,
          localOnly: access.localOnly,
        });
        const hits = capPerSource(response.hits, k, limits.perSource);
        const byLink = new Map(access.linked.map((l) => [l.linkId, l] as const));
        // Fit the answer in what is left of the budget: passages that do not fit are not given.
        const room = leftTokens(turn, budget);
        const given: Passage[] = [];
        let used = 0;
        let chars = 0;
        for (const h of hits) {
          const t = tokensOf(h.text.length > PASSAGE_CHARS ? h.text.slice(0, PASSAGE_CHARS) : h.text) + 40;
          if (given.length && (used + t > room || chars + h.text.length > SOURCE_TOOL_LIMITS.resultChars))
            break;
          used += t;
          chars += Math.min(h.text.length, PASSAGE_CHARS) + 120;
          const v = via.get(h.chunk_id);
          const named = v
            ? { ...h, source_title: `${h.source_title} (linked notebook "${v.notebook_title}")` }
            : h;
          given.push({ marker: markHit(turn, named, v ? byLink.get(v.link_id) : undefined), hit: named });
        }
        turn.searched[key] = given.map((g) => g.marker);
        const text = given.length
          ? formatPassages(given)
          : `Nothing in the sources of ${access.own?.title ?? 'this notebook'} matches that. Try other words.`;
        return text + charge(turn, budget, tokensOf(text));
      } catch (err) {
        return fail(err);
      }
    },
  };

  const read: ToolSpec = {
    ...base,
    name: SOURCE_TOOLS.read,
    description: `Read part of one source in full (Markdown), a range at a time. Give the source id from list_sources or a search passage. Reading is numbered like a search passage: cite it by its [n] marker, which names the version and range you read. Give version to read an earlier one.`,
    inputSchema: {
      type: 'object',
      properties: {
        source_id: { type: 'string' },
        offset: { type: 'integer', minimum: 0, description: 'Character to start at (default 0)' },
        limit: {
          type: 'integer',
          minimum: 500,
          maximum: SOURCE_TOOL_LIMITS.readMaxChars,
          description: `Characters to read (default ${SOURCE_TOOL_LIMITS.readChars})`,
        },
        version: {
          type: 'integer',
          minimum: 1,
          description: 'An earlier version (default: the current one)',
        },
      },
      required: ['source_id'],
      additionalProperties: false,
    },
    async execute(args, ctx) {
      const turn = turnOf(ctx.scope);
      if (!turn) return noNotebook();
      if (turn.mode === 'up_front') return upFront();
      const a = (args ?? {}) as { source_id?: unknown; offset?: unknown; limit?: unknown; version?: unknown };
      const sourceId = typeof a.source_id === 'string' ? a.source_id.trim() : '';
      if (!sourceId) return 'Give the id of the source to read (list_sources shows them).';
      const refused = allow(turn, budget);
      if (refused) return refused;
      try {
        const access = await deps.access(ctx.scope);
        const reach = reachOf(access);
        if (!reach.length) return noNotebook();
        const found = (await visible(reach)).find(({ s }) => s.id === sourceId);
        if (!found) return 'That source is not in this notebook, or it is switched off for questions.';
        if (found.s.status !== 'ready')
          return 'That source is still being read. Try another, or answer without it.';
        const version = typeof a.version === 'number' && a.version >= 1 ? Math.floor(a.version) : undefined;
        let doc: { markdown: string; version: number };
        try {
          doc = await deps.content(sourceId, version);
        } catch (err) {
          if (err instanceof AncileError && version !== undefined)
            return `Version ${version} of that source cannot be read: ${err.title}. Read the current version instead.`;
          throw err;
        }
        const left = leftTokens(turn, budget);
        const cap = Math.min(
          typeof a.limit === 'number'
            ? Math.min(Math.max(Math.floor(a.limit), 500), SOURCE_TOOL_LIMITS.readMaxChars)
            : SOURCE_TOOL_LIMITS.readChars,
          // A read never passes the budget: it is cut to what is left.
          left * 4,
        );
        if (cap < 500) {
          turn.spent = true;
          return SPENT(turn.calls);
        }
        const w = readWindow(doc.markdown, typeof a.offset === 'number' ? a.offset : 0, cap);
        if (!w.part)
          return `That source has ${n(doc.markdown.length)} characters; offset ${n(w.start)} is past the end.`;
        const marker = markRead(turn, {
          sourceId,
          title: found.s.title,
          version: doc.version,
          start: w.start,
          end: w.end,
          text: w.part,
          via: found.r.via,
        });
        const where = [
          found.s.title,
          `version ${doc.version}`,
          found.r.via ? `linked notebook "${found.r.via.title}"` : null,
        ]
          .filter(Boolean)
          .join(' · ');
        const text = `[${marker}] ${where}\n${w.head}\n"""\n${w.part.replace(/"""/g, '"​""')}\n"""`;
        return text + charge(turn, budget, tokensOf(text));
      } catch (err) {
        return fail(err);
      }
    },
  };

  return [list, search, read];
}
