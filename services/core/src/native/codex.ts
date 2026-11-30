/**
 * ------------------------------------------------------------------
 *  Title    |  Codex, natively through `codex app-server`
 *  Ref      |  docs/engines.md (Engines, part 3) · EH1c · learn.chatgpt.com/docs/app-server
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Drive OpenAI's own Codex process in its own protocol,
 *           |  so a Codex turn in a thread is Codex as its maker ships
 *           |  it: its turns, its approval requests (decided by NVX
 *           |  Ancile's gate), its own report of the ChatGPT plan's
 *           |  allowance, and whether it is signed in.
 *  How      |  CodexClient speaks the app-server's JSON-RPC over stdio
 *           |  (the "jsonrpc" field left off, as its docs say) and
 *           |  shows live.ts the same face as AcpClient
 *           |  (EngineConnection): its notifications become ACP-shaped
 *           |  session updates, and every approval request becomes an
 *           |  ACP permission request through the host, mapped by the
 *           |  prompt table (prompt-map.ts). A file change is asked
 *           |  once per path. Threads start with the strictest
 *           |  approval policy Codex has ("untrusted") inside its
 *           |  workspace sandbox; what Codex still runs without asking
 *           |  (what its own rules, hooks or reviewer let through, web
 *           |  searches, images) is checked as it runs, and the turn
 *           |  stops when the gate would not let it through.
 *           |  `account/read` (with refreshToken false) says signed in
 *           |  or out; `account/rateLimits/read` and the sparse
 *           |  `account/rateLimits/updated` feed PV2a's reader. The
 *           |  version in its user agent at initialise must be the
 *           |  pin, or the adapter stops with EngineVersionChanged.
 *           |  EH1d:
 *           |  "Ancile decides": Codex under `untrusted` asks about
 *           |  every command (it has no read-only list of its own), so
 *           |  each ask is settled by the gate and an allow is
 *           |  answered at once; a command Codex parsed into reads,
 *           |  listings and searches (its commandActions) is asked as
 *           |  those reads, so rules settle it without a model. Every
 *           |  thread pins its reviewer to the person
 *           |  (approvalsReviewer "user"), passes an untrusted trust
 *           |  entry for its folder (so Codex never marks it trusted
 *           |  and a project's own MCP servers and hooks stay off) and
 *           |  runs turns in the workspace sandbox with the network
 *           |  on. A network ask is "Reach <host>"; an MCP tool's
 *           |  approval (an elicitation with no fields) is gated like
 *           |  any call; an ask Codex settled elsewhere
 *           |  (serverRequest/resolved) withdraws its approval. A
 *           |  command the sandbox blocks is rerun by Codex without
 *           |  the sandbox and without asking again, so the gate
 *           |  decides every command as if unsandboxed. Billing
 *           |  follows account/read (an API key bills the key); the
 *           |  models, hooks, rule file names and Windows sandbox
 *           |  state are read for the card; sign-in runs through
 *           |  account/login/start (browser or device code).
 *  Note     |  Ancile identifies as itself (clientInfo nvx-ancile) and
 *           |  never reads, stores or forwards Codex's sign-in: Codex
 *           |  keeps it. "Accept for session" and execpolicy
 *           |  amendments are never chosen. The experimental API is
 *           |  not turned on. Tests use a fake process speaking the
 *           |  recorded protocol (test/native/fake-codex.mjs).
 * ------------------------------------------------------------------
 */

import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { AuthMethod, SessionNotification, StopReason } from '@agentclientprotocol/sdk';
import { AncileError, type EngineCapabilityRecord, type ModelBilling } from '@nvx/contracts';
import { withTimeout } from '@nvx/resilience';
import {
  type AcpClientOptions,
  type AcpToolHost,
  CLIENT_INFO,
  EngineAuthRequired,
  type EngineConnection,
  EngineCrashed,
  type EngineProcess,
  type McpOfferFor,
  type PermissionHow,
  type SpawnSpec,
  spawnEngine,
  type UpdateListener,
} from '../acp/client';
import { JsonRpcPeer, PeerClosed, RpcError } from '../acp/rpc';
import { type CodexSnapshot, codexSnapshots, mergeCodexUpdate } from '../fabric/plan-readings';
import { type AcpKind, promptRule } from './prompt-map';

/** The policy every thread and turn is started with: the strictest Codex has. Never "never". */
export const CODEX_APPROVAL_POLICY = 'untrusted';
/** EH1d: every approval goes to the person (through NVX Ancile), never to Codex's own model reviewer. */
export const CODEX_APPROVALS_REVIEWER = 'user';
/** Codex's own sandbox mode for a thread: writes only inside the thread's folder. */
export const CODEX_SANDBOX = 'workspace-write';
/** EH1d: each turn runs in the workspace sandbox with the network on, as Claude threads do. */
export const CODEX_SANDBOX_POLICY = { type: 'workspaceWrite', networkAccess: true } as const;
/** EH1d: the trust entry each thread passes for its folder, so Codex never writes "trusted" for it. */
export const CODEX_TRUST_LEVEL = 'untrusted';

const SETUP_MS = 30_000;

/** The CLI under the adapter is not the version NVX Ancile has tested. */
export class EngineVersionChanged extends Error {
  constructor(
    readonly found: string,
    readonly pin: string,
  ) {
    super(`The engine is ${found}; NVX Ancile has tested ${pin}`);
    this.name = 'EngineVersionChanged';
  }
}

/** EH1d: what decides beside the gate, as Codex reports it: names and counts only, never a rule's contents. */
export interface CodexGuards {
  /** Rule files in Codex's own rules folder, by name. */
  rules: string[];
  /** Its hooks, as "event (where from)". */
  hooks: string[];
  /** Its sandbox, in one plain line. */
  sandbox: string | null;
  /** Where Codex keeps its threads and settings. */
  storedIn: string | null;
}

/** EH1d: one model Codex lists (model/list). It has no price: it bills the plan or key Codex is signed in with. */
export interface CodexModel {
  /** The id Codex takes back in turn/start's `model`. */
  model: string;
  name: string;
  isDefault: boolean;
}

/** EH1d: a sign-in Codex runs itself (account/login/start): the page to open, and a code for a device sign-in. */
export interface CodexLogin {
  kind: 'browser' | 'device_code';
  loginId: string;
  url: string;
  code: string | null;
}

