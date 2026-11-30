/**
 * ------------------------------------------------------------------
 *  Title    |  Repositories
 *  Ref      |  DESIGN.md §17 · docs/repos.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Git folders NVX Ancile knows about, what state they are
 *           |  in (branch, ahead and behind, changed files), and the
 *           |  GitHub side of them (pull requests, Actions runs).
 *  How      |  Core reads git itself; GitHub through the gh CLI when it
 *           |  is signed in, otherwise a token kept in the secret store.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { Authorship } from './authorship';

export const RepoFile = z.object({
  path: z.string(),
  /** Index (staged) and work tree states as git prints them: M, A, D, R, ?, U or '.' */
  staged: z.string(),
  unstaged: z.string(),
  /** For a rename, where it came from. */
  from: z.string().optional(),
});
export type RepoFile = z.infer<typeof RepoFile>;

export const GitHubRemote = z.object({ owner: z.string(), repo: z.string() });

export const RepoStatus = z.object({
  /** null while detached, with `head` set to the commit. */
  branch: z.string().nullable(),
  head: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().int(),
  behind: z.number().int(),
  files: z.array(RepoFile),
  /** Merge, rebase, cherry-pick or revert in progress. */
  operation: z.enum(['merge', 'rebase', 'cherry-pick', 'revert']).nullable(),
  remotes: z.array(z.object({ name: z.string(), url: z.string() })),
  github: GitHubRemote.nullable(),
  checked_at: z.string(),
});
export type RepoStatus = z.infer<typeof RepoStatus>;

export const RepoInfo = z.object({
  id: z.string(),
  name: z.string(),
  /** Absolute path of the repository root on this machine. */
  root: z.string(),
  created_at: z.string(),
  /** Last known state; null when the folder is no longer a repository. */
  status: RepoStatus.nullable(),
  error: z.string().nullable(),
});
export type RepoInfo = z.infer<typeof RepoInfo>;

export const AddRepoRequest = z
  .object({ path: z.string().min(1).max(1024), name: z.string().min(1).max(80).optional() })
  .strict();

export const LinkRepoRequest = z
  .object({
    scope: z.enum(['notebook', 'thread']),
    scope_ref: z.string().min(1),
    /** null removes the link. */
    repo_id: z.string().nullable(),
  })
  .strict();

export const CommitInfo = z.object({
  sha: z.string(),
  short: z.string(),
  subject: z.string(),
  author: z.string(),
  at: z.string(),
  /** From the commit's Ancile-* trailers and the run's record; absent on a person's own commit. */
  authorship: Authorship.nullable().optional(),
});
export type CommitInfo = z.infer<typeof CommitInfo>;

export const BranchInfo = z.object({
  name: z.string(),
  current: z.boolean(),
  upstream: z.string().nullable(),
  remote: z.boolean(),
});
export type BranchInfo = z.infer<typeof BranchInfo>;

/* ---- RP1a: the repository workspace, phase A ------------------------------------------------ */

/** The single next step the Sync button will take. */
export const SyncAction = z.enum(['fetch', 'pull', 'push', 'publish', 'none']);
export type SyncAction = z.infer<typeof SyncAction>;

export const RepoSync = z.object({
  action: SyncAction,
  /** The button's words: Fetch, Pull, Push, Publish branch. */
  label: z.string(),
  /** One sentence saying what a click will do. */
  detail: z.string(),
  ahead: z.number().int(),
  behind: z.number().int(),
  /** A pull that needs a merge commit because both sides moved. */
  merge_pull: z.boolean(),
  /** Why the button is off (action is none); null otherwise. */
  disabled_reason: z.string().nullable(),
  /** Force push is offered only after NVX Ancile itself rewrote the branch. */
  force: z.object({ available: z.boolean(), reason: z.string().nullable() }),
  /** When the remote was last fetched, from git's own FETCH_HEAD; null when never. */
  last_fetched: z.string().nullable(),
});
export type RepoSync = z.infer<typeof RepoSync>;

export const MergePreview = z.object({
  branch: z.string(),
  into: z.string().nullable(),
  /** False when git is older than 2.38 and cannot preview. */
  supported: z.boolean(),
  /** What to tell the person when it cannot preview ("Update Git to preview conflicts"). */
  message: z.string().nullable(),
  git_version: z.string().nullable(),
  state: z.enum(['clean', 'conflicts', 'up_to_date', 'fast_forward', 'unrelated', 'unknown']),
  /** The files that would conflict, before anything is touched. */
  conflicts: z.array(z.string()),
  /** Commits the merge would bring in. */
  commits: z.number().int(),
});
export type MergePreview = z.infer<typeof MergePreview>;

