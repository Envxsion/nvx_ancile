/**
 * ------------------------------------------------------------------
 *  Title    |  A language-server client
 *  Ref      |  CD1a · adapted from vendor/opencode lsp/client.ts and
 *           |  lsp/launch.ts (MIT, see NOTICE.md)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One running language server for one project folder:
 *           |  start it, say hello (initialize), keep its copy of the
 *           |  files we ask about in step, and ask it for definitions,
 *           |  references, symbols, hover text, errors and renames.
 *  How      |  The child is started with the allow-listed environment
 *           |  (permissions/childEnv.ts) and handed to the stray
 *           |  registry (guard/strays.ts) before anything is asked of
 *           |  it. Every request has a timeout (jsonrpc.ts); a request
 *           |  that gets no answer is code.timed_out, one cut off by
 *           |  the process dying is code.server_crashed. A file is sent
 *           |  whole (didOpen, then didChange with the full text), the
 *           |  one change every server must accept. Errors are read by
 *           |  pull when the server offers it, otherwise from what it
 *           |  publishes after the file was sent.
 *  Note     |  Positions are LSP's: 0-based line, UTF-16 column.
 *           |  The service (service.ts) converts from the 1-based
 *           |  lines an agent uses. A server's reply is data: it is
 *           |  parsed defensively and never run.
 * ------------------------------------------------------------------
 */

import { type ChildProcess, spawn } from 'node:child_process';
import { basename, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { OwnedMeta, TrackableChild } from '../guard/strays';
import { childEnv } from '../permissions/childEnv';
import { codeErrors } from './errors';
import { RpcClosed, RpcConnection, RpcError, RpcTimeout } from './jsonrpc';

export interface Position {
  line: number;
  character: number;
}
export interface Range {
  start: Position;
  end: Position;
}
export interface Location {
  uri: string;
  range: Range;
}
export interface DocumentSymbol {
  name: string;
  kind: number;
  detail?: string;
  range: Range;
  selectionRange: Range;
  children?: DocumentSymbol[];
}
export interface SymbolInformation {
  name: string;
  kind: number;
  containerName?: string;
  location: Location;
}
export interface TextEdit {
  range: Range;
  newText: string;
}
export interface LspDiagnostic {
  range: Range;
  severity?: number;
  message: string;
  code?: string | number;
  source?: string;
}

/** What to run. `initialization` goes to the server as `initializationOptions`. */
export interface Launch {
  command: string;
  args: string[];
  env?: Record<string, string>;
  initialization?: unknown;
}

export interface ClientOptions {
  serverId: string;
  /** What messages call it: "TypeScript". */
  serverName: string;
  launch: Launch;
  root: string;
  owner: string;
  ownerLabel?: string;
  /** Hand the child to the stray registry. */
  track: (child: TrackableChild, meta: OwnedMeta) => void;
  initMs: number;
  requestMs: number;
  /** How long to wait for a server to publish errors after a file was sent (servers with no pull). */
  diagnosticsWaitMs?: number;
}

/** Start the child. A .cmd or .bat shim (an npm bin on Windows) needs a shell; its arguments are fixed ones. */
export function spawnServer(launch: Launch, cwd: string): ChildProcess {
  const shim = process.platform === 'win32' && /\.(cmd|bat)$/i.test(launch.command);
  const command = shim && /\s/.test(launch.command) ? `"${launch.command}"` : launch.command;
  return spawn(command, launch.args, {
    cwd,
    env: childEnv(process.env, { extra: launch.env ?? {} }),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    shell: shim,
  });
}

/** A key that treats two spellings of one path as one (Windows ignores case, and drive letters differ). */
export const pathKey = (p: string): string =>
  process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p);

export const toUri = (file: string): string => pathToFileURL(file).href;
export const fromUri = (uri: string): string | null => {
  if (!uri.startsWith('file:')) return null;
  try {
    return fileURLToPath(uri);
  } catch {
    return null;
  }
};

interface Sent {
  version: number;
  text: string;
  at: number;
}

export class LspClient {
  readonly pid: number | undefined;
  private readonly rpc: RpcConnection;
  private readonly sent = new Map<string, Sent>();
  private readonly published = new Map<string, { at: number; items: LspDiagnostic[] }>();
  private readonly waiters = new Set<() => void>();
  private stderrTail = '';
  private expected = false;
  private exited = false;
  private readonly exitListeners = new Set<(info: { expected: boolean; detail: string }) => void>();
  private pull = false;
  private capabilities: Record<string, unknown> = {};

