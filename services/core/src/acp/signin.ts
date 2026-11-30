/**
 * ------------------------------------------------------------------
 *  Title    |  Engine sign-in
 *  Ref      |  docs/engines.md · GR36 · EH1a · EH1b (sign in through the terminal)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  "Sign in" on an engine's card opens the engine's own
 *           |  sign-in. Ancile never reads, stores or forwards the
 *           |  login: it starts the engine, asks it which sign-in
 *           |  methods it has, and hands the choice to the engine.
 *  How      |  The engine is started with a host that refuses every
 *           |  request, and told Ancile can run a terminal sign-in
 *           |  (ACP `clientCapabilities.auth.terminal`). In order:
 *           |  1 an allowed login already set up (Gemini CLI's key or
 *           |    Vertex) is used with `authenticate`;
 *           |  2 a terminal method the engine lists, or failing that
 *           |    the sign-in command its maker documents, runs in a
 *           |    tab of Ancile's terminal (WS2's manager), where the
 *           |    person types; when the program ends the card checks
 *           |    again (a session opened in an empty folder of
 *           |    Ancile's own, never a prompt) and says signed in or
 *           |    out; a tab closed first changes nothing;
 *           |  3 a method the engine runs itself (a browser window) is
 *           |    started with `authenticate`;
 *           |  4 without a terminal here, the command is shown to run.
 *           |  A sign-in method the maker's terms do not allow (a
 *           |  Google login for Gemini CLI) is never offered until the
 *           |  person has chosen Use anyway. An engine that lists no
 *           |  method over the protocol but documents a sign-in
 *           |  command of its own (Copilot's /login) gets that command.
 *           |  EH1d: Codex signs in over its own protocol
 *           |  (account/login/start): a page to open in the browser,
 *           |  or, for a computer with no browser at hand, a page and a
 *           |  one-time code for any device. Codex runs the callback
 *           |  and keeps the tokens; its process stays up until Codex
 *           |  says the sign-in finished (or ten minutes pass). Never
 *           |  the login that hands tokens to the client. Its own
 *           |  `codex login` in a terminal tab is the fallback.
 *  Note     |  What the sign-in program prints goes to the screen of
 *           |  its tab and nowhere else: never read here, never logged.
 * ------------------------------------------------------------------
 */

import type { AuthMethod } from '@agentclientprotocol/sdk';
import type { EngineSignInResult, EngineSignInSession, TerminalInfo } from '@nvx/contracts';
import { CodexClient } from '../native/codex';
import { logFor } from '../obs/logger';
import type { ProgramSpec } from '../terminal/manager';
import type { EngineDefinition } from './catalog';
import {
  AcpClient,
  type AcpClientOptions,
  type AcpToolHost,
  EngineAuthRequired,
  EngineCrashed,
} from './client';
import { engineErrors } from './errors';
import type { EngineRegistry } from './registry';
import { RpcError } from './rpc';

const log = logFor('engines');

const refuse = async (): Promise<never> => {
  throw new RpcError(-32000, 'NVX Ancile does not do anything for an engine while it signs in.');
};

/** A host that answers every request with a refusal. */
export const denyHost: AcpToolHost = {
  permission: async () => ({ outcome: 'cancelled' }),
  readTextFile: refuse,
  writeTextFile: refuse,
  createTerminal: refuse,
  terminalOutput: refuse,
  waitForTerminalExit: refuse,
  killTerminal: refuse,
  releaseTerminal: refuse,
};

/** The one thing sign-in needs from the terminal: a tab that runs a program the person types in. */
export interface SignInTerminal {
  openProgram(p: ProgramSpec): Promise<TerminalInfo>;
}

export interface SignInOptions {
  clientOptions?: AcpClientOptions;
  /** An empty folder of Ancile's own to start the engine in. */
  cwd: string;
  /** WS2's terminal, when this Core has one. Absent: a terminal sign-in is shown as a command. */
  terminal?: SignInTerminal | null;
  /** Told when the card may have changed (the sign-in ended and was checked). */
  changed?: () => void;
  /** EH1d: sign in with a code on another device (Codex's device-code sign-in), not a browser here. */
  device?: boolean;
  now?: () => number;
}

type TerminalMethod = Extract<AuthMethod, { type: 'terminal' }>;
const isTerminal = (m: AuthMethod): m is TerminalMethod => 'type' in m && m.type === 'terminal';

