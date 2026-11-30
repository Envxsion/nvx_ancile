/**
 * ------------------------------------------------------------------
 *  Title    |  NVX Ancile's MCP server for Claude Code
 *  Ref      |  docs/claude-code.md (Sources and citations) · lab/mcp-server.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Give a live Claude Code session the notebook's sources
 *           |  as its primary sources (search, read a source), what
 *           |  Ancile remembers, and the tools of every MCP server Core
 *           |  hosts, as one MCP server ("ancile" in the session's
 *           |  config). The session never holds a hosted server's
 *           |  secrets.
 *  How      |  Streamable HTTP at /mcp/claude, stateless (a fresh
 *           |  server per request, JSON answers), outside the browser
 *           |  guard. Each session gets a token for its own thread:
 *           |  "<thread id>.<HMAC of it under a per-boot secret>", so a
 *           |  call always knows its thread and notebook and cannot
 *           |  claim another. Every call is checked by the gate as
 *           |  agent:claude-code on its real arguments: the knowledge
 *           |  tools read the thread's notebook; a hosted tool on its
 *           |  own action, resource and tier, where "ask" runs only on
 *           |  the one-call pass the person's approval of that call
 *           |  left (the PreToolUse ask in claudecode/live.ts).
 *           |  search numbers its passages on from the turn's earlier
 *           |  searches and hands them to the live turn, so the answer's
 *           |  [n] markers become citations.
 *  Note     |  TODO(phase-3): push tools/list_changed (needs sessions,
 *           |  as /mcp/lab keeps); a session sees hosted servers added
 *           |  later on its next start.
 * ------------------------------------------------------------------
 */

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  CallToolRequestSchema,
  type CallToolResult,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { SearchHit, SearchResponse, Source } from '@nvx/contracts';
import { searchWithLinks } from '../conductor/links';
import { capPerSource, DEFAULT_LIMITS, fetchK, type RetrievalLimits } from '../conductor/retrieval';
import { currentContext, newTraceId, type RequestContext } from '../context';
import { formatPassages, listText, type Passage, readWindow } from '../knowledge/source-tools';
import type { LabPasses } from '../lab/hosted';
import { hostedTool, hostedTools } from '../lab/hosted';
import type { LinkedNotebook } from '../links/service';
import { logFor } from '../obs/logger';
import { startSpan } from '../obs/spans';
import { hashArgs } from '../permissions/argsHash';
import type { DecisionResult } from '../permissions/decide';
import type { Gate } from '../permissions/gate';
import type { ToolRegistry, ToolSpec } from '../tools/registry';
import { CLAUDE_CODE_PRINCIPAL } from './permission-map';

const log = logFor('claude-mcp');

const READ_CHARS = 20_000;

// The text a source tool gives is the same for every thread (knowledge/source-tools.ts).
export { formatPassages, type Passage };

export interface ClaudeMcpDeps {
  /** Per-boot secret the session tokens are made with. */
  secret: string;
  /**
   * Who is asking, as the gate sees it. Claude Code by default; the engine proxy (mcp/engine-proxy.ts, EH1e)
   * serves the same code to Codex and the ACP engines under `agent:acp:<engine>`.
   */
  principal?: string;
  /** What the person calls the caller, for the 401 and the log ("Claude Code" by default). */
  who?: string;
  /**
   * EH1f: raise the approval card for a call the gate said "ask" about, and hold the call until it is answered.
   * Absent (Claude Code): an ask runs only on the one-call pass its own approval left.
   */
  ask?(
    threadId: string,
    a: {
      name: string;
      args: Record<string, unknown>;
      action: string;
      decision: DecisionResult;
      recheck: () => Promise<{ reason?: string } | null>;
      signal: AbortSignal;
    },
  ): Promise<{ allow: boolean; reason?: string }>;
  registry: Pick<ToolRegistry, 'list' | 'get'>;
  gate: Gate;
  passes: LabPasses;
  userId: string;
  workspaceId: string;
  version: string;
  /** The thread's notebook (null when it has none), or null for an unknown thread. */
  thread(threadId: string): Promise<{ notebookId: string | null; notebookTitle: string | null } | null>;
  search(q: { notebookId: string; query: string; k: number; sourceIds?: string[] }): Promise<SearchResponse>;
  notebookSources(notebookId: string): Promise<{ id: string; title: string }[]>;
  /** The full list (summaries, sizes, version) for list_sources; absent: titles only. */
  sourceList?(notebookId: string): Promise<Source[]>;
  sourceContent(sourceId: string): Promise<{ markdown: string }>;
  memorySearch?(q: string, limit: number): Promise<{ path: string; text: string; score: number }[]>;
  /** The live turn takes the passages and numbers them; absent or null: numbered from 1. */
  passages?(threadId: string, hits: SearchHit[]): Passage[] | null;
  /** The live turn's trace, so calls show under it. */
  traceOf?(threadId: string): RequestContext | null;
  /** Source ids the turn is grounded on (the send's source_ids), if any. */
  sourceIdsOf?(threadId: string): string[] | null;
  /** Passages one source may give one search, and the default k (config/retrieval.yaml). */
  limits?: RetrievalLimits;
  /**
   * Notebooks this thread may read through context links, checked for Claude
   * Code as the reader (docs/notebooks.md). Their passages name the notebook.
   */
  linkedNotebooks?(threadId: string): Promise<LinkedNotebook[]>;
}