export const BranchCompareFile = z.object({
  path: z.string(),
  status: z.string(),
  from: z.string().optional(),
  additions: z.number().int().nullable(),
  deletions: z.number().int().nullable(),
});
export type BranchCompareFile = z.infer<typeof BranchCompareFile>;

export const BranchCompare = z.object({
  base: z.string(),
  head: z.string(),
  /** Commits in head that base does not have, and the other way round. */
  ahead: z.number().int(),
  behind: z.number().int(),
  commits_ahead: z.array(CommitInfo),
  commits_behind: z.array(CommitInfo),
  /** What head changed since it left base (git's three-dot diff). */
  files: z.array(BranchCompareFile),
  truncated: z.boolean(),
});
export type BranchCompare = z.infer<typeof BranchCompare>;

export const UndoCommitInfo = z.object({
  available: z.boolean(),
  /** Why not, in a sentence the panel shows on hover. */
  reason: z.string().nullable(),
  sha: z.string().nullable(),
  subject: z.string().nullable(),
});
export type UndoCommitInfo = z.infer<typeof UndoCommitInfo>;

export const StashEntry = z.object({
  sha: z.string(),
  /** The branch the changes were left on. */
  branch: z.string(),
  at: z.string(),
  files: z.array(z.string()),
});
export type StashEntry = z.infer<typeof StashEntry>;

export const PushFinding = z.object({
  kind: z.enum(['secret', 'large_file']),
  path: z.string(),
  commit: z.string(),
  /** Never the value itself: where it is and what it looks like. */
  detail: z.string(),
});
export type PushFinding = z.infer<typeof PushFinding>;

export const PushCheck = z.object({
  commits: z.number().int(),
  findings: z.array(PushFinding),
  /** True when the check read only part of a very large push. */
  incomplete: z.boolean(),
});
export type PushCheck = z.infer<typeof PushCheck>;

/** One line of a diff, as git prints it. */
export const RepoDiffLine = z.object({
  kind: z.enum(['context', 'add', 'del']),
  text: z.string(),
  /** Line numbers in the old and new file, null where the line is not in that side. */
  old_no: z.number().int().nullable(),
  new_no: z.number().int().nullable(),
});
export const RepoDiffHunk = z.object({
  index: z.number().int(),
  header: z.string(),
  old_start: z.number().int(),
  old_count: z.number().int(),
  new_start: z.number().int(),
  new_count: z.number().int(),
  lines: z.array(RepoDiffLine),
  /** The hunk can be staged whole but not by line (it holds a no-newline-at-end marker). */
  whole_only: z.boolean(),
});
export const FileHunks = z.object({
  path: z.string(),
  staged: z.boolean(),
  /** False for a binary file, a deletion, a rename or a submodule: stage those whole. */
  patchable: z.boolean(),
  reason: z.string().nullable(),
  hunks: z.array(RepoDiffHunk),
  truncated: z.boolean(),
  /** A fingerprint of the diff these indexes refer to; send it back when staging so a changed file is noticed. */
  digest: z.string(),
});
export type FileHunks = z.infer<typeof FileHunks>;

/** Which changed lines of a file to stage (or unstage): a hunk whole, or lines by their index in the hunk. */
export const HunkSelection = z.object({
  hunk: z.number().int().min(0),
  /** Indexes into the hunk's lines. Omitted: every change in the hunk. */
  lines: z.array(z.number().int().min(0)).max(20_000).optional(),
});
export type HunkSelection = z.infer<typeof HunkSelection>;

/* ---- RP1bc: the branch tree, ghost commits, side-by-side conflicts --------------------------- */

/** A name a commit carries on the tree: a local branch, a remote branch, a tag, or HEAD itself (detached). */
export const GraphRef = z.object({
  name: z.string(),
  kind: z.enum(['branch', 'remote', 'tag', 'head']),
  /** The branch HEAD points at. */
  current: z.boolean().optional(),
});
export type GraphRef = z.infer<typeof GraphRef>;

export const GraphCommit = z.object({
  sha: z.string(),
  short: z.string(),
  /** Parents in git's order: the first is the branch this commit continued, the others were merged in. */
  parents: z.array(z.string()),
  subject: z.string(),
  author: z.string(),
  at: z.string(),
  refs: z.array(GraphRef),
  authorship: Authorship.nullable().optional(),
});
export type GraphCommit = z.infer<typeof GraphCommit>;

/** One range of the tree, newest first in git's topological order, so a parent always follows its children. */
export const GraphPage = z.object({
  commits: z.array(GraphCommit),
  /** Where the next range starts; null at the end of history. */
  next: z.number().int().nullable(),
  /** Commits on the tree; read once, with the first range. */
  total: z.number().int().nullable(),
  /** A fingerprint of the branches, tags and HEAD this range was cut from. Send it back with the next range. */
  tip: z.string(),
  head: z.string().nullable(),
  detached: z.boolean(),
});
export type GraphPage = z.infer<typeof GraphPage>;

