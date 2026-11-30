/**
 * ------------------------------------------------------------------
 *  Title    |  Where a thread is stored
 *  Ref      |  ROADMAP CS1 · docs/storage.md (Where your chat is kept)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Say plainly where a thread's words are kept. Every
 *           |  thread lives in NVX Ancile's own data folder, whatever
 *           |  answered it. API, RunPod and local models leave nothing
 *           |  anywhere else. A coding engine (Claude Code today) also
 *           |  keeps its own session file of the turns it handled, in
 *           |  its own folder; this names each one, with its path.
 *  How      |  GET /threads/:id/stored-in answers with Ancile's place
 *           |  and one entry per engine copy. Each copy says whether
 *           |  Ancile made it for this thread (then "Clean up the
 *           |  engine's copy" may delete it) or whether it is yours
 *           |  from the terminal (deleted only when you tick it, in
 *           |  the same confirmation). POST /threads/:id/stored-in/
 *           |  clean deletes, and needs `confirm: true`.
 *  Note     |  Engine folders are not part of NVX Ancile's backups or
 *           |  sync. Only files named after the thread's own sessions,
 *           |  inside the engine's own projects folder, are ever
 *           |  touched; never a folder you excluded, never a session
 *           |  that is answering now.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** The coding engines that keep a copy of their own. Codex and Gemini join with EH1. */
export const CopyEngine = z.enum(['claude_code']);
export type CopyEngine = z.infer<typeof CopyEngine>;

/** Why a copy stays when you clean up, in one word the Cockpit turns into a sentence. */
export const CopyKeep = z.enum([
  /** Started in the engine's own terminal and continued here: yours, deleted only when you tick it. */
  'yours',
  /** In a folder you excluded from bringing in: Ancile leaves its files alone. */
  'excluded',
  /** The session is answering now (here or in a terminal). */
  'busy',
  /** Not where the engine keeps its sessions, or not a plain file: never touched. */
  'outside',
]);
export type CopyKeep = z.infer<typeof CopyKeep>;

export const EngineCopy = z.object({
  engine: CopyEngine,
  session_id: z.string(),
  /** The session file, when it is on this computer. */
  path: z.string().nullable(),
  /** The file is there now. */
  exists: z.boolean(),
  bytes: z.number().int().nullable(),
  /** The folder the session ran in. */
  cwd: z.string().nullable(),
  /** Ancile started this session for the thread (a new thread in a folder, or a fork of one). */
  made_here: z.boolean(),
  /** Why a clean-up leaves it, when it does; null: a clean-up deletes it. */
  keep: CopyKeep.nullable(),
});
export type EngineCopy = z.infer<typeof EngineCopy>;

export const EngineFolder = z.object({
  engine: CopyEngine,
  /** The engine's own folder (~/.claude, or CLAUDE_CONFIG_DIR). */
  folder: z.string(),
  /**
   * The engine cannot run a session here without writing one (Claude Code's sessions always
   * save; only Claude Code as a model, in Ancile's own folder, writes none).
   */
  always_saves: z.boolean(),
  copies: z.array(EngineCopy),
});
export type EngineFolder = z.infer<typeof EngineFolder>;

export const StoredIn = z.object({
  /** NVX Ancile's own data folder (its database and files), where the thread always is. */
  ancile: z.object({ folder: z.string() }),
  /** Engine folders that hold a copy; empty when only API, RunPod or local models answered. */
  engines: z.array(EngineFolder),
  /** Claude Code answered as a model in this thread: it was run without saving a session. */
  model_mode_only: z.boolean(),
  /**
   * The thread is in a private notebook, but an engine keeps its own copy outside Ancile: the
   * Cockpit says so beside the copies.
   */
  private_flag: z.boolean(),
});
export type StoredIn = z.infer<typeof StoredIn>;

/** POST /threads/:id/stored-in/clean */
export const CleanEngineCopiesRequest = z
  .object({
    /** The Cockpit asked first; anything else is refused. */
    confirm: z.literal(true),
    /** Also delete sessions you started in the engine's terminal (`keep: 'yours'`). Off unless ticked. */
    include_yours: z.boolean().default(false),
  })
  .strict();
export type CleanEngineCopiesRequest = z.infer<typeof CleanEngineCopiesRequest>;

export const CleanEngineCopiesResult = z.object({
  /** Session ids whose files were deleted. */
  deleted: z.array(z.string()),
  /** What was left, each with its reason. */
  kept: z.array(z.object({ session_id: z.string(), keep: CopyKeep })),
  /** The thread's next Claude Code turn starts a new session, given the thread so far. */
  fresh_next: z.boolean(),
});
export type CleanEngineCopiesResult = z.infer<typeof CleanEngineCopiesResult>;