export async function signIn(
  registry: EngineRegistry,
  id: string,
  opts: SignInOptions,
): Promise<EngineSignInResult> {
  const { def, cmd, args, env, keyEnv, login } = await registry.usable(id, { ignoreSignIn: true });
  const running = registry.signInSession(id);
  if (running)
    return {
      status: 'in_terminal',
      command: running.command,
      note: `${def.name} is signing in, in the terminal. Finish there; NVX Ancile checks again when it ends.`,
      terminal_id: running.terminal_id,
    };
  // EH1c: an engine with a native adapter signs in with its maker's own command; it says itself whether it is.
  // EH1d: Copilot's sign-in stays with its own CLI (its ACP server and /login), as before; only Codex is native here.
  if (def.native === 'codex') return nativeSignIn(registry, id, { cmd, args, env }, opts, keyEnv);
  const accepted = (await registry.cards()).find((c) => c.id === id)?.terms.accepted === true;
  const against = new Set(accepted ? [] : (def.terms.login?.against_methods ?? []));
  let client: AcpClient | null = null;
  try {
    // GH1d: the engine's own process gets the key the person chose for it (none by default); a terminal tab never does.
    client = await AcpClient.start(
      { cmd, args, cwd: opts.cwd, env: { ...env, ...keyEnv } },
      denyHost,
      def.capabilities,
      def.name,
      {
        ...opts.clientOptions,
        terminalAuth: !!opts.terminal,
      },
    );
    const offered = client.authMethods;
    // No method over the protocol and no command of its own: it needs no sign-in.
    if (!offered.length && !(def.signIn && opts.terminal)) {
      registry.noteSignIn(id, 'not_needed');
      return { status: 'done', command: null, note: `${def.name} does not ask you to sign in.` };
    }
    const methods = offered.filter((m) => !against.has(m.id));

    // 1. A login its maker allows, already set up: use it, so the engine cannot fall back to one it does not.
    if (login && methods.some((m) => m.id === login.method)) {
      await client.authenticate(login.method);
      registry.noteSignIn(id, 'signed_in');
      return { status: 'done', command: null, note: `${def.name} says it is signed in.` };
    }

    // 2. A terminal sign-in: the engine's own method first, then the command its maker documents.
    const viaTerminal = methods.find(isTerminal);
    const documented = def.signIn ?? null;
    if (opts.terminal && (viaTerminal || documented)) {
      client.close();
      client = null;
      let program: { cmd: string; args: string[]; env: Record<string, string>; after: string | null };
      if (viaTerminal) {
        program = {
          cmd,
          args: [...args, ...(viaTerminal.args ?? [])],
          env: { ...env, ...(viaTerminal.env ?? {}) },
          after: viaTerminal.description ?? null,
        };
      } else {
        program = documentedProgram(def, documented as NonNullable<typeof documented>, { cmd, args, env });
      }
      return await openInTerminal(registry, id, def.name, program, opts);
    }

    // 3. A sign-in the engine runs itself (a window of its own).
    const method = methods.find((m) => !isTerminal(m));
    if (method) {
      try {
        await client.authenticate(method.id);
        registry.noteSignIn(id, 'signed_in');
        return { status: 'done', command: null, note: `${def.name} says it is signed in.` };
      } catch (e) {
        if (e instanceof EngineAuthRequired) {
          registry.noteSignIn(id, 'signed_out');
          return {
            status: 'started',
            command: null,
            note: `Finish signing in in the window ${def.name} opened, then press Check again.`,
          };
        }
        throw e;
      }
    }

    // 4. A terminal sign-in and no terminal here: the command to run.
    if (viaTerminal) {
      const line = [cmd, ...args, ...(viaTerminal.args ?? [])].join(' ');
      return {
        status: 'terminal',
        command: line,
        note: `${def.name} signs in from a terminal. Run this command there, then press Check again. ${def.name} keeps the sign-in.`,
      };
    }
    throw engineErrors.signInUnavailable(def.name, def.install.docs_url);
  } catch (e) {
    if (e instanceof EngineCrashed) throw engineErrors.signInFailed(def.name, e.stderrTail || e.message);
    if ((e as { code?: string }).code?.startsWith('engine.')) throw e;
    if ((e as { code?: string }).code?.startsWith('terminal.')) throw e;
    throw engineErrors.signInFailed(def.name, e instanceof Error ? e.message : String(e));
  } finally {
    client?.close();
  }
}

/** The sign-in command its maker documents, as this computer starts it (an npm entry is run with Node). */
function documentedProgram(
  def: EngineDefinition,
  d: NonNullable<EngineDefinition['signIn']>,
  started: { cmd: string; args: string[]; env: Record<string, string> },
): { cmd: string; args: string[]; env: Record<string, string>; after: string | null } {
  // The engine's own program (an npm entry Ancile runs with Node): its located form, with the sign-in words.
  const own = d.command[0] === def.install.bin;
  const prefix = started.args.slice(0, Math.max(0, started.args.length - (def.command.length - 1)));
  return {
    cmd: own ? started.cmd : (d.command[0] as string),
    args: own ? [...prefix, ...d.command.slice(1)] : d.command.slice(1),
    env: started.env,
    after: d.after,
  };
}

