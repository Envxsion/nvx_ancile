/**
 * ------------------------------------------------------------------
 *  Title    |  The language servers, as the Settings card sees them
 *  Ref      |  CD1a · CD1b · DESIGN §5.2 (Code intelligence)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One place that joins what the installer knows (what is
 *           |  turned on, fetched, found on this computer, how big)
 *           |  with what the manager knows (running, starting,
 *           |  crashed), and turns a server on or off.
 *  How      |  A card is `off`, `installing`, `starting`, `ready` or
 *           |  `crashed`. "Found on this computer" is a program on the
 *           |  PATH that Turn on can use as it is. Turning off stops
 *           |  every running server of that kind, which also clears a
 *           |  crash, so Turn on starts clean. ast-grep (CD1b) is the
 *           |  fifth row: it is a program a tool runs for one question,
 *           |  so it has no process to start or stop; it is `ready`
 *           |  once it is on and its program is there, and `crashed`
 *           |  (with a line saying what to do) when the fetched copy
 *           |  has gone or the one found has been removed.
 *  Note     |  Turn on is the paired browser's (routes.ts, and
 *           |  http/localAuth.ts SESSION_WRITES): it can fetch and
 *           |  run a program.
 * ------------------------------------------------------------------
 */

import type { CodeServerId, CodeServerView } from '@nvx/contracts';
import { PROGRAMS } from './catalogue';
import { codeErrors } from './errors';
import type { LspInstaller } from './install';
import type { LspManager } from './manager';

type ServerOnly = Exclude<CodeServerId, 'ast-grep'>;
const isTool = (id: CodeServerId): id is 'ast-grep' => id === 'ast-grep';

export class CodeServers {
  constructor(
    private readonly installer: LspInstaller,
    private readonly manager: Pick<LspManager, 'view' | 'stopServer'>,
  ) {}

  async view(id: CodeServerId): Promise<CodeServerView> {
    const def = PROGRAMS.find((s) => s.id === id);
    if (!def) throw codeErrors.unknownServer(id);
    const info = await this.installer.describe(id);
    const installing = this.installer.installing(id);
    const enabled = this.installer.enabled(id);
    const failed = this.installer.failure(id);
    // ast-grep has no process: it is ready when it is on and its program is still there.
    const run = isTool(id) ? await this.toolState(id, enabled) : this.manager.view(id as ServerOnly);
    const state = installing ? 'installing' : run.state;
    return {
      id,
      kind: isTool(id) ? 'structure_search' : 'language_server',
      name: def.name,
      languages: def.languages,
      state,
      enabled,
      found_on_path: info.foundOnPath,
      source: this.installer.sourceOf(id) ?? 'none',
      version: info.version,
      size_bytes: info.sizeBytes,
      fetched_bytes: installing ? this.installer.fetchedBytes(id) : null,
      running: run.running,
      detail:
        (state === 'crashed' ? run.detail : null) ??
        (enabled ? null : (failed ?? (info.canFetch ? null : info.why))),
    };
  }

  private async toolState(
    id: CodeServerId,
    enabled: boolean,
  ): Promise<{ state: 'off' | 'ready' | 'crashed'; running: number; detail: string | null }> {
    if (!enabled) return { state: 'off', running: 0, detail: null };
    if (await this.installer.program(id)) return { state: 'ready', running: 0, detail: null };
    return {
      state: 'crashed',
      running: 0,
      detail: 'The program is not there any more. Turn it off and on to fetch it again.',
    };
  }

  async views(): Promise<CodeServerView[]> {
    await this.installer.load();
    return Promise.all(PROGRAMS.map((s) => this.view(s.id)));
  }

  /** Turn on: use the program found, or fetch the pinned copy. Runs on; the card shows the bytes so far. */
  turnOn(id: CodeServerId, source?: 'found' | 'fetched'): Promise<void> {
    if (!PROGRAMS.some((s) => s.id === id)) return Promise.reject(codeErrors.unknownServer(id));
    return this.installer.turnOn(id, source);
  }

  async turnOff(id: CodeServerId): Promise<void> {
    if (!PROGRAMS.some((s) => s.id === id)) throw codeErrors.unknownServer(id);
    await this.installer.turnOff(id);
    if (!isTool(id)) await this.manager.stopServer(id);
  }

  /** Delete the fetched copy as well. */
  async remove(id: CodeServerId): Promise<void> {
    if (!isTool(id)) await this.manager.stopServer(id);
    await this.installer.remove(id);
  }
}
