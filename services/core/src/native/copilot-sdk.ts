/**
 * ------------------------------------------------------------------
 *  Title    |  GitHub Copilot through GitHub's own SDK
 *  Ref      |  docs/engines.md (Engines, part 4) · EH1d · the SDK's
 *           |  own README and types (@github/copilot-sdk 1.0.31, MIT)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Drive Copilot the richer way its maker offers: the SDK
 *           |  starts Copilot's runtime and speaks to it over stdio,
 *           |  and adds what ACP does not carry: the plan's premium
 *           |  requests (account.getQuota), each call's cost
 *           |  multiplier (assistant.usage), real token counts and
 *           |  the models the plan gives.
 *  How      |  CopilotSdkConnection shows live.ts the same face as
 *           |  AcpClient (EngineConnection). The SDK calls its
 *           |  permission handler before every tool runs: each request
 *           |  becomes one ACP-shaped ask through the host, decided by
 *           |  the gate on its real arguments ("Ancile decides"; a
 *           |  request the maker's managed policy marks for a person
 *           |  is raised with the person whatever the gate says), and
 *           |  is answered approve-once or reject, never for the
 *           |  session or for good. A tool the runtime starts that was
 *           |  never asked about is checked as it runs, and the turn
 *           |  stops when the gate would not have let it through.
 *           |  Session events become ACP-shaped updates (text,
 *           |  reasoning, tool calls, usage with the multiplier).
 *  Note     |  NVX Ancile hands the SDK a token only when the person
 *           |  chose one on Copilot's card (GH1d, "Use my stored key
 *           |  for this tool"; off by default), through the SDK's own
 *           |  gitHubToken option. Otherwise the runtime uses the login
 *           |  the person's Copilot already holds (useLoggedInUser),
 *           |  and signing in stays with Copilot's
 *           |  own CLI. When the SDK cannot start (no runtime for this
 *           |  computer), live.ts runs Copilot over ACP instead and the
 *           |  card says so. Tests drive it through a fake of the SDK's
 *           |  typed client from recorded event sequences.
 * ------------------------------------------------------------------
 */

import type { AuthMethod, SessionNotification, StopReason } from '@agentclientprotocol/sdk';
import type { EngineCapabilityRecord, ModelBilling, QuotaReading } from '@nvx/contracts';
import { withTimeout } from '@nvx/resilience';
import {
  type AcpToolHost,
  EngineAuthRequired,
  type EngineConnection,
  EngineCrashed,
  engineEnv,
  type McpOfferFor,
  type PermissionHow,
  type UpdateListener,
} from '../acp/client';
import { RpcError } from '../acp/rpc';
import { copilotQuotaReadings } from './copilot';
import { promptRule } from './prompt-map';

/** What NVX Ancile uses of the SDK's session (the SDK's own CopilotSession has all of it). */
export interface CopilotSessionLike {
  readonly sessionId: string;
  send(options: { prompt: string }): Promise<string>;
  on(handler: (event: { type: string; data?: unknown }) => void): () => void;
  abort(): Promise<void>;
  disconnect(): Promise<void>;
}

/** The session settings NVX Ancile gives (a subset of the SDK's SessionConfig). */
export interface CopilotSessionSettings {
  workingDirectory: string;
  streaming: true;
  model?: string;
  permissionMode: 'manual';
  enableSessionTelemetry: false;
  onPermissionRequest: (req: Record<string, unknown>) => Promise<{ kind: string; feedback?: string }>;
  /**
   * EH1f: the MCP servers this session has: NVX Ancile's proxy only (the SDK's own config discovery is off, so the
   * person's servers in Copilot are not loaded). Absent: no pool offer.
   */
  mcpServers?: Record<
    string,
    { type: 'http'; url: string; headers: Record<string, string>; tools: string[] }
  >;
  enableConfigDiscovery?: false;
}

