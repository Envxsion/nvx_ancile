/**
 * ------------------------------------------------------------------
 *  Title    |  Where an engine asks for its working folder
 *  Ref      |  RP2a item 3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Claude Code and the ACP engines pick their folder in
 *           |  files that are at their line limits. They make one
 *           |  call here when a run starts; the answer is the folder
 *           |  to use (a worktree) or null (keep the one you have).
 *  How      |  A provider is bound once at start-up by
 *           |  wiring/rp2a.ts. Before that, and in any test that
 *           |  builds an engine alone, the answer is always null, so
 *           |  nothing changes for an engine that is not wired.
 *  Note     |  Never throws: a run must not fail because a separate
 *           |  folder could not be made.
 * ------------------------------------------------------------------
 */

export interface WorkFolderAsk {
  /** The folder the engine would use. */
  cwd: string;
  engine?: string;
  /** The ACP checkpoint's own name for the engine. */
  engineId?: string;
  threadId?: string | null;
  /** The engine resumes a session by its folder (Claude Code): hold the folder, never move the run. */
  bound?: boolean;
}

export type WorkFolderProvider = (runId: string, ask: WorkFolderAsk) => Promise<string | null>;

let provider: WorkFolderProvider | null = null;
let envProvider: ((cwd: string) => Record<string, string>) | null = null;

export const workFolderHook = {
  bind(p: WorkFolderProvider | null, env?: ((cwd: string) => Record<string, string>) | null): void {
    provider = p;
    envProvider = env ?? null;
  },
  /**
   * What a run in this folder was given of its own (its port, a name, a folder), for the engine's child
   * process. They go in as the variables the caller sets on purpose, through the allow-list of
   * permissions/childEnv.ts (`extra`), so nothing else of Core's reaches the child by this.
   */
  envFor(cwd: string): Record<string, string> {
    try {
      return envProvider?.(cwd) ?? {};
    } catch {
      return {};
    }
  },
  /** The folder this run should work in, or null to keep `ask.cwd`. */
  async for(runId: string, ask: WorkFolderAsk): Promise<string | null> {
    try {
      return provider ? await provider(runId, ask) : null;
    } catch {
      return null;
    }
  },
};

/** RP2c: which folder is a run's own copy of a repository? Asked by the repository tools at each call. */
export type RepoCopyProvider = (folder: string, repoRoot: string) => Promise<string | null>;

let copyProvider: RepoCopyProvider | null = null;

export const repoCopyHook = {
  bind(p: RepoCopyProvider | null): void {
    copyProvider = p;
  },
  /** The worktree's root when `folder` is inside a run's own copy of the repository at `repoRoot`, else null. */
  async for(folder: string | undefined, repoRoot: string): Promise<string | null> {
    try {
      return copyProvider && folder ? await copyProvider(folder, repoRoot) : null;
    } catch {
      return null;
    }
  },
};
