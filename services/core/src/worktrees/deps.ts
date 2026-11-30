/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: when a run changes its dependencies
 *  Ref      |  RP2c item 2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A dependency folder (node_modules, .venv, target) is
 *           |  linked from the project so a worktree costs nothing.
 *           |  The moment a run installs or removes a package, or
 *           |  edits a manifest or lockfile, that link must stop: an
 *           |  install through a link would change the project's own
 *           |  folder, and every other run's. This module says which
 *           |  calls do that, and makes the folder the run's own.
 *  How      |  `dependencyChange` reads a gate call's real action and
 *           |  resource (a shell command, or a file write) and
 *           |  answers which ecosystems it touches. `unshare` takes
 *           |  the link away (never following it), and puts a real
 *           |  folder in its place: a copy after a manifest edit when
 *           |  the folder is small enough, otherwise empty for the
 *           |  install to fill.
 *  Note     |  Only the folders of that ecosystem are made the run's
 *           |  own; the others stay linked. Cargo's target folder is
 *           |  included because a changed Cargo.toml rebuilds into it.
 * ------------------------------------------------------------------
 */

import { cp, lstat, mkdir, readdir, realpath, rm, stat, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fold } from './names';
import { SNAPSHOT_MAX_BYTES, SNAPSHOT_MAX_FILES } from './snapshot';
import type { WorktreeRecord } from './types';

export type Ecosystem = 'node' | 'python' | 'cargo' | 'go';

export interface DependencyChange {
  /** An install or removal (the folder is left empty for it to fill), or an edit to a manifest (the folder is copied if small). */
  kind: 'install' | 'manifest';
  ecosystems: Ecosystem[];
}

/** The folders each ecosystem keeps its packages (or build) in, inside the project. */
export const DEPENDENCY_FOLDERS: Record<Ecosystem, string[]> = {
  node: ['node_modules'],
  python: ['.venv', 'venv'],
  cargo: ['target'],
  go: ['vendor'],
};

/** Commands that change what is installed, by ecosystem. Matched at the start of each command in a line. */
const INSTALLS: [Ecosystem, RegExp][] = [
  [
    'node',
    /^(?:npm|pnpm|yarn|bun)\s+(?:-{1,2}[\w-]+(?:=\S+)?\s+)*(?:install|i|add|ci|remove|rm|uninstall|un|update|up|upgrade|dedupe|prune|rebuild)(?:\s|$)/,
  ],
  ['node', /^yarn$/],
  ['python', /^(?:pip3?(?:\.\d+)?)\s+(?:-{1,2}[\w-]+(?:=\S+)?\s+)*(?:install|uninstall)(?:\s|$)/],
  [
    'python',
    /^(?:python3?(?:\.\d+)?|py)\s+(?:-{1,2}[\w-]+\s+)*-m\s+pip\s+(?:-{1,2}[\w-]+(?:=\S+)?\s+)*(?:install|uninstall)(?:\s|$)/,
  ],
  ['python', /^uv\s+(?:pip\s+(?:install|uninstall|sync)|sync|add|remove|lock|venv)(?:\s|$)/],
  ['python', /^poetry\s+(?:install|add|remove|update|lock)(?:\s|$)/],
  ['cargo', /^cargo\s+(?:\+\S+\s+)?(?:add|remove|rm|update|fetch|vendor)(?:\s|$)/],
  ['go', /^go\s+(?:get|mod\s+(?:tidy|download|vendor))(?:\s|$)/],
];

/** A command line split into its commands; leading variables and wrappers are taken off each. */
function commandsOf(line: string): string[] {
  return line
    .split(/&&|\|\||[;|\n&()]/)
    .map((c) =>
      c
        .trim()
        .replace(/^(?:[A-Za-z_]\w*=\S*\s+)+/, '')
        .replace(/^(?:sudo|time|nohup|corepack|env)\s+/, '')
        .trim(),
    )
    .filter(Boolean);
}

/** The ecosystems an install command touches, or none. A word inside a quoted string is not a command. */
export function installEcosystems(command: string): Ecosystem[] {
  const out = new Set<Ecosystem>();
  for (const c of commandsOf(command)) for (const [eco, re] of INSTALLS) if (re.test(c)) out.add(eco);
  return [...out];
}