  private constructor(
    private readonly opts: ClientOptions,
    private readonly child: ChildProcess,
  ) {
    this.pid = child.pid;
    this.rpc = new RpcConnection(child.stdout as Readable, child.stdin as Writable);
    child.stderr?.on('data', (d: Buffer) => {
      this.stderrTail = (this.stderrTail + d.toString('utf8')).slice(-1500);
    });
    child.on('error', (e) => {
      this.stderrTail += ` ${e.message}`;
      this.exit();
    });
    child.on('exit', () => this.exit());
    this.rpc.onNotification('textDocument/publishDiagnostics', (p) => {
      const params = p as { uri?: string; diagnostics?: LspDiagnostic[] };
      const file = params.uri ? fromUri(params.uri) : null;
      if (!file) return;
      this.published.set(pathKey(file), { at: Date.now(), items: params.diagnostics ?? [] });
      for (const w of [...this.waiters]) w();
    });
    // The server's questions to its client: answered plainly, never acted on. A server that asks to change a file
    // (`workspace/applyEdit`) is told no: every change to a file goes through the gate (service.ts, rename.ts).
    this.rpc.onRequest('workspace/applyEdit', () => ({
      applied: false,
      failureReason: 'NVX Ancile applies edits itself, through its permission gate.',
    }));
    this.rpc.onRequest('workspace/configuration', (p) =>
      ((p as { items?: unknown[] }).items ?? []).map(() => null),
    );
    this.rpc.onRequest('workspace/workspaceFolders', () => [
      { name: 'workspace', uri: toUri(this.opts.root) },
    ]);
  }

  /** Start a server and finish its handshake, or throw (and leave no process behind). */
  static async start(opts: ClientOptions): Promise<LspClient> {
    const child = spawnServer(opts.launch, opts.root);
    opts.track(child, {
      name: basename(opts.launch.command).replace(/\.(exe|cmd|bat)$/i, ''),
      owner: opts.owner,
      ownerLabel: opts.ownerLabel ?? 'A language server',
    });
    const client = new LspClient(opts, child);
    try {
      await client.initialize();
    } catch (e) {
      client.kill();
      throw e;
    }
    return client;
  }

  private async initialize(): Promise<void> {
    const root = toUri(this.opts.root);
    let result: { capabilities?: Record<string, unknown> };
    try {
      result = await this.rpc.request<{ capabilities?: Record<string, unknown> }>(
        'initialize',
        {
          processId: process.pid,
          rootUri: root,
          workspaceFolders: [{ name: 'workspace', uri: root }],
          initializationOptions: this.opts.launch.initialization ?? {},
          capabilities: {
            general: { positionEncodings: ['utf-16'] },
            workspace: {
              configuration: true,
              workspaceFolders: true,
              workspaceEdit: { documentChanges: false },
            },
            textDocument: {
              synchronization: { didSave: false, dynamicRegistration: false },
              definition: { linkSupport: false },
              references: {},
              documentSymbol: { hierarchicalDocumentSymbolSupport: true },
              hover: { contentFormat: ['markdown', 'plaintext'] },
              rename: { prepareSupport: false },
              publishDiagnostics: { versionSupport: false },
              diagnostic: { dynamicRegistration: false },
            },
          },
        },
        this.opts.initMs,
      );
    } catch (e) {
      throw this.mapError(e, 'its start-up');
    }
    this.capabilities = result?.capabilities ?? {};
    this.pull = Boolean(this.capabilities.diagnosticProvider);
    this.rpc.notify('initialized', {});
  }

  get name(): string {
    return this.opts.serverName;
  }
  get root(): string {
    return this.opts.root;
  }
  get alive(): boolean {
    return !this.exited && !this.rpc.isClosed;
  }

  /** Told once when the process ends, and whether this side asked it to. */
  onExit(fn: (info: { expected: boolean; detail: string }) => void): void {
    if (this.exited) fn({ expected: this.expected, detail: this.stderrTail.trim() });
    else this.exitListeners.add(fn);
  }

