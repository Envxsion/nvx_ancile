/**
 * ------------------------------------------------------------------
 *  Title    |  The language-server manager
 *  Ref      |  CD1a · item 1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep one language server per project root and
 *           |  language: start it on first use, hand it to the stray
 *           |  registry, restart it once after a crash and then mark
 *           |  it crashed, and stop it when nobody has used it for a
 *           |  while.
 *  How      |  acquire() never makes a caller wait long: a server that
 *           |  is still starting is waited for up to `waitMs`, then
 *           |  the caller is told "starting" (and answers from a text
 *           |  search, saying so) while the server finishes in the
 *           |  background. "off" is a server that is not turned on, or
 *           |  has no program on this computer. A restart is allowed
 *           |  when the last one was more than `healthyMs` ago, so a
 *           |  server that crashes once a week is not stuck for good.
 *           |  sweep() stops the idle ones; stopAll() stops everything.
 *  Note     |  A crash is told to the caller of the call that was in
 *           |  flight (code.server_crashed, from the client); the
 *           |  restart is the manager's, in the background. Stopping
 *           |  on purpose is never a crash.
 * ------------------------------------------------------------------
 */

import type { CodeServerId, CodeServerState } from '@nvx/contracts';
import type { IdleSession } from '../guard/hooks';
import { type OwnedProcesses, ownedProcesses } from '../guard/strays';
import { logFor } from '../obs/logger';
import { serverById } from './catalogue';
import { type Launch, LspClient, pathKey } from './client';

const log = logFor('codeintel');

export interface ManagerDeps {
  /** The program to run for a server in a root, or null when none is available (not installed, not on the PATH). */
  programs(id: CodeServerId, root: string): Promise<Launch | null>;
  /** Is this server turned on? A server that is off is never started. */
  enabled(id: CodeServerId): boolean;
  /** Is it being fetched right now? */
  installing?(id: CodeServerId): boolean;
  owned?: Pick<OwnedProcesses, 'track' | 'endOwner'>;
  /** The longest one request may take (default 15 s). */
  requestMs?: number;
  /** The longest a server may take to say hello (default 45 s; a big project is slow to load). */
  initMs?: number;
  /** How long acquire waits for a server that is starting before it says "starting" (default 4 s). */
  waitMs?: number;
  /** A server unused for this long is stopped (default 10 minutes). */
  idleMs?: number;
  /** A restart this long after the last one counts as the first again (default 5 minutes). */
  healthyMs?: number;
  /** How long a server may take to publish errors after a file was sent (default 2.5 s). */
  diagnosticsWaitMs?: number;
  now?: () => number;
  /** Told when a server's state may have changed (the card). */
  changed?: (id: CodeServerId) => void;
}

export type Acquired =
  | { state: 'ready'; client: LspClient }
  | { state: 'starting' | 'off' | 'installing' | 'crashed'; note: string };

interface Instance {
  id: CodeServerId;
  root: string;
  owner: string;
  state: 'starting' | 'ready' | 'crashed';
  client: LspClient | null;
  starting: Promise<void>;
  restarts: number;
  lastRestartAt: number;
  lastUsed: number;
  detail: string | null;
}

