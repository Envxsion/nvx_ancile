/**
 * ------------------------------------------------------------------
 *  Title    |  One factory for the permission gate
 *  Ref      |  CLAUDE.md ("every tool call goes through permissions/
 *           |  decide, on the real arguments, at execution time") ·
 *           |  permissions/gate.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Core builds a gate for the main workspace, for an engine
 *           |  or terminal rooted at a folder, for the code editor and
 *           |  for Claude Code answering as a model. They used to be six
 *           |  hand-copied dependency lists in main.ts, and two of them
 *           |  had silently lost checks the root gate has.
 *           |  Now every gate is `gateFor(root, profile, site)`.
 *  How      |  `root` holds every check the root gate runs (scopes, Auto
 *           |  mode, the MCP guards, the harm, network and taint floors,
 *           |  the tier). `site` is what differs per gate: where it is
 *           |  rooted, how it reads the disk and which project folder it
 *           |  reads reach from. A profile is a named list of what that
 *           |  gate leaves out, each with its reason; nothing else may
 *           |  be missing. A new check added to the root reaches every
 *           |  gate by itself, unless a profile names it.
 *  Note     |  An omission is a choice, written down. If a gate needs to
 *           |  leave a check out, add it to its profile with the reason;
 *           |  test/permissions/gate-factory.test.ts holds the rule.
 * ------------------------------------------------------------------
 */

import { createGate, type Gate } from './gate';

type GateDeps = Parameters<typeof createGate>[0];

/** What differs per gate: where it is rooted, how it reads the disk, and the project folder it reads reach from. */
export type GateSite = Pick<GateDeps, 'workspaceRoot' | 'fs' | 'projectFolder'>;

/** Every check the root gate runs, apart from where it is rooted. The other gates are built from this. */
export type GateRoot = Omit<GateDeps, keyof GateSite>;

/** A check a profile may leave out: any of the root's but the policy and the store, or the project folder. */
export type CheckName = Exclude<keyof GateRoot, 'policy' | 'store'> | 'projectFolder';

export interface GateProfile {
  readonly name: string;
  /** Each check this gate leaves out, with a one-line reason. Empty: it has every check the root has. */
  readonly omits: Readonly<Partial<Record<CheckName, string>>>;
}

/** The gates Core builds. Add a check to a profile's `omits` only with a reason someone can check. */
export const GATE = {
  /** The main gate, over /workspace. */
  root: { name: 'root', omits: {} },
  /** Claude Code, the native engines and the terminal: a gate rooted at the folder they work in. */
  folder: { name: 'folder', omits: {} },
  /** The code editor: a person saves a file themselves. */
  editor: {
    name: 'editor',
    omits: {
      auto: 'A save has no run and is the person’s own act: a gated ask goes back to them (files.needs_confirm), not to Auto mode’s reviewer, and every floor still runs without it.',
    },
  },
  /** Claude Code answering as a model (a tool call inside one model turn). */
  model: {
    name: 'model',
    omits: {
      auto: 'A model turn has no run for the reviewer to judge and cannot wait: only an outright allow runs, and the MCP server decides the call again on the root gate, which has Auto mode.',
      projectFolder:
        'It is rooted at NVX Ancile’s own empty claude-model folder, never a project folder, so there is no reach to read; the MCP server decides the call again on the root gate, which reads it.',
    },
  },
} as const satisfies Record<string, GateProfile>;

/** A gate with every check of `root` apart from what `profile` names, rooted at `site`. */
export function gateFor(
  root: GateRoot,
  profile: GateProfile,
  site: GateSite,
  build: (deps: GateDeps) => Gate = createGate,
): Gate {
  const deps: Record<string, unknown> = { ...root, ...site };
  for (const check of Object.keys(profile.omits)) delete deps[check];
  return build(deps as GateDeps);
}