/**
 * EH1c: a native engine (Codex). Already signed in by its own word (`account/read`): done. Otherwise its maker's
 * command (`codex login`) runs in a terminal tab, or is shown to run where there is no terminal.
 */
async function nativeSignIn(
  registry: EngineRegistry,
  id: string,
  started: { cmd: string; args: string[]; env: Record<string, string> },
  opts: SignInOptions,
  keyEnv: Record<string, string> = {},
): Promise<EngineSignInResult> {
  const def = registry.definition(id);
  // GH1d: the account check is the engine's own process, so it gets the chosen key; the terminal program below does not.
  const signedIn = await nativeSignedIn(
    registry,
    id,
    { ...started, env: { ...started.env, ...keyEnv } },
    opts,
  ).catch((e: unknown) => {
    if (e instanceof EngineCrashed) throw engineErrors.signInFailed(def.name, e.stderrTail || e.message);
    if ((e as { code?: string }).code?.startsWith('engine.')) throw e;
    throw engineErrors.signInFailed(def.name, e instanceof Error ? e.message : String(e));
  });
  if (signedIn) return { status: 'done', command: null, note: `${def.name} says it is signed in.` };
  // EH1d: Codex's own sign-in over its protocol, the tokens kept inside Codex; its terminal command if that fails.
  const own = await codexLogin(registry, id, started, opts).catch((e: unknown) => {
    log.info(
      { engine: id, err: e instanceof Error ? e.message : String(e) },
      'an engine could not start its own sign-in',
    );
    return null;
  });
  if (own) return own;
  const d = def.signIn;
  if (!d) throw engineErrors.signInUnavailable(def.name, def.install.docs_url);
  const program = documentedProgram(def, d, started);
  if (opts.terminal) return openInTerminal(registry, id, def.name, program, opts);
  return {
    status: 'terminal',
    command: d.command.join(' '),
    note: `${def.name} signs in from a terminal. Run this command there, then press Check again. ${def.name} keeps the sign-in.`,
  };
}

/** EH1d: how long a sign-in Codex runs itself is waited for before its process is closed. */
export const LOGIN_WAIT_MS = 10 * 60_000;

/** EH1d: Codex's own sign-ins started from a card, kept running until Codex says how they ended. */
const pendingLogins = new Map<string, { client: CodexClient; timer: NodeJS.Timeout | null }>();

/** EH1d: close a sign-in Codex was running for an engine (a new one replaces it; Core stopping ends it). */
export function endCodexLogin(id: string): void {
  const p = pendingLogins.get(id);
  if (!p) return;
  pendingLogins.delete(id);
  if (p.timer) clearTimeout(p.timer);
  p.client.close();
}

/**
 * EH1d: start Codex's own sign-in (account/login/start). Codex runs the callback and keeps the tokens; NVX Ancile
 * hands the person the page (and, for a device sign-in, the one-time code) and learns only how it ended
 * (account/login/completed), when the card is checked again.
 */
async function codexLogin(
  registry: EngineRegistry,
  id: string,
  started: { cmd: string; args: string[]; env: Record<string, string> },
  opts: SignInOptions,
): Promise<EngineSignInResult> {
  const def = registry.definition(id);
  endCodexLogin(id);
  const client = await CodexClient.start(
    { ...started, cwd: opts.cwd },
    denyHost,
    def.capabilities,
    def.name,
    {
      ...opts.clientOptions,
      pin: def.pin,
      onLogin: (ok) => {
        registry.noteSignIn(id, ok ? 'signed_in' : 'signed_out');
        log.info({ engine: id, outcome: ok ? 'done' : 'failed' }, 'an engine sign-in ended');
        if (pendingLogins.get(id)?.client === client) endCodexLogin(id);
        opts.changed?.();
      },
    },
  );
  try {
    const login = await client.startLogin(opts.device ? 'device_code' : 'browser');
    const timer = setTimeout(() => {
      if (pendingLogins.get(id)?.client === client) endCodexLogin(id);
    }, LOGIN_WAIT_MS);
    timer.unref?.();
    pendingLogins.set(id, { client, timer });
    if (login.kind === 'device_code')
      return {
        status: 'device_code',
        command: null,
        url: login.url,
        code: login.code,
        note: `Open the page on any device and enter the code. ${def.name} keeps the sign-in; NVX Ancile checks again when it finishes.`,
      };
    return {
      status: 'browser',
      command: null,
      url: login.url,
      code: null,
      note: `Open the page to sign in. ${def.name} keeps the sign-in; NVX Ancile checks again when it finishes.`,
    };
  } catch (e) {
    client.close();
    throw e;
  }
}