export interface CodexClientOptions extends AcpClientOptions {
  /** The version NVX Ancile has tested. A different one at initialise stops the adapter. */
  pin?: string | null;
  /** Codex's own rate-limit report, merged (the read, then each sparse update). */
  onRateLimits?: (snaps: Record<string, CodexSnapshot>) => void;
  /** Codex said its account changed: signed in (true) or out (false). */
  onAccount?: (signedIn: boolean) => void;
  /** EH1d: who pays changed with the account (an API key, or the ChatGPT plan). */
  onBilling?: (billing: ModelBilling) => void;
  /** EH1d: its own rules, hooks and sandbox, read when a session opens. */
  onGuards?: (g: CodexGuards) => void;
  /** EH1d: its own models (model/list), read when a session opens. */
  onModels?: (models: CodexModel[]) => void;
  /** EH1d: a sign-in it ran itself finished (account/login/completed). */
  onLogin?: (ok: boolean) => void;
  /** EH1d: read the models, hooks, rule names and sandbox state when a session opens (Core does; a check does not). */
  extras?: boolean;
  /** EH1d: Codex answers as a model inside an Ancile thread: an ephemeral thread, nothing saved by Codex. */
  ephemeral?: boolean;
  /** EH1d: list a folder's entry names (tests give their own). Never reads a file. */
  listDir?: (path: string) => Promise<string[]>;
}

/** EH1d: who pays for a turn, from the account's kind as Codex reports it (never the account itself). */
export function billingOfAccount(type: string | null | undefined): ModelBilling {
  switch ((type ?? '').toLowerCase()) {
    case 'apikey':
      return { kind: 'key', payer: 'openai' };
    case 'amazonbedrock':
      return { kind: 'key', payer: 'bedrock' };
    case 'gcp':
      return { kind: 'key', payer: 'vertex' };
    default:
      return { kind: 'plan', payer: 'openai' };
  }
}