export const CommitDetail = z.object({
  sha: z.string(),
  short: z.string(),
  subject: z.string(),
  body: z.string(),
  author: z.string(),
  at: z.string(),
  parents: z.array(z.string()),
  files: z.array(BranchCompareFile),
  truncated: z.boolean(),
  authorship: Authorship.nullable().optional(),
});
export type CommitDetail = z.infer<typeof CommitDetail>;

export const GhostFile = z.object({
  path: z.string(),
  change: z.enum(['added', 'changed', 'deleted']),
});
export type GhostFile = z.infer<typeof GhostFile>;

/**
 * Work that is not a commit yet, drawn above HEAD on the tree. A `checkpoint` is an agent run's Undo checkpoints
 * (the lab's) whose files are still not committed; `work` is every other uncommitted change in the folder.
 */
export const GhostCommit = z.object({
  id: z.string(),
  kind: z.enum(['checkpoint', 'work']),
  at: z.string(),
  title: z.string(),
  run: z.string().nullable(),
  engine: z.string().nullable(),
  model: z.string().nullable(),
  /** How many checkpoints the run made in this folder. */
  steps: z.number().int(),
  files: z.array(GhostFile),
  files_total: z.number().int(),
});
export type GhostCommit = z.infer<typeof GhostCommit>;

export const GhostCommits = z.object({
  items: z.array(GhostCommit),
  /** The commit they sit above. */
  head: z.string().nullable(),
});
export type GhostCommits = z.infer<typeof GhostCommits>;

/** How a file is in conflict. "Mine" is the side you are on; "theirs" is the side coming in. */
export const ConflictKind = z.enum(['both_changed', 'both_added', 'deleted_by_mine', 'deleted_by_theirs']);
export type ConflictKind = z.infer<typeof ConflictKind>;

export const ConflictFileInfo = z.object({
  path: z.string(),
  kind: ConflictKind,
  /** Text git left conflict markers in, which can be split into parts. False: binary, or deleted on one side. */
  text: z.boolean(),
  /** How many conflicting parts it has; null when it is not text. */
  parts: z.number().int().nullable(),
  /** The folder's copy has no markers left (it was fixed by hand) though git still lists it. */
  by_hand: z.boolean(),
});
export type ConflictFileInfo = z.infer<typeof ConflictFileInfo>;

export const ConflictList = z.object({
  /** What is half done: the files below are its conflicts. null: nothing is. */
  operation: z.enum(['merge', 'rebase', 'cherry-pick', 'revert']).nullable(),
  /** What each side is called: the branch you are on, and the one coming in. */
  mine: z.string(),
  theirs: z.string(),
  files: z.array(ConflictFileInfo),
});
export type ConflictList = z.infer<typeof ConflictList>;

export const ConflictSegment = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), lines: z.array(z.string()) }),
  z.object({
    kind: z.literal('conflict'),
    index: z.number().int().min(0),
    mine: z.array(z.string()),
    theirs: z.array(z.string()),
    /** What both sides started from, when git was asked to say (diff3 style); null otherwise. */
    base: z.array(z.string()).nullable(),
  }),
]);
export type ConflictSegment = z.infer<typeof ConflictSegment>;

/** One file's text with its conflicts split into parts, side by side. Lines have no line ending. */
export const ConflictFile = z.object({
  path: z.string(),
  /** A fingerprint of the folder's copy; send it back with the choices so a file changed since is noticed. */
  digest: z.string(),
  mine: z.string(),
  theirs: z.string(),
  eol: z.enum(['lf', 'crlf']),
  segments: z.array(ConflictSegment),
  parts: z.number().int(),
});
export type ConflictFile = z.infer<typeof ConflictFile>;

/** What to do with one conflicting part: keep mine, keep theirs, keep both (mine first), or your own text. */
export const PartChoice = z.discriminatedUnion('take', [
  z.object({ part: z.number().int().min(0), take: z.enum(['mine', 'theirs', 'both']) }),
  z.object({ part: z.number().int().min(0), take: z.literal('edit'), text: z.string().max(400_000) }),
]);
export type PartChoice = z.infer<typeof PartChoice>;

/** A file's resolution: a choice for every part of it, or a whole side (the only way for a binary file). */
export const ConflictResolution = z.union([
  z.object({
    path: z.string().min(1),
    digest: z.string().min(1).max(80),
    parts: z.array(PartChoice).max(5_000),
  }),
  z.object({
    path: z.string().min(1),
    /** `folder` keeps the copy in the folder as it is (you fixed it by hand). */
    whole: z.enum(['mine', 'theirs', 'folder']),
  }),
]);
export type ConflictResolution = z.infer<typeof ConflictResolution>;

