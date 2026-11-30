/**
 * ------------------------------------------------------------------
 *  Title    |  The ACP client
 *  Ref      |  docs/engines.md · agentclientprotocol.com · EH1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Start an engine's official CLI as a child process and
 *           |  speak the Agent Client Protocol with it over stdio:
 *           |  initialise, open a session, send a prompt, stream the
 *           |  answer, cancel, close.
 *  How      |  AcpClient owns the process and a JsonRpcPeer. Everything
 *           |  the engine asks of the client (permission, files,
 *           |  terminals) goes to an AcpToolHost, which Ancile
 *           |  implements through the permission gate (live.ts); the
 *           |  client never decides anything itself. Streamed
 *           |  `session/update` notifications reach the turn's listener.
 *           |  The capability record the card declares is only ever
 *           |  narrowed by what the engine says at initialise.
 *  Note     |  Calls to the engine are bounded by a deadline through
 *           |  @nvx/resilience. The engine's environment drops
 *           |  Ancile's own variables, so the install key never reaches
 *           |  it. The engine's allow-everything modes are never set:
 *           |  Ancile does not call session/set_mode. A process that
 *           |  dies mid-turn fails the turn with EngineCrashed.
 * ------------------------------------------------------------------
 */

import { type ChildProcess, spawn } from 'node:child_process';
import { basename } from 'node:path';
import type {
  AuthMethod,
  ClientCapabilities,
  InitializeResponse,
  PromptResponse,
  RequestPermissionRequest,
  SessionNotification,
  StopReason,
} from '@agentclientprotocol/sdk';
import { PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import type { EngineCapabilityRecord, ModelBilling } from '@nvx/contracts';
import { withTimeout } from '@nvx/resilience';
import { trackProcess } from '../guard/strays';
import { childEnv, childEnvPass, droppedFromChild } from '../permissions/childEnv';
import { JsonRpcPeer, PeerClosed, RpcError } from './rpc';

/** What Ancile tells the engine about itself. */
export const CLIENT_INFO = { name: 'nvx-ancile', title: 'NVX Ancile', version: '0.2.0' } as const;

/** What Ancile offers the engine: files and terminals, served through the gate. Nothing else. */
export const CLIENT_CAPABILITIES: ClientCapabilities = {
  fs: { readTextFile: true, writeTextFile: true },
  terminal: true,
};

export class EngineCrashed extends Error {
  constructor(
    message: string,
    readonly stderrTail: string,
    readonly code: number | null,
  ) {
    super(message);
    this.name = 'EngineCrashed';
  }
}

/** The engine says it needs a sign-in (ACP: auth required). */
export class EngineAuthRequired extends Error {
  constructor(readonly methods: AuthMethod[]) {
    super('The engine needs you to sign in');
    this.name = 'EngineAuthRequired';
  }
}

export type PermissionAnswer = { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' };

/**
 * EH1d: how a native adapter's ask is decided. `ancileDecides`: the engine hands every action to NVX Ancile
 * (Codex under its strictest policy), so an allow settles it ("Ancile decides"); without it, an engine's ask is its
 * own stricter rule and is raised with the person even when the gate would allow (SC9). `tool`: the prompt table's
 * tool for an ask whose kind is not an ACP kind (an MCP tool).
 */
export interface PermissionHow {
  ancileDecides?: boolean;
  tool?: string | null;
}

/** Everything the engine may ask of Ancile. Each method is decided by the gate, on the real arguments. */
export interface AcpToolHost {
  permission(req: RequestPermissionRequest, how?: PermissionHow): Promise<PermissionAnswer>;
  readTextFile(req: {
    sessionId: string;
    path: string;
    line?: number | null;
    limit?: number | null;
  }): Promise<{
    content: string;
  }>;
  writeTextFile(req: { sessionId: string; path: string; content: string }): Promise<Record<string, never>>;
  createTerminal(req: {
    sessionId: string;
    command: string;
    args?: string[];
    env?: { name: string; value: string }[];
    cwd?: string | null;
    outputByteLimit?: number | null;
  }): Promise<{ terminalId: string }>;
  terminalOutput(req: { sessionId: string; terminalId: string }): Promise<{
    output: string;
    truncated: boolean;
    exitStatus?: { exitCode?: number | null; signal?: string | null } | null;
  }>;
  waitForTerminalExit(req: { sessionId: string; terminalId: string }): Promise<{
    exitCode?: number | null;
    signal?: string | null;
  }>;
  killTerminal(req: { sessionId: string; terminalId: string }): Promise<Record<string, never>>;
  releaseTerminal(req: { sessionId: string; terminalId: string }): Promise<Record<string, never>>;
  /**
   * EH1c: something an engine ran without asking (EH1d: what its own rules, hooks or reviewer let through; Codex
   * has no read-only list of its own). Resolves true when the gate
   * would let it through unasked; the engine stops the turn when not. Never creates an approval.
   */
  checkUnasked?(req: {
    sessionId: string;
    toolCallId: string;
    kind: string;
    tool: string | null;
    title?: unknown;
    rawInput?: unknown;
    locations?: unknown;
  }): Promise<boolean>;
  /** EH1c: the turn was stopped because of something the engine ran without asking: the thread says so. */
  noteUnasked?(req: { sessionId: string; toolCallId: string; title: string }): Promise<void>;
  /** EH1d: the engine settled an ask elsewhere (Codex's serverRequest/resolved): its open approval is withdrawn. */
  withdraw?(req: { sessionId: string; toolCallId: string }): Promise<void>;
}

/**
 * EH1c: what live.ts drives, whichever way the engine is spoken to: ACP (AcpClient) or a maker's own protocol
 * (native/codex.ts CodexClient). Both answer every request the engine makes through the same AcpToolHost.
 */
export interface EngineConnection {
  capabilities: EngineCapabilityRecord;
  readonly authMethods: AuthMethod[];
  readonly alive: boolean;
  readonly canLoad: boolean;
  readonly stderrTail: string;
  /** EH1c: a native engine's own word on its sign-in; undefined where the protocol has none (ACP). */
  readonly signedIn?: boolean | null;
  /** EH1d: who pays, as the engine itself says (Codex's account/read); undefined: the catalogue's. */
  readonly billing?: ModelBilling | null;
  /** EH1d: the engine checks what it ran without asking itself (native adapters); ACP turns are checked by live.ts. */
  readonly checksUnasked?: boolean;
  onUpdate(f: UpdateListener): () => void;
  authenticate(methodId: string): Promise<void>;
  /** EH1d: a native engine is given the engine model the person picked (`acp/<id>:<model>`); ACP ignores it. */
  newSession(cwd: string, model?: string | null): Promise<string>;
  loadSession(sessionId: string, cwd: string): Promise<void>;
  prompt(sessionId: string, text: string, signal?: AbortSignal): Promise<StopReason>;
  cancel(sessionId: string): void;
  close(): void;
  whenGone(): Promise<EngineCrashed>;
}

/** The running program, abstracted so a test can supply its own streams. */
export interface EngineProcess {
  readonly child: Pick<ChildProcess, 'stdin' | 'stdout' | 'kill' | 'pid'> & {
    on(ev: 'exit', f: (code: number | null) => void): unknown;
    on(ev: 'error', f: (e: Error) => void): unknown;
  };
  readonly stderr: () => string;
}

export interface SpawnSpec {
  cmd: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string | undefined>;
}

/**
 * EH1c: every name the allow-list drops (permissions/childEnv.ts), each set to undefined, for a spawner that
 * merges over this process's environment.
 */
export function withoutAncile(
  base: Record<string, string | undefined> = process.env,
): Record<string, undefined> {
  return droppedFromChild(base, childEnvPass());
}

/** An engine's environment: the allow-listed part of Core's, then the engine's own variables, colour off. */
export function engineEnv(
  base: Record<string, string | undefined> = process.env,
  extra: Record<string, string | undefined> = {},
): Record<string, string> {
  return childEnv(base, { pass: childEnvPass(), extra: { ...extra, NO_COLOR: '1' } });
}

/** The default spawner: argv only, no shell, hidden window. */
export function spawnEngine(spec: SpawnSpec): EngineProcess {
  let err = '';
  const child = spawn(spec.cmd, spec.args, {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...(spec.cwd && { cwd: spec.cwd }),
    env: engineEnv(process.env, spec.env),
  });
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (s: string) => {
    err = (err + s).slice(-4000);
  });
  return { child, stderr: () => err };
}

export type UpdateListener = (n: SessionNotification) => void;

export interface AcpClientOptions {
  /** Starts the process. Tests give their own. */
  spawn?: (spec: SpawnSpec) => EngineProcess;
  /** How long initialise and session set-up may take. A prompt has no limit here: the turn's deadline and Stop apply. */
  setupMs?: number;
  recordTraffic?: boolean;
  /**
   * EH1b: say Ancile can run the engine's terminal sign-in (ACP `clientCapabilities.auth.terminal`), so the engine
   * may list one. Only a sign-in sets it, and only where this Core has a terminal.
   */
  terminalAuth?: boolean;
  /**
   * EH1e: what this session is offered from the shared MCP pool (mcp/offer.ts), given whether the engine takes http
   * servers. Absent or null: nothing is offered (an empty list, as before).
   */
  mcpOffer?: (caps: { http: boolean }) => Promise<McpOfferFor | null | undefined>;
  /** C2: who started this process ("acp:thr_1"), so a process that outlives its session is found (guard/strays.ts). */
  owner?: string;
}

/** EH1e: the part of an offer the clients read (mcp/offer.ts McpOffer). */
export interface McpOfferFor {
  acpServers: unknown[];
  codexConfig: Record<string, unknown>;
  confirm(status: unknown): string[];
}

const SETUP_MS = 30_000;

/** The capability record, narrowed by what the engine said it can do. It is never widened. */
export function narrow(
  declared: EngineCapabilityRecord,
  init: Pick<InitializeResponse, 'agentCapabilities'>,
): EngineCapabilityRecord {
  const caps = init.agentCapabilities;
  return {
    ...declared,
    images: declared.images && caps?.promptCapabilities?.image === true,
    resumes_sessions: declared.resumes_sessions && caps?.loadSession === true,
  };
}

/**
 * EH1d: an ACP session's own model list (`session/new` → `models.availableModels`, the protocol's session models),
 * as ids and names. Anything it cannot read gives none.
 */
export function sessionModelsOf(v: unknown): { id: string; name: string; current: boolean }[] {
  if (!v || typeof v !== 'object') return [];
  const m = v as { availableModels?: unknown; currentModelId?: unknown };
  const list = Array.isArray(m.availableModels) ? m.availableModels : [];
  const out: { id: string; name: string; current: boolean }[] = [];
  for (const x of list.slice(0, 60)) {
    if (!x || typeof x !== 'object') continue;
    const r = x as { modelId?: unknown; name?: unknown };
    if (typeof r.modelId !== 'string' || !r.modelId.trim()) continue;
    out.push({
      id: r.modelId,
      name: typeof r.name === 'string' && r.name.trim() ? r.name : r.modelId,
      current: r.modelId === m.currentModelId,
    });
  }
  return out;
}

export class AcpClient implements EngineConnection {
  private readonly peer: JsonRpcPeer;
  private listeners = new Set<UpdateListener>();
  private exited = false;
  private exitCode: number | null = null;
  private exitWaiters: ((e: EngineCrashed) => void)[] = [];
  initialised: InitializeResponse | null = null;
  capabilities: EngineCapabilityRecord;
  /** EH1d (MD3): the models the engine listed with its session (ACP's session models, where it sends them). */
  models: { id: string; name: string; current: boolean }[] = [];

  private constructor(
    private readonly proc: EngineProcess,
    private readonly host: AcpToolHost,
    declared: EngineCapabilityRecord,
    private readonly name: string,
    private readonly opts: AcpClientOptions,
  ) {
    this.capabilities = declared;
    const { stdin, stdout } = proc.child;
    if (!stdin || !stdout) throw new Error('The engine has no stdio');
    this.peer = new JsonRpcPeer(
      stdout,
      stdin,
      {
        request: (m, p) => this.onRequest(m, p),
        notification: (m, p) => this.onNotification(m, p),
      },
      { recordTraffic: opts.recordTraffic === true },
    );
    proc.child.on('exit', (code) => {
      this.exited = true;
      this.exitCode = code;
      const crash = new EngineCrashed(`${this.name} exited`, proc.stderr(), code);
      this.peer.close(crash);
      for (const w of this.exitWaiters) w(crash);
      this.exitWaiters = [];
    });
    proc.child.on('error', (e) => {
      this.peer.close(new EngineCrashed(`${this.name} could not start: ${e.message}`, proc.stderr(), null));
    });
  }

  /** Start the process and initialise the connection. */
  static async start(
    spec: SpawnSpec,
    host: AcpToolHost,
    declared: EngineCapabilityRecord,
    name: string,
    opts: AcpClientOptions = {},
  ): Promise<AcpClient> {
    const proc = (opts.spawn ?? spawnEngine)(spec);
    if (opts.owner)
      trackProcess(proc.child, {
        name: basename(spec.cmd),
        owner: opts.owner,
        ownerLabel: `${name} session`,
        ...(spec.cwd && { folder: spec.cwd }),
      });
    const c = new AcpClient(proc, host, declared, name, opts);
    try {
      c.initialised = await c.call<InitializeResponse>('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: opts.terminalAuth
          ? { ...CLIENT_CAPABILITIES, auth: { terminal: true } }
          : CLIENT_CAPABILITIES,
        clientInfo: CLIENT_INFO,
      });
      if (typeof c.initialised?.protocolVersion !== 'number')
        throw new RpcError(-32603, 'initialize had no version');
      c.capabilities = narrow(declared, c.initialised);
      return c;
    } catch (e) {
      c.close();
      throw c.explain(e);
    }
  }

  get authMethods(): AuthMethod[] {
    return this.initialised?.authMethods ?? [];
  }

  get alive(): boolean {
    return !this.exited && !this.peer.isClosed;
  }

  get traffic() {
    return this.peer.traffic;
  }

  get stderrTail(): string {
    return this.proc.stderr();
  }

  onUpdate(f: UpdateListener): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  /** A call with the setup deadline (a prompt uses `prompt`, which has none). */
  private call<T>(method: string, params: unknown, ms = this.opts.setupMs ?? SETUP_MS): Promise<T> {
    return withTimeout((signal) => this.peer.request<T>(method, params, { signal }), { ms });
  }

  /** Open a session in a folder. An engine that needs a sign-in raises EngineAuthRequired. */
  async newSession(cwd: string): Promise<string> {
    try {
      const r = await this.call<{ sessionId?: unknown; models?: unknown }>('session/new', {
        cwd,
        mcpServers: await this.mcpServers(),
      });
      if (typeof r?.sessionId !== 'string' || !r.sessionId)
        throw new RpcError(-32603, 'session/new had no session id');
      this.models = sessionModelsOf(r.models);
      return r.sessionId;
    } catch (e) {
      throw this.explain(e);
    }
  }

  /**
   * EH1e: the one place a session's MCP servers are built (`session/new` and `session/load`): the pool's proxy
   * for this session (an engine merges it over its own servers), or none.
   */
  private async mcpServers(): Promise<unknown[]> {
    const http = this.initialised?.agentCapabilities?.mcpCapabilities?.http === true;
    return (await this.opts.mcpOffer?.({ http }).catch(() => null))?.acpServers ?? [];
  }

  /** EH1b: the engine said at initialise that it can load an earlier session of its own. */
  get canLoad(): boolean {
    return this.initialised?.agentCapabilities?.loadSession === true && this.capabilities.resumes_sessions;
  }

  /**
   * EH1b: load an earlier session (`session/load`), only where the engine declared it can. The engine replays the
   * session's history as updates while it loads; no turn listens yet, so none of it reaches a thread.
   */
  async loadSession(sessionId: string, cwd: string): Promise<void> {
    if (!this.canLoad) throw new RpcError(-32601, 'This engine did not say it can load a session.');
    try {
      await this.call('session/load', { sessionId, cwd, mcpServers: await this.mcpServers() });
    } catch (e) {
      throw this.explain(e);
    }
  }

  /** Send a prompt and wait for the engine to finish its turn. Updates arrive through onUpdate. */
  async prompt(sessionId: string, text: string, signal?: AbortSignal): Promise<StopReason> {
    try {
      const r = await this.peer.request<PromptResponse>(
        'session/prompt',
        { sessionId, prompt: [{ type: 'text', text }] },
        signal ? { signal } : {},
      );
      return r?.stopReason ?? 'end_turn';
    } catch (e) {
      throw this.explain(e);
    }
  }

  /** Ask the engine to stop the turn. It answers the prompt with stopReason "cancelled". */
  cancel(sessionId: string): void {
    this.peer.notify('session/cancel', { sessionId });
  }

  /** The engine's own sign-in, by the method it listed. Ancile sees only whether it worked. */
  async authenticate(methodId: string): Promise<void> {
    try {
      await this.call('authenticate', { methodId }, 5 * 60_000);
    } catch (e) {
      throw this.explain(e);
    }
  }

  /** Close the connection and stop the process. */
  close(): void {
    this.peer.close(new PeerClosed());
    if (!this.exited) {
      try {
        this.proc.child.stdin?.end();
      } catch {
        // already closed
      }
      try {
        this.proc.child.kill();
      } catch {
        // already gone
      }
    }
  }

  /** Resolves when the process has gone. */
  whenGone(): Promise<EngineCrashed> {
    if (this.exited)
      return Promise.resolve(new EngineCrashed(`${this.name} exited`, this.proc.stderr(), this.exitCode));
    return new Promise((r) => this.exitWaiters.push(r));
  }

  /** The error to show for something that went wrong on the wire. */
  private explain(e: unknown): Error {
    if (e instanceof EngineAuthRequired || e instanceof EngineCrashed) return e;
    if (
      e instanceof RpcError &&
      (e.code === -32000 || /auth/i.test(e.message)) &&
      /auth|sign|log ?in/i.test(e.message)
    )
      return new EngineAuthRequired(this.authMethods);
    if (e instanceof PeerClosed || (e instanceof Error && e.name === 'PeerClosed'))
      return new EngineCrashed(`${this.name} stopped`, this.proc.stderr(), this.exitCode);
    return e instanceof Error ? e : new Error(String(e));
  }

  private onNotification(method: string, params: unknown): void {
    if (method !== 'session/update') return;
    for (const f of this.listeners) {
      try {
        f(params as SessionNotification);
      } catch {
        // a listener's fault never reaches the engine
      }
    }
  }

  private async onRequest(method: string, params: unknown): Promise<unknown> {
    const p = (params ?? {}) as Record<string, unknown> & { sessionId?: string; terminalId?: string };
    switch (method) {
      case 'session/request_permission':
        return this.host.permission(params as RequestPermissionRequest).then((outcome) => ({ outcome }));
      case 'fs/read_text_file':
        return this.host.readTextFile(params as Parameters<AcpToolHost['readTextFile']>[0]);
      case 'fs/write_text_file':
        return this.host.writeTextFile(params as Parameters<AcpToolHost['writeTextFile']>[0]);
      case 'terminal/create':
        return this.host.createTerminal(params as Parameters<AcpToolHost['createTerminal']>[0]);
      case 'terminal/output':
        return this.host.terminalOutput(p as { sessionId: string; terminalId: string });
      case 'terminal/wait_for_exit':
        return this.host.waitForTerminalExit(p as { sessionId: string; terminalId: string });
      case 'terminal/kill':
        return this.host.killTerminal(p as { sessionId: string; terminalId: string });
      case 'terminal/release':
        return this.host.releaseTerminal(p as { sessionId: string; terminalId: string });
      default:
        // Anything else (an extension method) is not offered: say so, as the protocol asks.
        throw new RpcError(-32601, `NVX Ancile does not offer ${method}`);
    }
  }
}