  private exit(): void {
    if (this.exited) return;
    this.exited = true;
    this.rpc.close();
    for (const w of [...this.waiters]) w();
    for (const fn of this.exitListeners) fn({ expected: this.expected, detail: this.stderrTail.trim() });
    this.exitListeners.clear();
    // Its pipes are closed. If the process is somehow still there, it is not left running unseen.
    if (!this.expected) this.kill();
  }

  private mapError(e: unknown, what: string): Error {
    if (e instanceof RpcTimeout) return codeErrors.timedOut(this.opts.serverName, what, e.ms);
    if (e instanceof RpcClosed) {
      // The stream ended: the process is gone. Say so now, so the manager has begun its restart before the caller
      // hears about the failure and asks for the server again.
      this.exit();
      return codeErrors.crashed(this.opts.serverName, this.stderrTail.trim());
    }
    if (e instanceof RpcError) return codeErrors.serverError(this.opts.serverName, e.message);
    return e as Error;
  }

  private async req<T>(method: string, params: unknown, what: string): Promise<T> {
    try {
      return await this.rpc.request<T>(method, params, this.opts.requestMs);
    } catch (e) {
      throw this.mapError(e, what);
    }
  }

  /** Make the server's copy of a file the given text (sent whole). Returns true when it was sent again. */
  async sync(file: string, text: string, languageId: string): Promise<boolean> {
    const uri = toUri(file);
    const cur = this.sent.get(uri);
    if (cur && cur.text === text) return false;
    const version = (cur?.version ?? 0) + 1;
    this.sent.set(uri, { version, text, at: Date.now() });
    this.published.delete(pathKey(file));
    try {
      if (!cur) this.rpc.notify('textDocument/didOpen', { textDocument: { uri, languageId, version, text } });
      else
        this.rpc.notify('textDocument/didChange', {
          textDocument: { uri, version },
          contentChanges: [{ text }],
        });
    } catch (e) {
      throw this.mapError(e, 'a file update');
    }
    return true;
  }

  private async at(file: string, text: string, languageId: string) {
    await this.sync(file, text, languageId);
    return { uri: toUri(file) };
  }

  async definition(file: string, text: string, pos: Position, languageId = 'plaintext'): Promise<Location[]> {
    const textDocument = await this.at(file, text, languageId);
    const r = await this.req<Location | Location[] | null>(
      'textDocument/definition',
      { textDocument, position: pos },
      'a definition request',
    );
    return asLocations(r);
  }

  async references(file: string, text: string, pos: Position, languageId = 'plaintext'): Promise<Location[]> {
    const textDocument = await this.at(file, text, languageId);
    const r = await this.req<Location[] | null>(
      'textDocument/references',
      { textDocument, position: pos, context: { includeDeclaration: true } },
      'a references request',
    );
    return asLocations(r);
  }

  async documentSymbols(file: string, text: string, languageId = 'plaintext'): Promise<DocumentSymbol[]> {
    const textDocument = await this.at(file, text, languageId);
    const r = await this.req<(DocumentSymbol | SymbolInformation)[] | null>(
      'textDocument/documentSymbol',
      { textDocument },
      'a symbols request',
    );
    return (r ?? []).map((s) =>
      'location' in s
        ? { name: s.name, kind: s.kind, range: s.location.range, selectionRange: s.location.range }
        : s,
    );
  }

  async workspaceSymbols(query: string): Promise<SymbolInformation[]> {
    const r = await this.req<SymbolInformation[] | null>(
      'workspace/symbol',
      { query },
      'a workspace symbols request',
    );
    return (r ?? []).filter((s) => s?.location?.uri);
  }

  /** The hover text as plain Markdown, or null when there is none. */
  async hover(file: string, text: string, pos: Position, languageId = 'plaintext'): Promise<string | null> {
    const textDocument = await this.at(file, text, languageId);
    const r = await this.req<{ contents?: unknown } | null>(
      'textDocument/hover',
      { textDocument, position: pos },
      'a hover request',
    );
    return r?.contents ? hoverText(r.contents) : null;
  }