/** What NVX Ancile uses of the SDK's client (CopilotClient), so a test can give a fake of the same shape. */
export interface CopilotSdkLike {
  start(): Promise<void>;
  stop(): Promise<unknown>;
  createSession(config: CopilotSessionSettings): Promise<CopilotSessionLike>;
  resumeSession(sessionId: string, config: CopilotSessionSettings): Promise<CopilotSessionLike>;
  listModels(): Promise<unknown[]>;
  getQuota(): Promise<unknown>;
}

/** Makes the SDK's client for a folder. The real one imports the SDK; tests give their own. */
export type CopilotSdkFactory = (o: {
  cwd: string;
  env: Record<string, string>;
  /** GH1d: the GitHub token the person chose for Copilot ("Use my stored key"); absent by default. */
  gitHubToken?: string;
}) => Promise<CopilotSdkLike>;

/** The SDK itself: its client, with the runtime from its platform package, the person's own Copilot login. */
export const realCopilotSdk: CopilotSdkFactory = async ({ cwd, env, gitHubToken }) => {
  const sdk = await import('@github/copilot-sdk');
  const c = new sdk.CopilotClient({
    workingDirectory: cwd,
    // Ancile's own variables are left out; Copilot's own telemetry for this runtime is off.
    env: { ...engineEnv(process.env, env), COPILOT_TELEMETRY_DISABLED: 'true' },
    // The login Copilot already holds, unless the person chose a stored key for Copilot (GH1d): then that token only,
    // through the SDK's own option, never a variable of Core's shell.
    ...(gitHubToken ? { gitHubToken, useLoggedInUser: false } : { useLoggedInUser: true }),
    logLevel: 'error',
  });
  return {
    start: () => c.start(),
    stop: () => c.stop(),
    createSession: (cfg) => c.createSession(cfg as never) as unknown as Promise<CopilotSessionLike>,
    resumeSession: (id, cfg) => c.resumeSession(id, cfg as never) as unknown as Promise<CopilotSessionLike>,
    listModels: () => c.listModels() as Promise<unknown[]>,
    getQuota: () => c.rpc.account.getQuota({}),
  };
};