export class LspManager {
  private readonly instances = new Map<string, Instance>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: ManagerDeps) {}

  private get owned(): Pick<OwnedProcesses, 'track' | 'endOwner'> {
    return this.deps.owned ?? ownedProcesses;
  }
  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
  private name(id: CodeServerId): string {
    return serverById(id)?.name ?? id;
  }
  private keyOf(id: CodeServerId, root: string): string {
    return `${id}\0${pathKey(root)}`;
  }

  /** Sweep idle servers every minute. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.sweep().catch(() => undefined), 60_000);
    this.timer.unref?.();
  }

  async acquire(id: CodeServerId, root: string): Promise<Acquired> {
    const name = this.name(id);
    if (!this.deps.enabled(id))
      return {
        state: 'off',
        note: `The ${name} language server is off. Turn it on in Settings, Code intelligence.`,
      };
    if (this.deps.installing?.(id))
      return { state: 'installing', note: `The ${name} language server is being fetched.` };
    const key = this.keyOf(id, root);
    let inst = this.instances.get(key);
    if (!inst) {
      const launch = await this.deps.programs(id, root);
      if (!launch)
        return {
          state: 'off',
          note: `The ${name} language server is not installed. Turn it on in Settings, Code intelligence.`,
        };
      inst = this.create(id, root, launch);
    }
    inst.lastUsed = this.now();
    if (inst.state === 'crashed')
      return { state: 'crashed', note: `The ${name} language server stopped and could not be restarted.` };
    if (inst.state === 'starting') {
      await Promise.race([
        inst.starting,
        new Promise<void>((r) => setTimeout(r, this.deps.waitMs ?? 4000).unref?.()),
      ]);
    }
    const now = this.instances.get(key);
    if (now?.state === 'ready' && now.client) return { state: 'ready', client: now.client };
    if (now?.state === 'crashed')
      return { state: 'crashed', note: `The ${name} language server stopped and could not be restarted.` };
    return { state: 'starting', note: `The ${name} language server is still starting.` };
  }

  private create(id: CodeServerId, root: string, launch: Launch): Instance {
    const inst: Instance = {
      id,
      root,
      owner: `lsp:${id}:${root}`,
      state: 'starting',
      client: null,
      starting: Promise.resolve(),
      restarts: 0,
      lastRestartAt: 0,
      lastUsed: this.now(),
      detail: null,
    };
    this.instances.set(this.keyOf(id, root), inst);
    this.begin(inst, launch);
    return inst;
  }

  /** Start (or restart) the server for an instance; the promise settles when it is ready or has failed. */
  private begin(inst: Instance, launch: Launch): void {
    inst.state = 'starting';
    this.deps.changed?.(inst.id);
    const owned = this.owned;
    inst.starting = (async () => {
      try {
        const client = await LspClient.start({
          serverId: inst.id,
          serverName: this.name(inst.id),
          launch,
          root: inst.root,
          owner: inst.owner,
          track: (c, m) => owned.track(c, m),
          initMs: this.deps.initMs ?? 45_000,
          requestMs: this.deps.requestMs ?? 15_000,
          ...(this.deps.diagnosticsWaitMs !== undefined && {
            diagnosticsWaitMs: this.deps.diagnosticsWaitMs,
          }),
        });
        if (this.instances.get(this.keyOf(inst.id, inst.root)) !== inst) {
          // Stopped while it was starting.
          await client.stop().catch(() => undefined);
          return;
        }
        inst.client = client;
        inst.state = 'ready';
        inst.detail = null;
        client.onExit((info) => this.exited(inst, client, launch, info.expected, info.detail));
        log.info({ server: inst.id }, 'a language server is ready');
      } catch (err) {
        log.warn({ server: inst.id, err: (err as Error).message }, 'a language server did not start');
        this.failed(inst, launch, (err as Error).message);
      }
      this.deps.changed?.(inst.id);
    })();
  }

  private exited(inst: Instance, client: LspClient, launch: Launch, expected: boolean, detail: string): void {
    if (inst.client !== client) return;
    inst.client = null;
    if (expected) return;
    log.warn({ server: inst.id }, 'a language server stopped');
    this.failed(inst, launch, detail || 'The process ended.');
  }

  /** A crash or a failed start: one restart, then crashed. */
  private failed(inst: Instance, launch: Launch, detail: string): void {
    this.owned.endOwner(inst.owner);
    inst.client = null;
    const now = this.now();
    if (now - inst.lastRestartAt > (this.deps.healthyMs ?? 5 * 60_000)) inst.restarts = 0;
    if (inst.restarts < 1 && this.instances.get(this.keyOf(inst.id, inst.root)) === inst) {
      inst.restarts += 1;
      inst.lastRestartAt = now;
      this.begin(inst, launch);
      return;
    }
    inst.state = 'crashed';
    inst.detail = `The ${this.name(inst.id)} language server stopped twice in a row${detail ? `: ${detail.slice(0, 160)}` : '.'}`;
    this.deps.changed?.(inst.id);
  }

  /** Stop the servers nobody has used for the idle time. */
  async sweep(): Promise<void> {
    const idle = this.deps.idleMs ?? 10 * 60_000;
    const now = this.now();
    for (const inst of [...this.instances.values()])
      if (inst.state === 'ready' && now - inst.lastUsed > idle) await this.stop(inst);
  }

  private async stop(inst: Instance): Promise<void> {
    this.instances.delete(this.keyOf(inst.id, inst.root));
    // A server still starting is stopped as soon as it has started (begin() sees it is no longer wanted).
    await inst.starting.catch(() => undefined);
    const client = inst.client;
    inst.client = null;
    await client?.stop().catch(() => undefined);
    this.owned.endOwner(inst.owner);
    this.deps.changed?.(inst.id);
  }

  /** Stop every server of one kind (turning it off), and forget a crash so Turn on starts clean. */
  async stopServer(id: CodeServerId): Promise<void> {
    for (const inst of [...this.instances.values()]) if (inst.id === id) await this.stop(inst);
  }

  /**
   * The servers that are running, as the host guard (guard/) sees an idle session: when the computer is short of
   * memory it may close the longest idle first. The next call starts one again.
   */
  idleSessions(): IdleSession[] {
    return [...this.instances.values()]
      .filter((i) => i.state === 'ready')
      .map((i) => ({
        label: `${this.name(i.id)} language server`,
        idleSince: i.lastUsed,
        close: () => void this.stop(i).catch(() => undefined),
      }));
  }

  /** End every server now, without waiting (Core's process is exiting). */
  killAll(): void {
    for (const inst of this.instances.values()) inst.client?.kill();
  }

  /** Stop everything (Core is shutting down). */
  async stopAll(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const inst of [...this.instances.values()]) await this.stop(inst);
  }

  /** What the card shows for one server, from its running instances. */
  view(id: CodeServerId): { state: CodeServerState; detail: string | null; running: number } {
    const mine = [...this.instances.values()].filter((i) => i.id === id);
    const running = mine.filter((i) => i.state === 'ready').length;
    if (!this.deps.enabled(id)) return { state: 'off', detail: null, running: 0 };
    if (this.deps.installing?.(id)) return { state: 'installing', detail: null, running };
    if (running) return { state: 'ready', detail: null, running };
    if (mine.some((i) => i.state === 'starting')) return { state: 'starting', detail: null, running };
    const crashed = mine.find((i) => i.state === 'crashed');
    if (crashed) return { state: 'crashed', detail: crashed.detail, running };
    return { state: 'ready', detail: null, running };
  }
}