/** Start the native engine with the refusing host and ask whether it is signed in. Its sign-in is never read. */
async function nativeSignedIn(
  registry: EngineRegistry,
  id: string,
  started: { cmd: string; args: string[]; env: Record<string, string> },
  opts: Pick<SignInOptions, 'clientOptions' | 'cwd'>,
): Promise<boolean> {
  const def = registry.definition(id);
  const client = await CodexClient.start(
    { ...started, cwd: opts.cwd },
    denyHost,
    def.capabilities,
    def.name,
    {
      ...opts.clientOptions,
      pin: def.pin,
    },
  );
  try {
    const yes = client.signedIn === true;
    registry.noteSignIn(id, yes ? 'signed_in' : 'signed_out');
    return yes;
  } finally {
    client.close();
  }
}

async function openInTerminal(
  registry: EngineRegistry,
  id: string,
  name: string,
  program: { cmd: string; args: string[]; env: Record<string, string>; after: string | null },
  opts: SignInOptions,
): Promise<EngineSignInResult> {
  const now = opts.now ?? Date.now;
  const words = [
    program.cmd.split(/[\\/]/).pop() ?? program.cmd,
    ...program.args.filter((a) => !/[\\/]/.test(a)),
  ]
    .join(' ')
    .slice(0, 200);
  const started = new Date(now()).toISOString();
  let terminalId = '';
  let endedEarly: EngineSignInSession | null = null;
  const info = await (opts.terminal as SignInTerminal).openProgram({
    title: `Sign in to ${name}`,
    cmd: program.cmd,
    args: program.args,
    env: program.env,
    cwd: opts.cwd,
    engineId: id,
    onExit: (code, closed) => {
      const ended: EngineSignInSession = {
        terminal_id: terminalId,
        command: words,
        started_at: started,
        state: closed ? 'closed' : code === 0 ? 'done' : 'failed',
        exit_code: closed ? null : code,
        ended_at: new Date(now()).toISOString(),
      };
      // Ended before the tab's id was known (a program that exits at once): noted once the id is.
      if (!terminalId) endedEarly = ended;
      else registry.trackSignIn(id, ended);
      log.info({ engine: id, outcome: ended.state, exit_code: ended.exit_code }, 'an engine sign-in ended');
      if (closed) {
        opts.changed?.();
        return;
      }
      // The program's exit code is not proof either way: ask the engine.
      void checkSignIn(registry, id, opts)
        .catch(() => undefined)
        .finally(() => opts.changed?.());
    },
  });
  terminalId = info.id;
  const early = endedEarly as EngineSignInSession | null;
  registry.trackSignIn(
    id,
    early
      ? { ...early, terminal_id: info.id }
      : {
          terminal_id: info.id,
          command: words,
          started_at: started,
          state: 'running',
          exit_code: null,
          ended_at: null,
        },
  );
  opts.changed?.();
  return {
    status: 'in_terminal',
    command: words,
    note: `Sign in to ${name} in the terminal tab that opened.${program.after ? ` ${program.after}` : ''} When it ends, NVX Ancile checks again.`,
    terminal_id: info.id,
  };
}

/**
 * Is the engine signed in? Start it with the refusing host and open a session in Ancile's empty folder. No prompt is
 * sent and nothing is read. An engine with no sign-in methods needs none.
 */
export async function checkSignIn(
  registry: EngineRegistry,
  id: string,
  opts: Pick<SignInOptions, 'clientOptions' | 'cwd'>,
): Promise<void> {
  const {
    def,
    cmd,
    args,
    env: catalogueEnv,
    keyEnv,
    login,
  } = await registry.usable(id, { ignoreSignIn: true });
  // GH1d: this is the engine's own process, so it gets the key the person chose for it (none by default).
  const env = { ...catalogueEnv, ...keyEnv };
  if (def.native === 'codex') {
    // EH1c: Codex says itself (account/read). A start that fails leaves the card as it was.
    await nativeSignedIn(registry, id, { cmd, args, env }, opts).catch(() => undefined);
    return;
  }
  let client: AcpClient | null = null;
  try {
    client = await AcpClient.start({ cmd, args, cwd: opts.cwd, env }, denyHost, def.capabilities, def.name, {
      ...opts.clientOptions,
    });
    const needs = client.authMethods.length > 0 || !!def.signIn;
    if (login) await client.authenticate(login.method);
    await client.newSession(opts.cwd);
    registry.noteSignIn(id, needs ? 'signed_in' : 'not_needed');
  } catch (e) {
    if (e instanceof EngineAuthRequired) registry.noteSignIn(id, 'signed_out');
  } finally {
    client?.close();
  }
}