  /** The edits a rename would make, by file path. documentChanges that create, move or delete files are refused. */
  async rename(
    file: string,
    text: string,
    pos: Position,
    newName: string,
    languageId = 'plaintext',
  ): Promise<Map<string, TextEdit[]>> {
    const textDocument = await this.at(file, text, languageId);
    const r = await this.req<{
      changes?: Record<string, TextEdit[]>;
      documentChanges?: ({ textDocument: { uri: string }; edits: TextEdit[] } | { kind: string })[];
    } | null>('textDocument/rename', { textDocument, position: pos, newName }, 'a rename request');
    const out = new Map<string, TextEdit[]>();
    const add = (uri: string, edits: TextEdit[]) => {
      const f = fromUri(uri);
      if (!f) throw codeErrors.renameRefused('The server named a file that is not on this computer.');
      out.set(f, [...(out.get(f) ?? []), ...edits]);
    };
    for (const [uri, edits] of Object.entries(r?.changes ?? {})) add(uri, edits);
    for (const c of r?.documentChanges ?? []) {
      if ('kind' in c) throw codeErrors.renameRefused('The server wanted to create, move or delete a file.');
      add(c.textDocument.uri, c.edits);
    }
    return out;
  }

  /** Errors and warnings for a file as it is now. `fresh` is false when the server did not say in time. */
  async diagnostics(
    file: string,
    text: string,
    languageId = 'plaintext',
  ): Promise<{ items: LspDiagnostic[]; fresh: boolean }> {
    const changed = await this.sync(file, text, languageId);
    const key = pathKey(file);
    if (this.pull) {
      const r = await this.req<{ items?: LspDiagnostic[] } | null>(
        'textDocument/diagnostic',
        { textDocument: { uri: toUri(file) } },
        'an errors request',
      );
      return { items: r?.items ?? [], fresh: true };
    }
    const have = this.published.get(key);
    if (have && !changed) return { items: have.items, fresh: true };
    const waitMs = this.opts.diagnosticsWaitMs ?? 2500;
    const deadline = Date.now() + waitMs;
    while (!this.published.has(key) && this.alive && Date.now() < deadline) {
      await new Promise<void>((resolveWait) => {
        const done = () => {
          this.waiters.delete(done);
          clearTimeout(t);
          resolveWait();
        };
        const t = setTimeout(done, Math.max(1, deadline - Date.now()));
        this.waiters.add(done);
      });
    }
    // Servers publish in bursts (syntax first, then types): give a second push a moment.
    if (this.published.has(key)) await new Promise((r) => setTimeout(r, 120));
    const got = this.published.get(key);
    return { items: got?.items ?? [], fresh: Boolean(got) };
  }

  /** Ask the server to stop, then make sure it has. Marks the exit as expected, so it is not a crash. */
  async stop(): Promise<void> {
    this.expected = true;
    if (!this.exited) {
      try {
        await this.rpc.request('shutdown', null, 1500);
        this.rpc.notify('exit');
      } catch {
        // Not answering: it is killed below.
      }
      await Promise.race([
        new Promise<void>((r) => this.onExit(() => r())),
        new Promise<void>((r) => setTimeout(r, 1000).unref?.()),
      ]);
    }
    this.kill();
  }

  /** End the process and what it started. */
  kill(): void {
    this.expected = true;
    const pid = this.child.pid;
    try {
      if (process.platform === 'win32' && pid) {
        spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on(
          'error',
          () => undefined,
        );
      } else this.child.kill('SIGKILL');
    } catch {
      // Already gone.
    }
    try {
      this.child.kill();
    } catch {
      // Already gone.
    }
  }
}

function asLocations(r: unknown): Location[] {
  const list = Array.isArray(r) ? r : r ? [r] : [];
  const out: Location[] = [];
  for (const x of list as Record<string, unknown>[]) {
    // LocationLink: targetUri and targetSelectionRange.
    const uri = (x.uri ?? x.targetUri) as string | undefined;
    const range = (x.range ?? x.targetSelectionRange ?? x.targetRange) as Range | undefined;
    if (typeof uri === 'string' && range?.start) out.push({ uri, range });
  }
  return out;
}

function hoverText(c: unknown): string {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map(hoverText).filter(Boolean).join('\n\n');
  if (c && typeof c === 'object') {
    const o = c as { value?: unknown; language?: unknown };
    if (typeof o.value === 'string')
      return o.language ? `\`\`\`${String(o.language)}\n${o.value}\n\`\`\`` : o.value;
  }
  return '';
}
