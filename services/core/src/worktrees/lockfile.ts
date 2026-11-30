/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: lockfiles
 *  Ref      |  RP2c item 7 · worktrees/queue.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A lockfile is generated from its manifest. Two runs
 *           |  that each add a package change the same lines, and a
 *           |  text merge of two lockfiles can look clean and be
 *           |  wrong. When one conflicts in the merge queue it is not
 *           |  merged: it is made again from the merged manifest.
 *  How      |  `lockCommand` names, for a file in the repository, the
 *           |  package manager's own command that rewrites it and the
 *           |  folder to run it in (the folder the file is in). The
 *           |  queue runs it through the gate, in the run's own
 *           |  folder.
 *  Note     |  Only files named here are handled; any other file
 *           |  that conflicts is left for the person, as before. A
 *           |  command that needs the network says so when it fails.
 * ------------------------------------------------------------------
 */

export interface LockCommand {
  command: string;
  /** The folder to run it in, relative to the repository root ("" for the root), forward slashes. */
  dir: string;
}

const COMMANDS: Record<string, string> = {
  'pnpm-lock.yaml': 'pnpm install --lockfile-only',
  'package-lock.json': 'npm install --package-lock-only',
  'yarn.lock': 'yarn install --mode update-lockfile',
  'bun.lock': 'bun install --lockfile-only',
  'uv.lock': 'uv lock',
  'poetry.lock': 'poetry lock',
  'Cargo.lock': 'cargo update --workspace',
  'go.sum': 'go mod tidy',
};

/** The command that regenerates a lockfile, or null when the file is not one it knows. */
export function lockCommand(path: string): LockCommand | null {
  const parts = path.replace(/\\/g, '/').split('/');
  const name = parts.pop() ?? '';
  const command = COMMANDS[name];
  return command ? { command, dir: parts.join('/') } : null;
}