/** EH1d: the folders a thread's trust entry names: its folder and, when it sits inside one, its git root. */
export function trustRoots(cwd: string, exists: (p: string) => boolean = existsSync): string[] {
  const first = resolve(cwd);
  const out = [first];
  let dir = first;
  for (let i = 0; i < 40; i++) {
    if (exists(join(dir, '.git'))) {
      if (dir !== first) out.push(dir);
      break;
    }
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return out;
}

/** EH1d: what a network ask is shown and gated as: reaching the host, never an empty "Run a command". */
export function networkAsk(ctx: Record<string, unknown>): { title: string; url: string; host: string } {
  const host = typeof ctx.host === 'string' && ctx.host.trim() ? ctx.host.trim() : 'a host it did not name';
  const proto = typeof ctx.protocol === 'string' ? ctx.protocol : 'https';
  const scheme = proto === 'http' ? 'http' : proto === 'https' ? 'https' : proto.toLowerCase();
  return { title: `Reach ${host}`, url: `${scheme}://${host}`, host };
}

/** EH1d: Codex's own words for why a turn failed, as one plain line each (codexErrorInfo). */
const TURN_ERRORS: Record<string, { title: (n: string) => string; hint: string; retryable?: boolean }> = {
  serverOverloaded: {
    title: (n) => `${n}'s servers are busy`,
    hint: 'What it wrote is kept. Send the message again in a minute, or continue on another model from the model chip.',
    retryable: true,
  },
  modelNotFound: {
    title: (n) => `${n} does not offer that model to this account`,
    hint: 'Choose another of its models from the model chip.',
  },
  sessionBudgetExceeded: {
    title: (n) => `${n} reached its own limit for this thread`,
    hint: 'What it wrote is kept. Start a new thread, or continue on another model from the model chip.',
  },
  tooManyDenials: {
    title: (n) => `${n} stopped after too many declined steps`,
    hint: 'What it wrote is kept. Say what it may do, then send the message again.',
  },
  sandboxError: {
    title: (n) => `${n}'s own sandbox could not run a step`,
    hint: 'What it wrote is kept. On Windows, Codex needs its sandbox set up once: run Codex by itself and follow its prompt.',
  },
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** The version in the app-server's user agent ("nvx-ancile/0.167.0 (Windows 10; x86_64) …"). */
export function versionOfUserAgent(ua: unknown): string | null {
  const s = str(ua);
  if (!s) return null;
  return /\/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/.exec(s)?.[1] ?? /(\d+\.\d+\.\d+)/.exec(s)?.[1] ?? null;
}

interface TokenTotals {
  input: number;
  output: number;
  cached: number;
}

function totalsOf(v: unknown): TokenTotals | null {
  if (!isObj(v)) return null;
  const t = isObj(v.tokenUsage) ? v.tokenUsage : v;
  const total = isObj(t.total) ? t.total : null;
  if (!total) return null;
  return {
    input: num(total.inputTokens),
    output: num(total.outputTokens) + num(total.reasoningOutputTokens),
    cached: num(total.cachedInputTokens),
  };
}

interface CodexItem {
  id: string;
  type: string;
  item: Record<string, unknown>;
}

interface OpenTurn {
  threadId: string;
  turnId: string | null;
  resolve: (r: StopReason) => void;
  reject: (e: Error) => void;
  /** The thread's token totals when the turn started, so the turn's own use is the difference. */
  before: TokenTotals | null;
}

/** Codex's app-server, behind the face live.ts drives (EngineConnection). */
export class CodexClient implements EngineConnection {
  private readonly peer: JsonRpcPeer;
  private listeners = new Set<UpdateListener>();
  private exited = false;
  private exitCode: number | null = null;
  private exitWaiters: ((e: EngineCrashed) => void)[] = [];
  private readonly items = new Map<string, CodexItem>();
  /** Items Codex asked about before running. */
  private readonly asked = new Set<string>();
  /** The gate's view of an item Codex started without asking (true: it may run unasked). */
  private readonly checks = new Map<string, Promise<boolean>>();
  private readonly stopped = new Set<string>();
  private readonly deltas = new Set<string>();
  private turn: OpenTurn | null = null;
  /** Turns that ended before their start was answered, by id. */
  private readonly ended = new Map<string, Record<string, unknown>>();
  private totals = new Map<string, TokenTotals>();
  /** EH1d: Codex's own dollar figure for each thread so far (micros), so a turn's share is the difference. */
  private readonly threadUsd = new Map<string, number>();
  private limits: Record<string, CodexSnapshot> = {};
  /** The version the app-server said at initialise. */
  version: string | null = null;
  /** Codex's own word: signed in, signed out, or not said. */
  signedIn: boolean | null = null;
  /** The account's kind as Codex names it (chatgpt, apiKey), never the email. */
  accountType: string | null = null;
  capabilities: EngineCapabilityRecord;
  /** EH1d: Codex checks what it ran without asking itself (here, not in live.ts). */
  readonly checksUnasked = true;
  /** EH1d and EH1e: Codex's own folder (its `codexHome`, honouring CODEX_HOME), from initialise. */
  codexHome: string | null = null;
  /** EH1d: the platform Codex says it runs on (windows, unix), from initialise. */
  platformFamily: string | null = null;
  /** EH1d: the models Codex listed, its rules, hooks and sandbox, once read. */
  models: CodexModel[] = [];
  guards: CodexGuards | null = null;
  /** EH1d: asks still open, by Codex's request id, so serverRequest/resolved can withdraw them. */
  private readonly openAsks = new Map<string, { threadId: string; callIds: string[] }>();
  /** EH1d: the thread Stop was pressed for: an ask still open is answered "cancel", not "decline". */
  private stopping: string | null = null;
  /** EH1d: the thread's trust entry was passed (so a check after the fact can say so). */
  private notedReview = new Set<string>();

  private constructor(
    private readonly proc: EngineProcess,
    private readonly host: AcpToolHost,
    declared: EngineCapabilityRecord,
    private readonly name: string,
    private readonly opts: CodexClientOptions,
  ) {
    this.capabilities = declared;
    const { stdin, stdout } = proc.child;
    if (!stdin || !stdout) throw new Error('The engine has no stdio');
    this.peer = new JsonRpcPeer(
      stdout,
      stdin,
      {
        request: (m, p, id) => this.onRequest(m, p, id),
        notification: (m, p) => this.onNotification(m, p),
      },
      { recordTraffic: opts.recordTraffic === true, omitVersion: true },
    );
    proc.child.on('exit', (code) => {
      this.exited = true;
      this.exitCode = code;
      const crash = new EngineCrashed(`${this.name} exited`, proc.stderr(), code);
      this.peer.close(crash);
      this.turn?.reject(crash);
      this.turn = null;
      for (const w of this.exitWaiters) w(crash);
      this.exitWaiters = [];
    });
    proc.child.on('error', (e) => {
      this.peer.close(new EngineCrashed(`${this.name} could not start: ${e.message}`, proc.stderr(), null));
    });
  }

  /** Start `codex app-server`, initialise, check the version, and ask whether it is signed in. */
  static async start(
    spec: SpawnSpec,
    host: AcpToolHost,
    declared: EngineCapabilityRecord,
    name: string,
    opts: CodexClientOptions = {},
  ): Promise<CodexClient> {
    const proc = (opts.spawn ?? spawnEngine)(spec);
    const c = new CodexClient(proc, host, declared, name, opts);
    try {
      // NVX Ancile says who it is: never another client's name.
      const init = await c.call<Record<string, unknown>>('initialize', { clientInfo: CLIENT_INFO });
      if (!isObj(init)) throw new RpcError(-32603, 'initialize had no result');
      c.version = versionOfUserAgent(init.userAgent);
      if (opts.pin && c.version && c.version !== opts.pin)
        throw new EngineVersionChanged(c.version, opts.pin);
      c.codexHome = str(init.codexHome) ?? null;
      c.platformFamily = str(init.platformFamily) ?? null;
      c.peer.notify('initialized', {});
      await c.readAccount();
      return c;
    } catch (e) {
      c.close();
      throw c.explain(e);
    }
  }

  /**
   * EH1e: Codex's own report of its MCP servers (`mcpServerStatus/list`). EH1f: every page, joined into one
   * `{ data }` (the reply is paged by `nextCursor`; the pinned schema's `ListMcpServerStatusResponse`).
   */
  async mcpStatus(threadId?: string): Promise<{ data: unknown[] }> {
    const data: unknown[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const r: { data?: unknown; nextCursor?: unknown } | null = await this.call('mcpServerStatus/list', {
        ...(threadId ? { threadId } : {}),
        ...(cursor ? { cursor } : {}),
      });
      if (Array.isArray(r?.data)) data.push(...r.data);
      cursor = typeof r?.nextCursor === 'string' && r.nextCursor ? r.nextCursor : null;
      if (!cursor) break;
    }
    return { data };
  }

  get authMethods(): AuthMethod[] {
    // Codex signs in with its own command (`codex login`), never through NVX Ancile.
    return [];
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

  get canLoad(): boolean {
    return this.capabilities.resumes_sessions;
  }

  /** The latest rate-limit report, merged. */
  get rateLimits(): Record<string, CodexSnapshot> {
    return this.limits;
  }

  onUpdate(f: UpdateListener): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  private call<T>(method: string, params: unknown, ms = this.opts.setupMs ?? SETUP_MS): Promise<T> {
    return withTimeout((signal) => this.peer.request<T>(method, params, { signal }), { ms });
  }

  /** Is Codex signed in? Its own report; the sign-in itself is never asked for or kept. */
  async readAccount(): Promise<boolean | null> {
    const r = await this.call<Record<string, unknown>>('account/read', { refreshToken: false });
    if (!isObj(r)) return this.signedIn;
    const account = isObj(r.account) ? r.account : null;
    this.accountType = str(account?.type) ?? null;
    this.signedIn = !!account || r.requiresOpenaiAuth === false;
    if (account) this.opts.onBilling?.(this.billing);
    return this.signedIn;
  }

  /** EH1d: who pays for this Codex's turns: the key it is signed in with, or the ChatGPT plan. */
  get billing(): ModelBilling {
    return billingOfAccount(this.accountType);
  }

  /** EH1d: Codex's own models (model/list, a few pages at most). No price: each bills as the account does. */
  async readModels(): Promise<CodexModel[]> {
    const out: CodexModel[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 3; page++) {
      const r: Record<string, unknown> = await this.call<Record<string, unknown>>('model/list', {
        ...(cursor ? { cursor } : {}),
        includeHidden: false,
      });
      for (const m of Array.isArray(r?.data) ? r.data : []) {
        if (!isObj(m) || m.hidden === true) continue;
        const model = str(m.model) ?? str(m.id);
        if (!model) continue;
        out.push({ model, name: str(m.displayName) ?? model, isDefault: m.isDefault === true });
      }
      cursor = str(r?.nextCursor) ?? null;
      if (!cursor) break;
    }
    this.models = out.slice(0, 60);
    this.opts.onModels?.(this.models);
    return this.models;
  }

  /**
   * EH1d: what decides beside the gate, for the card: its hooks (hooks/list), its rule files by name (the rules
   * folder in its own home, listed, never read) and its sandbox (on Windows, windowsSandbox/readiness).
   */
  async readGuards(cwd: string): Promise<CodexGuards> {
    const hooks: string[] = [];
    const listed = await this.call<Record<string, unknown>>('hooks/list', { cwds: [cwd] }).catch(() => null);
    for (const entry of Array.isArray(listed?.data) ? listed.data : []) {
      if (!isObj(entry)) continue;
      for (const h of Array.isArray(entry.hooks) ? entry.hooks : []) {
        if (!isObj(h) || h.enabled === false) continue;
        const event = str(h.eventName) ?? 'a hook';
        const from = str(h.source);
        hooks.push(from ? `${event} (${from})` : event);
      }
    }
    let rules: string[] = [];
    if (this.codexHome) {
      const list = this.opts.listDir ?? ((p: string) => readdir(p));
      rules = (await list(join(this.codexHome, 'rules')).catch(() => [] as string[]))
        .filter((n) => n.endsWith('.rules'))
        .sort()
        .slice(0, 50);
    }
    let sandbox: string | null =
      "Writes only inside the thread's folder; network on. NVX Ancile decides each action as if unsandboxed.";
    if (/windows/i.test(this.platformFamily ?? '')) {
      const r = await this.call<Record<string, unknown>>('windowsSandbox/readiness', undefined).catch(
        () => null,
      );
      const status = str(r?.status);
      sandbox =
        status === 'ready'
          ? "Its Windows sandbox is set up: writes only inside the thread's folder."
          : status === 'updateRequired'
            ? 'Its Windows sandbox needs an update, so nothing is sandboxed until Codex updates it. NVX Ancile still decides every action.'
            : 'No sandbox on Windows until Codex sets one up. NVX Ancile still decides every action.';
    }
    this.guards = {
      rules,
      hooks: hooks.slice(0, 50),
      sandbox,
      storedIn: this.codexHome ? `${this.codexHome} (Codex's own folder: its threads and settings)` : null,
    };
    this.opts.onGuards?.(this.guards);
    return this.guards;
  }

  /**
   * EH1d: start Codex's own sign-in (account/login/start): a browser sign-in, or a device code for a computer with
   * no browser at hand. Codex runs the callback and keeps the tokens; NVX Ancile sees only the page and the code.
   * Never the `chatgptAuthTokens` login, which would hand tokens to NVX Ancile.
   */
  async startLogin(kind: 'browser' | 'device_code'): Promise<CodexLogin> {
    const r = await this.call<Record<string, unknown>>('account/login/start', {
      type: kind === 'browser' ? 'chatgpt' : 'chatgptDeviceCode',
    });
    const loginId = str(r?.loginId);
    const url = str(r?.authUrl) ?? str(r?.verificationUrl);
    if (!loginId || !url) throw new RpcError(-32603, 'account/login/start gave no page to open');
    return { kind, loginId, url, code: kind === 'device_code' ? (str(r?.userCode) ?? null) : null };
  }

  /** Codex's own report of the plan's allowance (account/rateLimits/read). */
  async readRateLimits(): Promise<Record<string, CodexSnapshot>> {
    const r = await this.call<unknown>('account/rateLimits/read', {});
    const snaps = codexSnapshots(r);
    if (Object.keys(snaps).length) {
      this.limits = snaps;
      this.opts.onRateLimits?.(this.limits);
    }
    return snaps;
  }

  /** No sign-in method is offered over the protocol: Codex's own command signs in. */
  async authenticate(_methodId: string): Promise<void> {
    throw new EngineAuthRequired([]);
  }

  /**
   * EH1d: the one place a thread's own settings are built (`thread/start.config`, Codex's session-flags layer).
   * An untrusted trust entry for the folder (and its git root), so starting the thread never writes "trusted" into
   * the person's Codex config and a project's own MCP servers, rules and hooks stay off. EH1e adds the shared MCP
   * pool's servers here and nowhere else.
   */
  threadConfig(cwd: string): Record<string, unknown> {
    const projects: Record<string, { trust_level: string }> = {};
    for (const root of trustRoots(cwd)) projects[root] = { trust_level: CODEX_TRUST_LEVEL };
    return { projects };
  }

  /** A thread's settings. EH1e's MCP offer joins the trust entry in one `config`, never replacing it. */
  private threadParams(cwd: string, mcp?: Record<string, unknown>) {
    return {
      cwd,
      approvalPolicy: CODEX_APPROVAL_POLICY,
      approvalsReviewer: CODEX_APPROVALS_REVIEWER,
      sandbox: CODEX_SANDBOX,
      config: { ...mcp, ...this.threadConfig(cwd) },
    };
  }

  /** EH1e: Codex's own report says whether anything else is still on; a server left on is recorded. */
  private confirmOffer(offer: McpOfferFor | null | undefined, threadId: string): void {
    if (!offer) return;
    void this.mcpStatus(threadId)
      .then((status) => offer.confirm(status))
      .catch(() => undefined);
  }

  async newSession(cwd: string, model?: string | null): Promise<string> {
    if (this.signedIn === false) throw new EngineAuthRequired([]);
    try {
      // EH1e: the pool's proxy is the only MCP server this thread has; every other one is switched off.
      const offer = await this.opts.mcpOffer?.({ http: true }).catch(() => null);
      const r = await this.call<{ thread?: { id?: unknown } }>('thread/start', {
        ...this.threadParams(cwd, offer?.codexConfig),
        ...(model && { model }),
        ...(this.opts.ephemeral && { ephemeral: true }),
      });
      const id = r?.thread?.id;
      if (typeof id !== 'string' || !id) throw new RpcError(-32603, 'thread/start had no thread id');
      if (this.opts.extras) void this.readExtras(cwd);
      this.confirmOffer(offer, id);
      return id;
    } catch (e) {
      throw this.explain(e);
    }
  }

  /** EH1d: the card's figures, read once a thread is open; a failure leaves the card as it was. */
  private async readExtras(cwd: string): Promise<void> {
    await Promise.all([
      this.readModels().catch(() => undefined),
      this.readGuards(cwd).catch(() => undefined),
    ]);
  }

  async loadSession(sessionId: string, cwd: string): Promise<void> {
    if (this.signedIn === false) throw new EngineAuthRequired([]);
    try {
      // EH1e: a resumed thread gets the same offer, so it never falls back to the person's own servers.
      const offer = await this.opts.mcpOffer?.({ http: true }).catch(() => null);
      await this.call('thread/resume', {
        threadId: sessionId,
        ...this.threadParams(cwd, offer?.codexConfig),
      });
      this.confirmOffer(offer, sessionId);
      if (this.opts.extras) void this.readExtras(cwd);
    } catch (e) {
      throw this.explain(e);
    }
  }

  /** Start a turn and wait for Codex to finish it (turn/completed). */
  async prompt(sessionId: string, text: string, signal?: AbortSignal): Promise<StopReason> {
    if (this.turn) throw new RpcError(-32603, 'A turn is already running in this Codex thread');
    const done = new Promise<StopReason>((resolve, reject) => {
      this.turn = {
        threadId: sessionId,
        turnId: null,
        resolve,
        reject,
        before: this.totals.get(sessionId) ?? null,
      };
    });
    // Ended (a crash) while turn/start is still unanswered: the request's own failure is what is thrown.
    done.catch(() => undefined);
    const open = this.turn as unknown as OpenTurn;
    const onAbort = () => this.cancel(sessionId);
    signal?.addEventListener('abort', onAbort, { once: true });
    this.stopping = null;
    try {
      const r = await this.peer.request<{ turn?: { id?: unknown } }>('turn/start', {
        threadId: sessionId,
        input: [{ type: 'text', text }],
        approvalPolicy: CODEX_APPROVAL_POLICY,
        approvalsReviewer: CODEX_APPROVALS_REVIEWER,
        sandboxPolicy: CODEX_SANDBOX_POLICY,
      });
      const id = r?.turn?.id;
      if (typeof id !== 'string' || !id) throw new RpcError(-32603, 'turn/start had no turn id');
      open.turnId = id;
      const early = this.ended.get(id);
      if (early) {
        this.ended.delete(id);
        this.endTurn(early);
      }
      const stop = await done;
      await this.readThreadUsage(sessionId);
      return stop;
    } catch (e) {
      if (this.turn === open) this.turn = null;
      throw this.explain(e);
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * EH1d: Codex's own estimate for the thread (account/usage/read), as a figure for the receipt: what the turn cost
   * on an API key (its dollars), or the plan's credits. Asked briefly; nothing on the receipt changes without it.
   */
  private async readThreadUsage(threadId: string): Promise<void> {
    const r = await this.call<Record<string, unknown>>('account/usage/read', { threadId }, 3_000).catch(
      () => null,
    );
    const u = isObj(r?.threadUsage) ? r.threadUsage : null;
    if (!u) return;
    const nat = typeof u.nativeUsageUsdMicros === 'number' ? u.nativeUsageUsdMicros : null;
    const est = typeof u.estimatedUsageUsdMicros === 'number' ? u.estimatedUsageUsdMicros : null;
    const usd = nat ?? est;
    const before = this.threadUsd.get(threadId) ?? 0;
    if (usd !== null) this.threadUsd.set(threadId, usd);
    this.emit(threadId, {
      sessionUpdate: 'ancile_cost',
      // The thread's total so far less what earlier turns already counted: this turn's share.
      cost_usd: usd === null ? null : Math.max(0, usd - before) / 1e6,
      estimated: nat === null,
      credits_micros:
        typeof u.estimatedUsageCreditsMicros === 'number' ? u.estimatedUsageCreditsMicros : null,
    });
  }

  /** Ask Codex to stop the turn; it ends the turn as interrupted. */
  cancel(sessionId: string): void {
    const t = this.turn;
    this.stopping = sessionId;
    if (!t || t.threadId !== sessionId || !t.turnId) return;
    void this.peer
      .request('turn/interrupt', { threadId: t.threadId, turnId: t.turnId })
      .catch(() => undefined);
  }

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

  whenGone(): Promise<EngineCrashed> {
    if (this.exited)
      return Promise.resolve(new EngineCrashed(`${this.name} exited`, this.proc.stderr(), this.exitCode));
    return new Promise((r) => this.exitWaiters.push(r));
  }

  private explain(e: unknown): Error {
    if (
      e instanceof EngineAuthRequired ||
      e instanceof EngineCrashed ||
      e instanceof EngineVersionChanged ||
      e instanceof AncileError
    )
      return e;
    if (
      e instanceof RpcError &&
      /unauthori[sz]ed|not (signed|logged) in|login required|auth/i.test(e.message)
    )
      return new EngineAuthRequired([]);
    if (e instanceof PeerClosed || (e instanceof Error && e.name === 'PeerClosed'))
      return new EngineCrashed(`${this.name} stopped`, this.proc.stderr(), this.exitCode);
    return e instanceof Error ? e : new Error(String(e));
  }

  /* ---- what Codex says ------------------------------------------------------------------------ */

  private emit(threadId: string, update: Record<string, unknown>): void {
    const n = { sessionId: threadId, update } as unknown as SessionNotification;
    for (const f of this.listeners) {
      try {
        f(n);
      } catch {
        // a listener's fault never reaches the engine
      }
    }
  }

  private threadOf(p: Record<string, unknown>): string {
    return str(p.threadId) ?? this.turn?.threadId ?? '';
  }

  private onNotification(method: string, params: unknown): void {
    const p = isObj(params) ? params : {};
    switch (method) {
      case 'item/agentMessage/delta': {
        const delta = str(p.delta) ?? (typeof p.delta === 'string' ? p.delta : '');
        if (!delta) return;
        if (str(p.itemId)) this.deltas.add(p.itemId as string);
        this.emit(this.threadOf(p), {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: delta },
        });
        return;
      }
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta': {
        const delta = typeof p.delta === 'string' ? p.delta : '';
        if (!delta) return;
        if (str(p.itemId)) this.deltas.add(p.itemId as string);
        this.emit(this.threadOf(p), {
          sessionUpdate: 'agent_thought_chunk',
          content: { type: 'text', text: delta },
        });
        return;
      }
      case 'item/started':
        this.itemStarted(this.threadOf(p), p.item);
        return;
      case 'item/completed':
        this.itemCompleted(this.threadOf(p), p.item);
        return;
      case 'item/commandExecution/outputDelta': {
        // It is running: if Codex did not ask, the gate's view decides whether the turn goes on.
        const id = str(p.itemId);
        if (id) this.ranUnasked(this.threadOf(p), id);
        return;
      }
      case 'turn/plan/updated': {
        const plan = Array.isArray(p.plan) ? p.plan : [];
        this.emit(this.threadOf(p), { sessionUpdate: 'plan', entries: plan });
        return;
      }
      case 'thread/tokenUsage/updated': {
        const t = totalsOf(p);
        const thread = this.threadOf(p);
        if (!t || !thread) return;
        this.totals.set(thread, t);
        const before = this.turn?.threadId === thread ? this.turn.before : null;
        this.emit(thread, {
          sessionUpdate: 'ancile_usage',
          input_tokens: Math.max(0, t.input - (before?.input ?? 0)),
          output_tokens: Math.max(0, t.output - (before?.output ?? 0)),
          cached_tokens: Math.max(0, t.cached - (before?.cached ?? 0)),
        });
        return;
      }
      case 'turn/completed': {
        const turn = isObj(p.turn) ? p.turn : {};
        const id = str(turn.id);
        if (this.turn && id && this.turn.turnId === null) {
          // Ended before turn/start was answered: kept until it is.
          this.ended.set(id, turn);
          return;
        }
        if (this.turn && (!id || id === this.turn.turnId)) this.endTurn(turn);
        return;
      }
      case 'account/rateLimits/updated':
        this.limits = mergeCodexUpdate(this.limits, p);
        this.opts.onRateLimits?.(this.limits);
        return;
      case 'account/updated': {
        const signedIn = p.authMode !== null && p.authMode !== undefined;
        this.signedIn = signedIn;
        // EH1d: who pays follows the account: an API key bills the key, a ChatGPT sign-in the plan.
        if (signedIn) {
          this.accountType = /api/i.test(String(p.authMode)) ? 'apiKey' : 'chatgpt';
          this.opts.onBilling?.(this.billing);
        }
        this.opts.onAccount?.(signedIn);
        return;
      }
      case 'account/login/completed':
        this.opts.onLogin?.(p.success === true);
        return;
      case 'serverRequest/resolved': {
        // EH1d: Codex settled an ask elsewhere (the turn was interrupted): its open approval is withdrawn.
        const open = this.openAsks.get(String(p.requestId));
        if (!open) return;
        this.openAsks.delete(String(p.requestId));
        for (const toolCallId of open.callIds)
          void this.host.withdraw?.({ sessionId: open.threadId, toolCallId }).catch(() => undefined);
        return;
      }
      case 'error': {
        // EH1d: Codex says it is retrying (willRetry): the thread says so instead of going quiet.
        if (p.willRetry !== true) return;
        const err = isObj(p.error) ? p.error : {};
        const said = str(err.message);
        this.emit(this.threadOf(p), {
          sessionUpdate: 'ancile_activity',
          detail: `${this.name} is retrying${said ? `: ${said.slice(0, 160)}` : ''}`,
        });
        return;
      }
      case 'item/autoApprovalReview/completed': {
        // EH1d: Codex's own model reviewer decided an approval instead of NVX Ancile (approvalsReviewer is pinned to
        // the person; a managed setting may still force it). What it let through is checked as run unasked.
        const thread = this.threadOf(p);
        const target = str(p.targetItemId);
        if (target) this.asked.delete(target);
        if (!this.notedReview.has(thread)) {
          this.notedReview.add(thread);
          this.emit(thread, {
            sessionUpdate: 'ancile_activity',
            detail: `${this.name}'s own reviewer answered an approval. NVX Ancile checks what it let through.`,
          });
        }
        if (target && this.items.has(target) && !this.checks.has(target)) {
          const it = this.items.get(target) as CodexItem;
          this.startCheck(thread, it);
        }
        return;
      }
      default:
        // thread/started, turn/started, diffs, MCP status and anything newer: nothing for the thread.
        return;
    }
  }

  private endTurn(turn: Record<string, unknown>): void {
    const t = this.turn;
    if (!t) return;
    this.turn = null;
    const status = str(turn.status);
    if (status === 'completed') {
      t.resolve('end_turn');
      return;
    }
    if (status === 'interrupted') {
      t.resolve('cancelled');
      return;
    }
    const err = isObj(turn.error) ? turn.error : {};
    const info = err.codexErrorInfo;
    const kind = typeof info === 'string' ? info : isObj(info) ? (Object.keys(info)[0] ?? '') : '';
    const message = str(err.message) ?? 'Codex did not say why';
    if (/^usageLimitExceeded$/i.test(kind)) {
      t.reject(new RpcError(429, `Usage limit reached: ${message}`));
      return;
    }
    if (/^unauthorized$/i.test(kind)) {
      t.reject(new EngineAuthRequired([]));
      return;
    }
    if (/^contextWindowExceeded$/i.test(kind)) {
      t.resolve('max_tokens');
      return;
    }
    if (/^rateLimitExceeded$/i.test(kind)) {
      t.reject(new RpcError(429, `Rate limit reached: ${message}`));
      return;
    }
    const known = TURN_ERRORS[kind];
    if (known) {
      t.reject(
        new AncileError({
          code: 'engine.crashed',
          title: known.title(this.name),
          hint: known.hint,
          status: 502,
          retryable: known.retryable === true,
          errorClass: known.retryable ? 'transient' : 'permanent',
        }),
      );
      return;
    }
    t.reject(
      new AncileError({
        code: 'engine.crashed',
        title: `${this.name} could not finish this turn`,
        hint: `It said: ${message.slice(0, 300)}. What it wrote is kept. Send the message again to carry on.`,
        status: 502,
        errorClass: 'transient',
      }),
    );
  }

  /** The ACP tool call a Codex item is shown as in the thread. */
  private toolCallOf(it: CodexItem): Record<string, unknown> | null {
    const i = it.item;
    switch (it.type) {
      case 'commandExecution':
        return {
          title: str(i.command) ?? 'Run a command',
          kind: 'execute',
          rawInput: { command: str(i.command) ?? '', ...(str(i.cwd) && { cwd: i.cwd }) },
        };
      case 'fileChange': {
        const paths = this.pathsOf(it);
        return {
          title: paths.length ? `Change ${paths.join(', ')}` : 'Change files',
          kind: 'edit',
          rawInput: { paths },
          locations: paths.map((path) => ({ path })),
        };
      }
      case 'mcpToolCall':
        return {
          title: `${str(i.server) ?? 'mcp'}.${str(i.tool) ?? 'tool'}`,
          kind: 'other',
          rawInput: {
            server: str(i.server) ?? 'mcp',
            tool: str(i.tool) ?? 'tool',
            arguments: isObj(i.arguments) ? i.arguments : {},
          },
        };
      case 'webSearch':
        return {
          title: `Search the web: ${str(i.query) ?? ''}`,
          kind: 'fetch',
          rawInput: { query: str(i.query) ?? '' },
        };
      case 'imageView':
        return {
          title: `Look at ${str(i.path) ?? 'an image'}`,
          kind: 'read',
          rawInput: { path: str(i.path) ?? '' },
          ...(str(i.path) && { locations: [{ path: i.path }] }),
        };
      default:
        return null;
    }
  }

  private pathsOf(it: CodexItem | undefined): string[] {
    const changes = it && Array.isArray(it.item.changes) ? it.item.changes : [];
    return changes.flatMap((c) => (isObj(c) && str(c.path) ? [c.path as string] : []));
  }

  private itemStarted(threadId: string, raw: unknown): void {
    if (!isObj(raw) || !str(raw.id) || !str(raw.type)) return;
    const it: CodexItem = { id: raw.id as string, type: raw.type as string, item: raw };
    this.items.set(it.id, it);
    const tc = this.toolCallOf(it);
    if (!tc) return;
    this.emit(threadId, { sessionUpdate: 'tool_call', toolCallId: it.id, status: 'in_progress', ...tc });
    if (this.asked.has(it.id)) return;
    this.startCheck(threadId, it);
  }

  /**
   * The gate's view of an item Codex runs without asking, worked out now so it is ready when Codex shows it ran. A
   * command Codex parsed into reads, listings and searches is checked as those (a read inside the folder passes);
   * anything else it ran is checked as the command.
   */
  private startCheck(threadId: string, it: CodexItem): void {
    const rule = promptRule('codex', `item:${it.type}`);
    const host = this.host;
    const tc = this.toolCallOf(it);
    if (!tc || rule.treatment !== 'check' || !host.checkUnasked) return;
    const reqs = this.readsOf(it) ?? [{ kind: rule.as, tool: rule.tool, ...tc }];
    const check = Promise.all(
      reqs.map((r) =>
        (host.checkUnasked as NonNullable<AcpToolHost['checkUnasked']>)({
          sessionId: threadId,
          toolCallId: it.id,
          ...r,
        } as never).catch(() => false),
      ),
    ).then((all) => all.every(Boolean));
    this.checks.set(it.id, check);
    // Kinds Codex never asks about (a web search, an image) are acted on as soon as the gate answers. A command, a
    // file change and an MCP tool may still be asked about (an MCP tool through an elicitation): acted on when they
    // show they ran.
    if (it.type === 'webSearch' || it.type === 'imageView') this.ranUnasked(threadId, it.id);
  }

  /**
   * A command Codex parsed into reads, listings and searches only (its `commandActions`), as the reads the gate
   * checks; null when any part is something else (then the command itself is checked).
   */
  private readsOf(it: CodexItem): Record<string, unknown>[] | null {
    if (it.type !== 'commandExecution') return null;
    return readsOfActions(it.item.commandActions, str(it.item.cwd) ?? '.', str(it.item.command));
  }

  /* ---- what Codex asks of Ancile --------------------------------------------------------------- */

  private async onRequest(method: string, params: unknown, rpcId?: number | string): Promise<unknown> {
    const p = isObj(params) ? params : {};
    if (method === 'mcpServer/elicitation/request') return this.elicitation(p, rpcId);
    const rule = promptRule('codex', method);
    const itemId = str(p.itemId) ?? str(p.callId) ?? str(p.call_id) ?? `${method}:${Date.now()}`;
    this.asked.add(itemId);
    if (rule.treatment === 'decline') throw new RpcError(-32601, `NVX Ancile does not answer ${method}`);
    const threadId = this.threadOf(p);
    // Several approvals can share one item (a command's subcommands): each has its own approvalId.
    const callId = str(p.approvalId) ?? itemId;
    const calls = this.permissionCalls(method, rule.as, itemId, callId, p);
    const allowed = await this.askAll(threadId, calls, rpcId);
    return answerFor(method, allowed, p, !allowed && this.stopping === threadId);
  }

  /**
   * Ask the gate about each call one Codex request became, through the host ("Ancile decides": an allow settles it).
   * One no is the answer. While asked, the request is open, so Codex can withdraw it (serverRequest/resolved).
   */
  private async askAll(
    threadId: string,
    calls: Record<string, unknown>[],
    rpcId: number | string | undefined,
    how: PermissionHow = {},
  ): Promise<boolean> {
    const key = rpcId === undefined ? null : String(rpcId);
    if (key) this.openAsks.set(key, { threadId, callIds: calls.map((c) => String(c.toolCallId ?? '')) });
    try {
      let allowed = calls.length > 0;
      for (const toolCall of calls) {
        const a = await this.host.permission(
          {
            sessionId: threadId,
            toolCall,
            options: [
              { optionId: 'allow', kind: 'allow_once', name: 'Allow once' },
              { optionId: 'reject', kind: 'reject_once', name: 'Decline' },
            ],
          } as never,
          { ancileDecides: true, ...how },
        );
        if (a.outcome !== 'selected' || a.optionId !== 'allow') {
          allowed = false;
          break;
        }
      }
      return allowed;
    } finally {
      if (key) this.openAsks.delete(key);
    }
  }

  /**
   * EH1d: an MCP server's elicitation. With no fields to fill in it is Codex asking before an MCP tool runs (its
   * default), so it is gated as that tool call, on the call's real arguments. A form for the person to fill in, or a
   * page to open, is declined: NVX Ancile never fills one in for an engine.
   */
  private async elicitation(p: Record<string, unknown>, rpcId?: number | string): Promise<unknown> {
    const mode = str(p.mode) ?? 'form';
    const schema = isObj(p.requestedSchema) ? p.requestedSchema : {};
    const fields = isObj(schema.properties) ? Object.keys(schema.properties).length : 0;
    if (mode === 'url' || fields > 0) return { action: 'decline' };
    const server = str(p.serverName) ?? 'mcp';
    const threadId = this.threadOf(p);
    const meta = isObj(p._meta) ? p._meta : {};
    // The MCP call Codex has started for this server and not finished: the one it asks about.
    const item = [...this.items.values()]
      .reverse()
      .find(
        (i) =>
          i.type === 'mcpToolCall' && str(i.item.server) === server && str(i.item.status) !== 'completed',
      );
    const tool = str(item?.item.tool) ?? str(meta.tool_name) ?? str(meta.toolName) ?? 'tool';
    const args = isObj(item?.item.arguments)
      ? item?.item.arguments
      : isObj(meta.tool_params)
        ? meta.tool_params
        : {};
    const callId = item?.id ?? `elicitation:${String(rpcId ?? Date.now())}`;
    this.asked.add(callId);
    const allowed = await this.askAll(
      threadId,
      [
        {
          toolCallId: callId,
          title: `${server}.${tool}`,
          kind: 'other',
          rawInput: { server, tool, arguments: args },
        },
      ],
      rpcId,
      { tool: 'Mcp' },
    );
    return allowed ? { action: 'accept', content: {} } : { action: 'decline' };
  }

  private itemCompleted(threadId: string, raw: unknown): void {
    if (!isObj(raw) || !str(raw.id) || !str(raw.type)) return;
    const id = raw.id as string;
    const type = raw.type as string;
    const it: CodexItem = { id, type, item: { ...(this.items.get(id)?.item ?? {}), ...raw } };
    this.items.set(id, it);
    if (type === 'agentMessage' || type === 'reasoning') {
      // An answer that arrived whole, without deltas: shown once.
      if (this.deltas.has(id)) return;
      const text =
        type === 'agentMessage'
          ? (str(raw.text) ?? '')
          : (Array.isArray(raw.summary) ? raw.summary : []).filter((s) => typeof s === 'string').join('\n');
      if (text)
        this.emit(threadId, {
          sessionUpdate: type === 'agentMessage' ? 'agent_message_chunk' : 'agent_thought_chunk',
          content: { type: 'text', text },
        });
      return;
    }
    const tc = this.toolCallOf(it);
    if (!tc) return;
    const status = str(raw.status);
    if (status !== 'declined') this.ranUnasked(threadId, id);
    const ok = status === 'completed';
    const output =
      str(raw.aggregatedOutput) ??
      (isObj(raw.result) || Array.isArray(raw.result) ? JSON.stringify(raw.result) : str(raw.error)) ??
      (status === 'declined' ? 'Declined' : '');
    this.emit(threadId, {
      sessionUpdate: 'tool_call_update',
      toolCallId: id,
      status: ok ? 'completed' : 'failed',
      rawOutput: output,
    });
  }

  /** Codex ran something without asking: when the gate would not have let it through unasked, stop the turn. */
  private ranUnasked(threadId: string, itemId: string): void {
    if (this.asked.has(itemId) || this.stopped.has(itemId)) return;
    const check = this.checks.get(itemId);
    if (!check) return;
    void check.then((mayRun) => {
      if (mayRun || this.asked.has(itemId) || this.stopped.has(itemId)) return;
      this.stopped.add(itemId);
      const it = this.items.get(itemId);
      const tc = it ? this.toolCallOf(it) : null;
      void this.host.noteUnasked?.({
        sessionId: threadId,
        toolCallId: itemId,
        title: str(tc?.title) ?? itemId,
      });
      this.cancel(threadId);
    });
  }

  /**
   * The ACP permission requests one Codex request becomes. A command: a network ask is "Reach <host>" (Codex sends no
   * command for one); input to a running command is asked as that; a command Codex parsed into reads, listings and
   * searches only is asked as those reads, so rules settle it; anything else is the command, decided as if
   * unsandboxed (Codex reruns a command its sandbox blocks without asking again). A file change: one per path.
   */
  private permissionCalls(
    method: string,
    as: AcpKind,
    itemId: string,
    callId: string,
    p: Record<string, unknown>,
  ): Record<string, unknown>[] {
    const reason = str(p.reason);
    if (as === 'execute') {
      const item = this.items.get(itemId)?.item ?? {};
      const raw = p.command ?? item.command;
      const command = Array.isArray(raw) ? raw.map(String).join(' ') : (str(raw) ?? '');
      const cwd = str(p.cwd) ?? str(item.cwd);
      const net = isObj(p.networkApprovalContext) ? p.networkApprovalContext : null;
      if (net && !command) {
        const n = networkAsk(net);
        return [
          {
            toolCallId: callId,
            title: n.title,
            kind: 'fetch',
            rawInput: { url: n.url, host: n.host, ...(reason && { reason }) },
          },
        ];
      }
      if (str(p.kind) === 'writeStdin')
        return [
          {
            toolCallId: callId,
            title: `Type into the running command${command ? ` "${command.slice(0, 80)}"` : ''}`,
            kind: 'execute',
            rawInput: { command, stdin: true, ...(cwd && { cwd }), ...(reason && { reason }) },
          },
        ];
      const reads = readsOfActions(p.commandActions ?? item.commandActions, cwd ?? '.', command);
      if (reads)
        return reads.map((r, i) => ({ ...r, toolCallId: reads.length > 1 ? `${callId}#${i}` : callId }));
      return [
        {
          toolCallId: callId,
          title: command || 'Run a command',
          kind: 'execute',
          rawInput: { command, ...(cwd && { cwd }), ...(reason && { reason }) },
        },
      ];
    }
    if (as === 'edit') {
      const paths = [...this.pathsOf(this.items.get(itemId))];
      // The first version of the protocol carries the changes on the request itself.
      if (isObj(p.changes)) paths.push(...Object.keys(p.changes));
      const root = str(p.grantRoot);
      if (root) paths.push(root);
      if (!paths.length)
        return [
          {
            toolCallId: callId,
            title: `${this.name} asks to change files and did not say which`,
            kind: 'other',
            rawInput: { method, ...(reason && { reason }) },
          },
        ];
      const unique = [...new Set(paths)];
      return unique.map((path, i) => ({
        toolCallId: unique.length > 1 ? `${callId}#${i}` : callId,
        title: `Change ${path}`,
        kind: 'edit',
        locations: [{ path }],
        rawInput: { path, ...(reason && { reason }) },
      }));
    }
    return [
      {
        toolCallId: callId,
        title: reason ? `${method}: ${reason}` : method,
        kind: as,
        rawInput: { method, ...p },
      },
    ];
  }
}

/**
 * EH1d: a command Codex parsed into reads, listings and searches only (its `commandActions`), as the reads the gate
 * decides (a read inside the folder passes by rule); null when any part is something else, or nothing was parsed.
 */
export function readsOfActions(
  actions: unknown,
  cwd: string,
  command: string | null | undefined,
): Record<string, unknown>[] | null {
  const list = Array.isArray(actions) ? actions : [];
  if (!list.length) return null;
  const out: Record<string, unknown>[] = [];
  for (const a of list) {
    if (!isObj(a)) return null;
    const rule = promptRule('codex', `command:${str(a.type) ?? 'unknown'}`);
    if (rule.treatment !== 'check' || !rule.tool) return null;
    const raw = str(a.path) ?? cwd;
    const path = isAbsolute(raw) || /^[a-zA-Z]:[\\/]/.test(raw) ? raw : join(cwd, raw);
    out.push({
      kind: rule.as,
      tool: rule.tool,
      title: str(a.command) ?? command ?? path,
      rawInput: { path, ...(str(a.query) && { pattern: a.query }) },
      locations: [{ path }],
    });
  }
  return out;
}

/**
 * Codex's answer to an approval request: yes once, or no. Never for the session, never a standing rule. EH1d: a no
 * while the person stopped the run is "cancel" (Codex interrupts the turn), not "decline" (it carries on).
 */
export function answerFor(
  method: string,
  allowed: boolean,
  params: Record<string, unknown> = {},
  stopping = false,
): unknown {
  if (method === 'execCommandApproval' || method === 'applyPatchApproval')
    return { decision: allowed ? 'approved' : 'denied' };
  if (method === 'item/permissions/requestApproval')
    return allowed
      ? { permissions: isObj(params.permissions) ? params.permissions : {}, scope: 'turn' }
      : { permissions: {} };
  return { decision: allowed ? 'accept' : stopping ? 'cancel' : 'decline' };
}
