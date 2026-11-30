/**
 * ------------------------------------------------------------------
 *  Title    |  Follow a checkout: the setting and what happened
 *  Ref      |  ROADMAP BA1 · docs/desktop.md (Follow a checkout)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The installed desktop app can run a local nvx_ancile
 *           |  checkout's build instead of its bundled code, so new
 *           |  work on the integration branch shows up after a
 *           |  restart, with no new installer. This is the one place
 *           |  that says what the setting is and what the app reports
 *           |  back.
 *  How      |  GET and PUT /api/v1/system/desktop/follow. The Cockpit
 *           |  saves the setting to Core, Core validates the folder
 *           |  and writes <data>/follow.json; the desktop shell reads
 *           |  that file when it starts. The shell writes
 *           |  <data>/follow-status.json (which branch and commit
 *           |  runs, what was rebuilt, what failed), and Core reads it
 *           |  for the Cockpit. "Restart on the latest checkout" is
 *           |  the desktop command `follow.restart` (desktop.ts).
 *  Note     |  The marker that makes a folder an nvx_ancile checkout
 *           |  is the root package.json named FOLLOW_ROOT_NAME. The
 *           |  shell checks it again (src-tauri/src/follow.rs ROOT_NAME,
 *           |  kept the same, with a test in Core). Only code comes
 *           |  from the checkout: the data folder, the database and
 *           |  the secrets are the app's own.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** The name in a checkout's root package.json, and no other project's. */
export const FOLLOW_ROOT_NAME = 'nvx-ancile';
/** The setting, in the data folder (Core writes it, the shell reads it). */
export const FOLLOW_CONFIG_FILE = 'follow.json';
/** What the last start did, in the data folder (the shell writes it, Core reads it). */
export const FOLLOW_STATUS_FILE = 'follow-status.json';
export const FOLLOW_PATH_MAX = 1024;

/** The file the shell reads. */
export const FollowConfig = z
  .object({ enabled: z.boolean(), path: z.string().max(FOLLOW_PATH_MAX) })
  .strict();
export type FollowConfig = z.infer<typeof FollowConfig>;

/**
 * Off: the installed code runs. Following: the checkout's. Fallback: follow is on but the checkout could not be
 * used, so the installed code runs and `problem` says why. Refused: the data was updated past the installed
 * code, so nothing started.
 */
export const FollowMode = z.enum(['off', 'following', 'fallback', 'refused']);
export type FollowMode = z.infer<typeof FollowMode>;

export const FollowStep = z.object({
  /** "the Cockpit", "Core" … */
  name: z.string().max(80),
  state: z.enum(['fresh', 'built', 'failed']),
  seconds: z.number().int().nonnegative().nullable(),
});
export type FollowStep = z.infer<typeof FollowStep>;

export const FollowProblem = z.object({
  title: z.string().max(300),
  hint: z.string().max(1200),
  /** The end of the build's output. */
  tail: z.array(z.string().max(400)).max(60),
});
export type FollowProblem = z.infer<typeof FollowProblem>;

/** The shell's own file: read loosely, so a field added later never breaks the reading of this one. */
export const FollowStatus = z.object({
  mode: FollowMode,
  path: z.string().nullable(),
  branch: z.string().nullable(),
  hash: z.string().nullable(),
  steps: z.array(FollowStep),
  problem: FollowProblem.nullable(),
  /** Unix seconds. */
  at: z.number().int().nonnegative(),
});
export type FollowStatus = z.infer<typeof FollowStatus>;

/** GET /api/v1/system/desktop/follow. */
export const FollowState = z
  .object({
    enabled: z.boolean(),
    path: z.string(),
    /** What the last start did; null before the shell has said (or in a browser). */
    status: FollowStatus.nullable(),
  })
  .strict();
export type FollowState = z.infer<typeof FollowState>;

/** PUT /api/v1/system/desktop/follow. Either field, or both. */
export const FollowPatch = z
  .object({ enabled: z.boolean().optional(), path: z.string().max(FOLLOW_PATH_MAX).optional() })
  .strict()
  .refine((p) => p.enabled !== undefined || p.path !== undefined, 'Say what to change.');
export type FollowPatch = z.infer<typeof FollowPatch>;

/** The version line: which branch and commit run, so nobody mistakes a followed build for a release. */
export function followLine(
  status: Pick<FollowStatus, 'mode' | 'branch' | 'hash'> | null | undefined,
): string | null {
  if (status?.mode !== 'following' || !status.branch || !status.hash) return null;
  return `following ${status.branch} at ${status.hash}`;
}

/** Why a folder was refused: stable words for the shell's and Core's own checks (follow.rs `Refusal`). */
export const FollowRefusal = z.enum([
  'empty',
  'not_absolute',
  'missing',
  'not_a_folder',
  'not_nvx_ancile',
  'not_git',
]);
export type FollowRefusal = z.infer<typeof FollowRefusal>;

/** The words for each, the same as the shell's (a test in Core compares them with follow.rs). */
export const FOLLOW_REFUSALS: Readonly<Record<FollowRefusal, { title: string; hint: string }>> = {
  empty: {
    title: 'No folder was chosen',
    hint: 'Enter the full path of your nvx_ancile checkout.',
  },
  not_absolute: {
    title: 'That is not a full path',
    hint: 'Enter the full path, from the drive or the root of the file system. A path with .. in it is refused.',
  },
  missing: {
    title: 'That folder does not exist',
    hint: 'Check the path, or choose the folder you cloned nvx_ancile into.',
  },
  not_a_folder: {
    title: 'That path is a file, not a folder',
    hint: 'Enter the folder that holds package.json, apps and services.',
  },
  not_nvx_ancile: {
    title: 'That folder is not an nvx_ancile checkout',
    hint: 'Choose the top folder of the checkout: its package.json is named nvx-ancile and services/core is inside it.',
  },
  not_git: {
    title: 'That folder is not a git checkout',
    hint: 'Following needs the git history to say which branch and commit it is on. Clone nvx_ancile with git and choose that folder.',
  },
};