export interface CopilotSdkOptions {
  factory?: CopilotSdkFactory;
  /** How long the runtime may take to start. */
  startMs?: number;
  /** The plan's premium requests, as Copilot reports them. */
  onQuota?: (readings: QuotaReading[]) => void;
  /** The models the plan gives, with each one's multiplier. */
  onModels?: (models: { id: string; name: string; multiplier: number | null }[]) => void;
  /** EH1f: what a session is offered from the shared MCP pool (mcp/offer.ts): the proxy, as an http server. */
  mcpOffer?: (caps: { http: boolean }) => Promise<McpOfferFor | null | undefined>;
  now?: () => number;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The ACP tool call a Copilot permission request is asked as, and the prompt table's tool for it. */
export function askOfCopilot(req: Record<string, unknown>): {
  toolCall: Record<string, unknown>;
  tool?: string | null;
} {
  const id = str(req.toolCallId) ?? `copilot_${Date.now()}`;
  switch (req.kind) {
    case 'shell': {
      const command = str(req.fullCommandText) ?? '';
      return { toolCall: { toolCallId: id, kind: 'execute', title: command, rawInput: { command } } };
    }
    case 'write': {
      const path = str(req.fileName) ?? '';
      return {
        toolCall: {
          toolCallId: id,
          kind: 'edit',
          title: `Change ${path}`,
          locations: [{ path }],
          rawInput: { path },
        },
      };
    }
    case 'read': {
      const path = str(req.path) ?? '';
      return {
        toolCall: {
          toolCallId: id,
          kind: 'read',
          title: `Read ${path}`,
          locations: [{ path }],
          rawInput: { path },
        },
      };
    }
    case 'url': {
      const url = str(req.url) ?? '';
      return { toolCall: { toolCallId: id, kind: 'fetch', title: `Fetch ${url}`, rawInput: { url } } };
    }
    case 'mcp': {
      const server = str(req.serverName) ?? 'mcp';
      const tool = str(req.toolName) ?? 'tool';
      return {
        toolCall: {
          toolCallId: id,
          kind: 'other',
          title: `${server}.${tool}`,
          rawInput: { server, tool, arguments: isObj(req.args) ? req.args : {} },
        },
        tool: 'Mcp',
      };
    }
    default:
      // Memory, a hook, a custom tool, or a kind newer than this adapter: asked, never let through.
      return {
        toolCall: {
          toolCallId: id,
          kind: 'other',
          title: str(req.intention) ?? `Copilot asks: ${String(req.kind ?? 'something')}`,
          rawInput: { kind: req.kind ?? null },
        },
        tool: null,
      };
  }
}

/** The ACP kind of a tool the runtime ran, from its name (Copilot's built-in tools), for the unasked check. */
export function kindOfCopilotTool(name: string): string {
  const n = name.toLowerCase();
  if (/^(bash|shell|powershell|run_?command|exec)/.test(n)) return 'execute';
  if (/^(view|read|cat|glob|grep|search|list|ls|find)/.test(n))
    return n.startsWith('grep') || n.startsWith('search') ? 'search' : 'read';
  if (/^(edit|write|create|str_replace|apply_patch|delete|move)/.test(n)) return 'edit';
  if (/^(fetch|web|url)/.test(n)) return 'fetch';
  if (/^(think|report_intent|update_todo)/.test(n)) return 'think';
  return 'other';
}

interface OpenTurn {
  sessionId: string;
  resolve: (r: StopReason) => void;
  reject: (e: Error) => void;
  sawDelta: boolean;
}

/** Copilot through its maker's SDK, behind the face live.ts drives (EngineConnection). */
export class CopilotSdkConnection implements EngineConnection {
  capabilities: EngineCapabilityRecord;
  readonly authMethods: AuthMethod[] = [];
  /** The SDK has no sign-in word of its own here; Copilot's CLI keeps the login. */
  readonly signedIn: boolean | null = null;
  readonly billing: ModelBilling = { kind: 'plan', payer: 'github' };
  readonly checksUnasked = true;
  readonly canLoad = true;
  private closed = false;
  private listeners = new Set<UpdateListener>();
  private readonly sessions = new Map<string, { session: CopilotSessionLike; off: () => void }>();
  private turn: OpenTurn | null = null;
  private goneWaiters: ((e: EngineCrashed) => void)[] = [];
  /** Tool calls the runtime asked about. */
  private readonly asked = new Set<string>();
  private readonly checks = new Map<string, Promise<boolean>>();
  private readonly stopped = new Set<string>();
  private readonly titles = new Map<string, string>();

  private constructor(
    private readonly sdk: CopilotSdkLike,
    private readonly host: AcpToolHost,
    declared: EngineCapabilityRecord,
    private readonly name: string,
    private readonly opts: CopilotSdkOptions,
  ) {
    this.capabilities = declared;
  }