const text = (t: string, isError = false): CallToolResult => ({
  content: [{ type: 'text', text: t }],
  ...(isError && { isError }),
});

const json = (status: number, message: string) =>
  new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }), {
    status,
    headers: { 'content-type': 'application/json', 'www-authenticate': 'Bearer realm="nvx-ancile-claude"' },
  });

function inputSchemaOf(t: ToolSpec): { type: 'object'; [k: string]: unknown } {
  const s = t.inputSchema as { type?: unknown } | null | undefined;
  if (s && typeof s === 'object' && s.type === 'object') return s as { type: 'object' };
  return { type: 'object', properties: {} };
}

/** The token a session for this thread carries. */
export function threadToken(secret: string, threadId: string): string {
  return `${threadId}.${createHmac('sha256', secret).update(threadId).digest('base64url')}`;
}

/** The thread a token is for, or null. */
export function tokenThread(secret: string, token: string): string | null {
  const at = token.lastIndexOf('.');
  if (at <= 0) return null;
  const threadId = token.slice(0, at);
  const want = Buffer.from(threadToken(secret, threadId));
  const got = Buffer.from(token);
  return want.length === got.length && timingSafeEqual(want, got) ? threadId : null;
}

const KNOWLEDGE_TOOLS = [
  {
    name: 'list_sources',
    description:
      "List this notebook's sources: id, title, version, size and a short summary. Use it to decide which source to search or read.",
    inputSchema: { type: 'object' as const, properties: {} },
  },
  {
    name: 'search',
    description:
      "Search this notebook's sources in NVX Ancile (its primary sources). Returns numbered passages; cite a passage you use by its [n] marker exactly as returned.",
    inputSchema: {
      type: 'object' as const,
      properties: {
        query: { type: 'string', description: 'What to look for' },
        k: {
          type: 'integer',
          minimum: 1,
          maximum: 20,
          description:
            'How many passages (default 8). Each source gives only a few, so one cannot fill them all.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_source',
    description:
      "Read one of this notebook's sources in full (Markdown), a part at a time. Use the source id a search passage names.",
    inputSchema: {
      type: 'object' as const,
      properties: {
        source_id: { type: 'string' },
        offset: { type: 'integer', minimum: 0, description: 'Character to start at (default 0)' },
        limit: {
          type: 'integer',
          minimum: 1000,
          maximum: 60000,
          description: 'Characters to read (default 20000)',
        },
      },
      required: ['source_id'],
    },
  },
  {
    name: 'memory_search',
    description: 'Search what NVX Ancile remembers about the user, their projects and past lessons.',
    inputSchema: {
      type: 'object' as const,
      properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 30 } },
      required: ['query'],
    },
  },
];

export class ClaudeMcpEndpoint {
  constructor(private readonly deps: ClaudeMcpDeps) {}

  readonly handle = async (req: Request): Promise<Response> => {
    const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
    const threadId = token ? tokenThread(this.deps.secret, token) : null;
    if (!threadId)
      return json(
        401,
        `This endpoint is for ${this.deps.who ?? 'Claude Code'} sessions run by NVX Ancile only.`,
      );
    if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return json(400, 'Parse error: the body is not JSON.');
    }
    const server = this.serverFor(threadId);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(req, { parsedBody: body });
    } finally {
      void server.close().catch(() => undefined);
    }
  };

  private serverFor(threadId: string): Server {
    const { deps } = this;
    const server = new Server({ name: 'nvx-ancile', version: deps.version }, { capabilities: { tools: {} } });

    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        ...KNOWLEDGE_TOOLS.filter((t) => t.name !== 'memory_search' || deps.memorySearch),
        ...hostedTools(deps.registry).map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: inputSchemaOf(t),
          annotations: {
            destructiveHint: t.destructive,
            ...(t.readOnly !== undefined && { readOnlyHint: t.readOnly }),
          },
        })),
      ],
    }));

    server.setRequestHandler(CallToolRequestSchema, async (request, extra): Promise<CallToolResult> => {
      const name = request.params.name;
      const args = (request.params.arguments ?? {}) as Record<string, unknown>;
      const parent = deps.traceOf?.(threadId) ?? currentContext() ?? null;
      const span = startSpan(
        `mcp ancile.${name}`,
        'server',
        { tool: name, thread_id: threadId },
        {
          parent: parent ?? undefined,
        },
      );
      try {
        const out = await this.call(threadId, name, args, extra.signal, parent?.traceId ?? newTraceId());
        span.end(out.isError ? 'error' : 'ok');
        return out;
      } catch (err) {
        span.end('error', { error: (err as Error).message });
        return text((err as Error).message || `${name} failed`, true);
      }
    });
    return server;
  }

  private async check(
    threadId: string,
    notebookId: string | null,
    a: Parameters<ClaudeMcpEndpoint['request']>[2],
    traceId: string,
  ) {
    return this.deps.gate.check(this.request(threadId, notebookId, a, traceId));
  }

  private request(
    threadId: string,
    notebookId: string | null,
    a: {
      action: string;
      resource: string;
      tier: 'auto' | 'gated' | 'critical';
      destructive: boolean;
      /** A hosted tool's own name and the arguments of this call: the floors read them as data. */
      tool?: string;
      args?: unknown;
    },
    traceId: string,
  ) {
    return {
      userId: this.deps.userId,
      principal: this.deps.principal ?? CLAUDE_CODE_PRINCIPAL,
      action: a.action,
      resource: a.resource,
      toolTier: a.tier,
      destructive: a.destructive,
      scope: { threadId, notebookId, workspaceId: this.deps.workspaceId },
      runId: null,
      traceId,
      ...(a.tool && { tool: a.tool }),
      ...(a.args !== undefined && { args: a.args }),
    };
  }

  private async call(
    threadId: string,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
    traceId: string,
  ): Promise<CallToolResult> {
    const { deps } = this;
    const t = await deps.thread(threadId);
    if (!t) return text('This thread is no longer in NVX Ancile.', true);
    const notebookId = t.notebookId;
    const denied = (d: { outcome: string; reason?: string; via?: string; policyId?: string }) =>
      d.via === 'policy'
        ? `Not allowed: a policy blocks this (${d.policyId ?? 'policy'}).`
        : `Not allowed: ${d.reason ?? 'NVX Ancile said no'}`;

    if (name === 'search' || name === 'read_source' || name === 'list_sources') {
      const linked = (await deps.linkedNotebooks?.(threadId).catch(() => [])) ?? [];
      const first = notebookId ?? linked[0]?.notebookId ?? null;
      if (!first) return text('This thread is not in a notebook, so it has no sources to search.', true);
      const d = await this.check(
        threadId,
        notebookId,
        { action: 'knowledge.search', resource: `notebook:${first}`, tier: 'auto', destructive: false },
        traceId,
      );
      if (d.outcome === 'deny') return text(denied(d), true);
      if (d.outcome === 'ask') return text('Searching the sources needs your approval in NVX Ancile.', true);
      if (name === 'list_sources') {
        const own = notebookId
          ? deps.sourceList
            ? (await deps.sourceList(notebookId)).map((source) => ({ source }))
            : (await deps.notebookSources(notebookId)).map((x) => ({
                source: {
                  id: x.id,
                  title: x.title,
                  status: 'ready',
                  version: 0,
                  bytes: null,
                  pages: null,
                  summary: null,
                } as unknown as Source,
              }))
          : [];
        const lent = (
          await Promise.all(
            linked.map(async (l) =>
              (deps.sourceList ? await deps.sourceList(l.notebookId) : [])
                .filter((x) => !l.sourceIds || l.sourceIds.includes(x.id))
                .map((source) => ({ source, linked: l.title })),
            ),
          )
        ).flat();
        const all = [...own.filter((e) => e.source.context_level !== 'off'), ...lent];
        return text(all.length ? listText(all) : 'No source here is ready to read yet.');
      }
      if (name === 'search') {
        const query = typeof args.query === 'string' ? args.query.trim().slice(0, 2000) : '';
        if (!query) return text('Give a query.', true);
        const limits = deps.limits ?? DEFAULT_LIMITS;
        const k =
          typeof args.k === 'number' ? Math.min(Math.max(Math.floor(args.k), 1), 20) : Math.min(limits.k, 20);
        const sourceIds = deps.sourceIdsOf?.(threadId) ?? undefined;
        // The thread's own notebook and every notebook linked to it, ranked together.
        const { response: found, via } = await searchWithLinks({
          retriever: {
            search: (q) =>
              deps.search({
                notebookId: q.notebookId,
                query: q.query,
                k: fetchK(q.k, limits.perSource),
                ...(q.sourceIds?.length && { sourceIds: q.sourceIds }),
              }),
          },
          workspaceId: deps.workspaceId,
          query,
          limits: { k, perSource: limits.perSource },
          own: notebookId ? { notebookId, sourceIds } : null,
          linked,
        });
        // One huge source cannot fill the answer: at most perSource passages from each.
        const res = {
          ...found,
          hits: capPerSource(found.hits, k, limits.perSource).map((h) => {
            const v = via.get(h.chunk_id);
            // A linked passage names its notebook, so the citation it becomes names it too.
            return v
              ? { ...h, source_title: `${h.source_title} (linked notebook "${v.notebook_title}")` }
              : h;
          }),
        };
        if (!res.hits.length)
          return text(`Nothing in the sources of ${t.notebookTitle ?? 'this notebook'} matches that.`);
        const passages =
          deps.passages?.(threadId, res.hits) ?? res.hits.map((hit, i) => ({ marker: i + 1, hit }));
        return text(formatPassages(passages));
      }
      const sourceId = typeof args.source_id === 'string' ? args.source_id : '';
      const inNotebook =
        !!notebookId && (await deps.notebookSources(notebookId)).some((s) => s.id === sourceId);
      const inLinked =
        !inNotebook &&
        (
          await Promise.all(
            linked.map(async (l) =>
              l.sourceIds
                ? l.sourceIds.includes(sourceId)
                : (await deps.notebookSources(l.notebookId)).some((s) => s.id === sourceId),
            ),
          )
        ).some(Boolean);
      if (!inNotebook && !inLinked) return text('That source is not in this notebook.', true);
      const { markdown } = await deps.sourceContent(sourceId);
      const offset = typeof args.offset === 'number' ? Math.max(0, Math.floor(args.offset)) : 0;
      const limit =
        typeof args.limit === 'number'
          ? Math.min(Math.max(Math.floor(args.limit), 1000), 60_000)
          : READ_CHARS;
      const w = readWindow(markdown, offset, limit);
      return text(`${w.head}\n\n${w.part}`);
    }

    if (name === 'memory_search') {
      if (!deps.memorySearch) return text('Memory is not available.', true);
      const d = await this.check(
        threadId,
        notebookId,
        { action: 'memory.read', resource: 'memory:all', tier: 'auto', destructive: false },
        traceId,
      );
      if (d.outcome !== 'allow') return text(d.outcome === 'deny' ? denied(d) : 'Needs your approval.', true);
      const query = typeof args.query === 'string' ? args.query.slice(0, 500) : '';
      const hits = await deps.memorySearch(query, typeof args.limit === 'number' ? args.limit : 10);
      return text(
        hits.length
          ? hits.map((h) => `- ${h.text} (${h.path})`).join('\n')
          : 'Nothing remembered matches that.',
      );
    }

    const spec = hostedTool(deps.registry, name);
    if (!spec)
      return text(
        `There is no tool called "${name}" in NVX Ancile now. Its server may have been removed or be disconnected.`,
        true,
      );
    // CD1a: a tool that works in the notebook's project folder (the code tools) is told which notebook, and fills it in.
    const base = { workspaceId: deps.workspaceId, threadId, ...(notebookId && { notebookId }) };
    const scope = spec.scoped ? await spec.scoped(base) : { workspaceId: deps.workspaceId };
    const d = await this.check(
      threadId,
      notebookId,
      {
        action: spec.action,
        resource: spec.resource(args, scope),
        tier: spec.tier,
        destructive: spec.destructive,
        tool: spec.name,
        args,
      },
      traceId,
    );
    if (d.outcome === 'deny') return text(denied(d), true);
    if (d.outcome === 'ask') {
      // The pass is for the arguments that were approved, not for the tool: other arguments ask again.
      const passed = deps.passes.take(spec.name, { argsHash: hashArgs(args ?? {}, spec.volatileArgs) });
      if (!passed && deps.ask) {
        // EH1f: no pass, so the same card any other ask raises, and the call waits for the answer.
        const req = this.request(
          threadId,
          notebookId,
          {
            action: spec.action,
            resource: spec.resource(args, scope),
            tier: spec.tier,
            destructive: spec.destructive,
            tool: spec.name,
            args,
          },
          traceId,
        );
        const a = await deps.ask(threadId, {
          name: spec.name,
          args,
          action: spec.action,
          decision: d,
          recheck: () => deps.gate.recheck(req),
          signal,
        });
        if (!a.allow) return text(`${spec.name} was not run: ${a.reason ?? 'the person said no'}.`, true);
      } else if (!passed)
        return text(`${spec.name} needs your approval in NVX Ancile; try the call again.`, true);
      log.info(
        { tool: spec.name, who: this.deps.who ?? 'Claude Code' },
        'hosted tool ran on a person’s approval',
      );
    }
    const result = await spec.execute(args, {
      idempotencyKey: `${this.deps.principal ?? 'claude-code'}:${randomUUID()}`,
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
      scope,
    });
    return text(typeof result === 'string' ? result : JSON.stringify(result ?? null));
  }
}
