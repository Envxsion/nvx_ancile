/**
 * ------------------------------------------------------------------
 *  Title    |  A notebook's project folder
 *  Ref      |  docs/notebooks.md (Project folder) · WS3
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One folder per notebook, on this computer, that the lab,
 *           |  Claude Code threads, the file tools and the editor (and
 *           |  later the terminal and dev server) work in, inside what
 *           |  the notebook's scope allows.
 *  How      |  GET /notebooks/:id/folder reads it and the recent folders
 *           |  to pick from. PUT sets it, DELETE removes it; both are the
 *           |  paired browser's alone (they widen where agents write).
 *           |  Every consumer asks Core for the folder at the moment it
 *           |  needs it and none keeps the path.
 *  Note     |  The path is device-only: it never travels with Sync, an
 *           |  export, an MCP answer or statistics. Models see /project,
 *           |  not the real path.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** `ready`, or why not: the folder is gone, is a file, cannot be opened, did not answer in time, is outside the scope, or is excluded. */
export const ProjectFolderState = z.enum([
  'ready',
  'missing',
  'not_a_folder',
  'unreadable',
  'unreachable',
  'outside_scope',
  'excluded',
]);
export type ProjectFolderState = z.infer<typeof ProjectFolderState>;

export const ProjectFolder = z.object({
  /** The folder as it is on disk (a link resolved to its target). */
  path: z.string(),
  state: ProjectFolderState,
  /** `limited`: the notebook's scope allows only parts of it (`allowed_inside`). */
  reach: z.enum(['whole', 'limited']),
  allowed_inside: z.array(z.string()),
  /** Other notebooks that use this folder or one inside or around it. */
  shared_with: z.array(z.object({ id: z.string(), title: z.string() })),
  /** The git repository it is in, when it is in one. */
  git: z.object({ root: z.string() }).nullable(),
  set_at: z.string(),
});
export type ProjectFolder = z.infer<typeof ProjectFolder>;

export const RecentFolder = z.object({
  path: z.string(),
  /** The folder's name, for the list. */
  label: z.string(),
  source: z.enum(['recent', 'claude_code', 'repo']),
  exists: z.boolean(),
});
export type RecentFolder = z.infer<typeof RecentFolder>;

/** GET /notebooks/:id/folder */
export const ProjectFolderView = z.object({
  folder: ProjectFolder.nullable(),
  recent: z.array(RecentFolder),
});
export type ProjectFolderView = z.infer<typeof ProjectFolderView>;

/** PUT /notebooks/:id/folder */
export const SetProjectFolderRequest = z
  .object({
    path: z.string().trim().min(1).max(1000),
    /** Add the folder to the notebook's allowed folders when its scope leaves it out (a browser-session change). */
    allow_in_scope: z.boolean().optional(),
  })
  .strict();
export type SetProjectFolderRequest = z.infer<typeof SetProjectFolderRequest>;