export const SuggestConflictRequest = z
  .object({ path: z.string().min(1), digest: z.string().max(80).optional() })
  .strict();

/** A model's advice, part by part. It is never the file: the person accepts parts and code reassembles. */
export const ConflictSuggestion = z.object({
  available: z.boolean(),
  /** Why there is no advice, or null when there is. */
  reason: z.string().nullable(),
  model: z.string().nullable(),
  /** The model that answered runs on this computer. */
  local: z.boolean(),
  parts: z.array(
    z.object({
      part: z.number().int().min(0),
      take: z.enum(['mine', 'theirs', 'both']),
      /** One line. */
      reason: z.string().max(200),
    }),
  ),
});
export type ConflictSuggestion = z.infer<typeof ConflictSuggestion>;

export const RepoActionRequest = z.discriminatedUnion('op', [
  z.object({ op: z.literal('stage'), paths: z.array(z.string()).min(1) }),
  z.object({ op: z.literal('unstage'), paths: z.array(z.string()).min(1) }),
  z.object({ op: z.literal('commit'), message: z.string().min(1).max(10_000), all: z.boolean().optional() }),
  z.object({
    op: z.literal('switch'),
    branch: z.string().min(1),
    create: z.boolean().optional(),
    /** With changes in the work tree: bring them along, or leave them here in a tagged stash. */
    changes: z.enum(['bring', 'leave']).optional(),
  }),
  z.object({ op: z.literal('pull') }),
  z.object({
    op: z.literal('push'),
    set_upstream: z.boolean().optional(),
    /** The person has seen the findings of the check before a push and pushes anyway. */
    acknowledge: z.boolean().optional(),
  }),
  z.object({ op: z.literal('fetch') }),
  z.object({ op: z.literal('stash'), message: z.string().max(200).optional() }),
  z.object({ op: z.literal('stash_pop') }),
  // RP1a: the one Sync button, and what sits behind it.
  z.object({ op: z.literal('sync'), acknowledge: z.boolean().optional() }),
  z.object({ op: z.literal('force_push'), acknowledge: z.boolean().optional() }),
  z.object({ op: z.literal('merge'), branch: z.string().min(1) }),
  z.object({ op: z.literal('merge_abort') }),
  z.object({ op: z.literal('undo_commit') }),
  z.object({ op: z.literal('stash_apply'), sha: z.string().regex(/^[0-9a-f]{7,64}$/) }),
  z.object({
    op: z.literal('stage_patch'),
    path: z.string().min(1),
    selection: z.array(HunkSelection).min(1).max(5_000),
    /** Take the selected parts out of the index instead of putting them in. */
    unstage: z.boolean().optional(),
    /** The `digest` of the hunks the selection was made on: if the file has changed since, nothing is staged. */
    digest: z.string().max(80).optional(),
  }),
  // RP1bc: finish a merge (or a rebase, cherry-pick or revert) that stopped on conflicts, from the person's choices.
  z.object({ op: z.literal('merge_continue'), resolutions: z.array(ConflictResolution).max(500) }),
]);
export type RepoActionRequest = z.infer<typeof RepoActionRequest>;

export const PullRequestInfo = z.object({
  number: z.number().int(),
  title: z.string(),
  state: z.string(),
  draft: z.boolean(),
  head: z.string(),
  base: z.string(),
  author: z.string(),
  url: z.string(),
  updated_at: z.string(),
  checks: z.enum(['passing', 'failing', 'pending', 'none']).optional(),
});
export type PullRequestInfo = z.infer<typeof PullRequestInfo>;

export const WorkflowRunInfo = z.object({
  id: z.number().int(),
  name: z.string(),
  branch: z.string(),
  event: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  url: z.string(),
  created_at: z.string(),
});
export type WorkflowRunInfo = z.infer<typeof WorkflowRunInfo>;

export const GitHubAccess = z.object({
  /** How GitHub is reached: the gh CLI's own sign-in, a token you saved, or not at all. */
  via: z.enum(['gh', 'token', 'none']),
  login: z.string().nullable(),
  detail: z.string().nullable(),
});
export type GitHubAccess = z.infer<typeof GitHubAccess>;

export const SaveGitHubTokenRequest = z.object({ token: z.string().min(10).max(400).nullable() }).strict();

export const CreatePullRequest = z
  .object({
    title: z.string().min(1).max(256),
    body: z.string().max(60_000).optional(),
    base: z.string().min(1).optional(),
    draft: z.boolean().optional(),
  })
  .strict();

export const GitHubMcpPresetRequest = z
  .object({
    /** A token for the server; omit to use the gh CLI's sign-in or the saved token. */
    token: z.string().min(10).max(400).optional(),
    read_only: z.boolean().optional(),
  })
  .strict();