export const installCommand = (command: string): boolean => installEcosystems(command).length > 0;

const MANIFESTS: [Ecosystem, RegExp][] = [
  [
    'node',
    /^(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|bun\.lockb?)$/i,
  ],
  [
    'python',
    /^(?:requirements[\w.-]*\.txt|pyproject\.toml|uv\.lock|poetry\.lock|Pipfile(?:\.lock)?|setup\.py|setup\.cfg)$/i,
  ],
  ['cargo', /^(?:Cargo\.toml|Cargo\.lock)$/i],
  ['go', /^(?:go\.mod|go\.sum|go\.work)$/i],
];

/** The ecosystem a file name belongs to as a manifest or lockfile, or null. */
export function manifestEcosystem(path: string): Ecosystem | null {
  const name = path.replace(/\\/g, '/').split('/').pop() ?? '';
  return MANIFESTS.find(([, re]) => re.test(name))?.[0] ?? null;
}

/**
 * What a call changes about dependencies, read from its action and resource: a shell command that installs, or a
 * write to a manifest or lockfile inside the run's own folder (or anywhere that is not the project folder).
 */
export function dependencyChange(
  call: { action: string; resource: string },
  where?: { folder: string; project: string },
): DependencyChange | null {
  if (call.action === 'shell.exec' && call.resource.startsWith('shell:')) {
    const ecosystems = installEcosystems(call.resource.slice('shell:'.length));
    return ecosystems.length ? { kind: 'install', ecosystems } : null;
  }
  if (call.action === 'fs.write' && call.resource.startsWith('fs:')) {
    const path = call.resource.slice('fs:'.length);
    const eco = manifestEcosystem(path);
    if (!eco) return null;
    if (where) {
      const p = fold(path);
      const project = fold(where.project);
      const own = fold(where.folder);
      // A manifest in the project folder itself is the project's: it does not change this run's folder.
      if ((p === project || p.startsWith(`${project}/`)) && !(p === own || p.startsWith(`${own}/`)))
        return null;
    }
    return { kind: 'manifest', ecosystems: [eco] };
  }
  return null;
}

/** Is the folder small enough to copy (the same caps as a copy of a project)? */
async function fits(dir: string): Promise<boolean> {
  let files = 0;
  let bytes = 0;
  const walk = async (d: string): Promise<boolean> => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (!(await walk(p))) return false;
      } else if (e.isFile() || e.isSymbolicLink()) {
        files += 1;
        if (e.isFile()) bytes += (await stat(p)).size;
        if (files > SNAPSHOT_MAX_FILES || bytes > SNAPSHOT_MAX_BYTES) return false;
      }
    }
    return true;
  };
  return walk(dir).catch(() => false);
}

/**
 * Make the run's linked dependency folders of these ecosystems its own. Returns a line for each folder done, for the
 * card. A link that is already a real folder, or gone, is left as it is. Never follows a link when removing it.
 */
export async function unshare(rec: WorktreeRecord, change: DependencyChange): Promise<string[]> {
  const wanted = new Set(change.ecosystems.flatMap((e) => DEPENDENCY_FOLDERS[e]));
  const said: string[] = [];
  for (const link of rec.links) {
    const name = basename(link);
    if (!wanted.has(name)) continue;
    const here = await lstat(link).catch(() => null);
    if (!here?.isSymbolicLink()) continue;
    const target = await realpath(link).catch(() => null);
    await unlink(link);
    let copied = false;
    if (change.kind === 'manifest' && target && (await fits(target))) {
      try {
        await cp(target, link, { recursive: true, dereference: false, verbatimSymlinks: true });
        copied = true;
      } catch {
        await rm(link, { recursive: true, force: true, maxRetries: 3 });
      }
    }
    if (!copied) await mkdir(link, { recursive: true });
    said.push(
      copied
        ? `${name} is now this run's own, copied from the project's, so installing here does not change the shared one.`
        : `${name} is now this run's own and empty, so the install fills it and the shared one stays as it was.`,
    );
  }
  return said;
}