  /** Start the SDK's runtime. Throws EngineCrashed when it cannot (live.ts then runs Copilot over ACP). */
  static async start(
    spec: { cwd: string; env?: Record<string, string>; gitHubToken?: string },
    host: AcpToolHost,
    declared: EngineCapabilityRecord,
    name: string,
    opts: CopilotSdkOptions = {},
  ): Promise<CopilotSdkConnection> {
    let sdk: CopilotSdkLike;
    try {
      sdk = await (opts.factory ?? realCopilotSdk)({
        cwd: spec.cwd,
        env: spec.env ?? {},
        ...(spec.gitHubToken && { gitHubToken: spec.gitHubToken }),
      });
      await withTimeout(() => sdk.start(), { ms: opts.startMs ?? 30_000 });
    } catch (e) {
      throw new EngineCrashed(
        `${name}'s SDK could not start: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300),
        '',
        null,
      );
    }
    const c = new CopilotSdkConnection(sdk, host, declared, name, opts);
    void c.readQuota().catch(() => undefined);
    void c.readModels().catch(() => undefined);
    return c;
  }

  get alive(): boolean {
    return !this.closed;
  }

  get stderrTail(): string {
    return '';
  }

  onUpdate(f: UpdateListener): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  /** The plan's premium requests, as Copilot reports them (account.getQuota). */
  async readQuota(): Promise<QuotaReading[]> {
    const reply = await this.sdk.getQuota();
    const readings = copilotQuotaReadings(reply, (this.opts.now ?? Date.now)());
    if (readings.length) this.opts.onQuota?.(readings);
    return readings;
  }

  /** The models the plan gives, each with its premium-request multiplier (listModels). */
  async readModels(): Promise<{ id: string; name: string; multiplier: number | null }[]> {
    const out: { id: string; name: string; multiplier: number | null }[] = [];
    for (const m of await this.sdk.listModels()) {
      if (!isObj(m) || !str(m.id)) continue;
      if (isObj(m.policy) && m.policy.state === 'disabled') continue;
      out.push({
        id: m.id as string,
        name: str(m.name) ?? (m.id as string),
        multiplier: isObj(m.billing) ? num(m.billing.multiplier) : null,
      });
    }
    this.opts.onModels?.(out.slice(0, 60));
    return out;
  }

  async authenticate(): Promise<void> {
    // Signing in stays with Copilot's own CLI (its /login): the SDK is never given a token.
    throw new EngineAuthRequired([]);
  }

  /** EH1f: the proxy as the SDK's own server shape, from the pool's offer. */
  private async mcpServers(): Promise<Pick<CopilotSessionSettings, 'mcpServers' | 'enableConfigDiscovery'>> {
    const offer = await this.opts.mcpOffer?.({ http: true }).catch(() => null);
    const servers: NonNullable<CopilotSessionSettings['mcpServers']> = {};
    for (const s of offer?.acpServers ?? []) {
      if (!isObj(s) || s.type !== 'http' || !str(s.name) || !str(s.url)) continue;
      const headers: Record<string, string> = {};
      for (const h of Array.isArray(s.headers) ? s.headers : [])
        if (isObj(h) && str(h.name) && typeof h.value === 'string') headers[h.name as string] = h.value;
      servers[s.name as string] = { type: 'http', url: s.url as string, headers, tools: ['*'] };
    }
    return Object.keys(servers).length ? { mcpServers: servers, enableConfigDiscovery: false } : {};
  }

  private async settings(cwd: string, model?: string | null): Promise<CopilotSessionSettings> {
    return {
      ...(await this.mcpServers()),
      workingDirectory: cwd,
      streaming: true,
      ...(model && { model }),
      permissionMode: 'manual',
      enableSessionTelemetry: false,
      onPermissionRequest: (req) => this.permission(req),
    };
  }

  private watch(session: CopilotSessionLike): string {
    const off = session.on((e) => this.onEvent(session.sessionId, e));
    this.sessions.set(session.sessionId, { session, off });
    return session.sessionId;
  }

  async newSession(cwd: string, model?: string | null): Promise<string> {
    try {
      return this.watch(await this.sdk.createSession(await this.settings(cwd, model)));
    } catch (e) {
      throw this.explain(e);
    }
  }

  async loadSession(sessionId: string, cwd: string): Promise<void> {
    try {
      this.watch(await this.sdk.resumeSession(sessionId, await this.settings(cwd)));
    } catch (e) {
      throw this.explain(e);
    }
  }

  async prompt(sessionId: string, text: string, signal?: AbortSignal): Promise<StopReason> {
    const s = this.sessions.get(sessionId);
    if (!s) throw new RpcError(-32603, 'That Copilot session is not open');
    if (this.turn) throw new RpcError(-32603, 'A turn is already running in this Copilot session');
    const done = new Promise<StopReason>((resolve, reject) => {
      this.turn = { sessionId, resolve, reject, sawDelta: false };
    });
    const onAbort = () => this.cancel(sessionId);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      await s.session.send({ prompt: text });
      return await done;
    } catch (e) {
      this.turn = null;
      throw this.explain(e);
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  cancel(sessionId: string): void {
    const s = this.sessions.get(sessionId);
    void s?.session.abort().catch(() => undefined);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const { session, off } of this.sessions.values()) {
      off();
      void session.disconnect().catch(() => undefined);
    }
    this.sessions.clear();
    void this.sdk.stop().catch(() => undefined);
    const crash = new EngineCrashed(`${this.name} stopped`, '', null);
    this.turn?.reject(crash);
    this.turn = null;
    for (const w of this.goneWaiters) w(crash);
    this.goneWaiters = [];
  }

  whenGone(): Promise<EngineCrashed> {
    if (this.closed) return Promise.resolve(new EngineCrashed(`${this.name} stopped`, '', null));
    return new Promise((r) => this.goneWaiters.push(r));
  }

  private explain(e: unknown): Error {
    if (e instanceof EngineAuthRequired || e instanceof EngineCrashed || e instanceof RpcError) return e;
    const msg = e instanceof Error ? e.message : String(e);
    if (/not (signed|logged) in|unauthori[sz]ed|authentication|login required/i.test(msg))
      return new EngineAuthRequired([]);
    return e instanceof Error ? e : new Error(msg);
  }

  /* ---- what Copilot says ------------------------------------------------------------------- */

  private emit(sessionId: string, update: Record<string, unknown>): void {
    const n = { sessionId, update } as unknown as SessionNotification;
    for (const f of this.listeners) {
      try {
        f(n);
      } catch {
        // a listener's fault never reaches the engine
      }
    }
  }

  private onEvent(sessionId: string, e: { type: string; data?: unknown }): void {
    const d = isObj(e.data) ? e.data : {};
    switch (e.type) {
      case 'assistant.message_delta': {
        const text = typeof d.deltaContent === 'string' ? d.deltaContent : '';
        if (!text) return;
        if (this.turn) this.turn.sawDelta = true;
        this.emit(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
        return;
      }
      case 'assistant.reasoning_delta': {
        const text = typeof d.deltaContent === 'string' ? d.deltaContent : '';
        if (text)
          this.emit(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } });
        return;
      }
      case 'assistant.message': {
        // An answer that arrived whole, without deltas: shown once.
        const text = typeof d.content === 'string' ? d.content : '';
        if (text && !this.turn?.sawDelta)
          this.emit(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
        return;
      }
      case 'tool.execution_start': {
        const id = str(d.toolCallId);
        if (!id) return;
        const name = str(d.toolName) ?? 'tool';
        const args = isObj(d.arguments) ? d.arguments : {};
        const kind = kindOfCopilotTool(name);
        const title = str(args.command) ?? str(args.path) ?? name;
        this.titles.set(id, title);
        this.emit(sessionId, {
          sessionUpdate: 'tool_call',
          toolCallId: id,
          status: 'in_progress',
          title,
          kind,
          rawInput: args,
          ...(str(args.path) && { locations: [{ path: args.path }] }),
        });
        // Never asked about: the gate's view, worked out now, acted on when it finishes.
        if (!this.asked.has(id) && this.host.checkUnasked) {
          const rule = promptRule('acp', kind);
          this.checks.set(
            id,
            this.host
              .checkUnasked({
                sessionId,
                toolCallId: id,
                kind,
                tool: rule.tool,
                title,
                rawInput: kind === 'execute' ? { command: title } : args,
                ...(str(args.path) && { locations: [{ path: args.path }] }),
              })
              .catch(() => false),
          );
        }
        return;
      }
      case 'tool.execution_complete': {
        const id = str(d.toolCallId);
        if (!id) return;
        this.ranUnasked(sessionId, id);
        const result = isObj(d.result) ? d.result : {};
        this.emit(sessionId, {
          sessionUpdate: 'tool_call_update',
          toolCallId: id,
          status: d.success === true ? 'completed' : 'failed',
          rawOutput: str(result.content) ?? (isObj(d.error) ? (str(d.error.message) ?? '') : ''),
        });
        return;
      }
      case 'assistant.usage':
        // Real token counts, and the call's multiplier: premium requests it cost.
        this.emit(sessionId, {
          sessionUpdate: 'ancile_usage',
          accumulate: true,
          input_tokens: num(d.inputTokens) ?? 0,
          output_tokens: num(d.outputTokens) ?? 0,
          cached_tokens: num(d.cacheReadTokens) ?? 0,
          ...(num(d.cost) !== null && { multiplier: num(d.cost) }),
        });
        return;
      case 'session.idle': {
        const t = this.turn;
        if (!t || t.sessionId !== sessionId) return;
        this.turn = null;
        t.resolve('end_turn');
        void this.readQuota().catch(() => undefined);
        return;
      }
      case 'abort': {
        const t = this.turn;
        if (!t || t.sessionId !== sessionId) return;
        this.turn = null;
        t.resolve('cancelled');
        return;
      }
      case 'session.error': {
        const t = this.turn;
        if (!t || t.sessionId !== sessionId) return;
        this.turn = null;
        const msg = str(d.message) ?? 'Copilot did not say why';
        const code = str(d.errorType) ?? '';
        t.reject(
          /quota|rate.?limit|premium/i.test(`${code} ${msg}`)
            ? new RpcError(429, `Usage limit reached: ${msg}`)
            : /auth/i.test(code)
              ? new EngineAuthRequired([])
              : new RpcError(-32603, msg),
        );
        return;
      }
      default:
        return;
    }
  }

  /** The runtime ran a tool it never asked about: when the gate would not have let it through, stop the turn. */
  private ranUnasked(sessionId: string, id: string): void {
    if (this.asked.has(id) || this.stopped.has(id)) return;
    const check = this.checks.get(id);
    if (!check) return;
    void check.then((mayRun) => {
      if (mayRun || this.asked.has(id) || this.stopped.has(id)) return;
      this.stopped.add(id);
      void this.host.noteUnasked?.({ sessionId, toolCallId: id, title: this.titles.get(id) ?? id });
      this.cancel(sessionId);
    });
  }

  /* ---- what Copilot asks of Ancile ---------------------------------------------------------- */

  /**
   * The SDK asks before every tool runs. One ask through the host, decided by the gate on the real arguments; the
   * answer is once, or no. A request the maker's managed policy marks for a person is raised with the person.
   */
  private async permission(req: Record<string, unknown>): Promise<{ kind: string; feedback?: string }> {
    const { toolCall, tool } = askOfCopilot(req);
    const id = String(toolCall.toolCallId);
    this.asked.add(id);
    const sessionId = this.turn?.sessionId ?? [...this.sessions.keys()][0] ?? '';
    const how: PermissionHow = {
      ancileDecides: req.managedApprovalRequired !== true,
      ...(tool !== undefined && { tool }),
    };
    const a = await this.host.permission(
      {
        sessionId,
        toolCall,
        options: [
          { optionId: 'allow', kind: 'allow_once', name: 'Allow once' },
          { optionId: 'reject', kind: 'reject_once', name: 'Decline' },
        ],
      } as never,
      how,
    );
    if (a.outcome === 'selected' && a.optionId === 'allow') return { kind: 'approve-once' };
    return { kind: 'reject', feedback: 'NVX Ancile declined this. Do not try it another way.' };
  }
}
