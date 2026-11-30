/**
 * ------------------------------------------------------------------
 *  Title    |  Editor roots
 *  Ref      |  packages/contracts/src/files.ts · docs/api.md (Files)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The folders the code editor may reach, and where a path
 *           |  asked for actually lands: the workspace (labs inside
 *           |  it), registered repositories, Claude Code project
 *           |  folders and notebooks' project folders. Nothing else on
 *           |  the machine.
 *  How      |  Every root and every path is resolved with realpath
 *           |  (the nearest existing parent for a file not made yet),
 *           |  so a symlink inside a root that points out of it lands
 *           |  outside, and is refused. The most specific root wins.
 *           |  "/workspace/…" is the workspace as models see it.
 *  Note     |  A path is compared with a root the way the disk does
 *           |  (files/pathrules.ts): no case on Windows and on any
 *           |  macOS or Linux volume that ignores it (each root's
 *           |  volume is probed), exact on the rest, NFC on Windows
 *           |  and macOS.
 * ------------------------------------------------------------------
 */

import { realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import type { FileRootKind } from '@nvx/contracts';
import type { FsProbe } from '../permissions/normalize';
import {
  type CaseMode,
  type CaseProbe,
  caseModeOf,
  defaultCaseMode,
  isInsidePath,
  partsBelow,
} from './pathrules';

export interface FileRoot {
  kind: FileRootKind;
  /** Real, absolute, native path. */
  path: string;
  label: string;
}

export interface RootSource {
  roots(): Promise<FileRoot[]>;
}

export interface RootDeps {
  workspace: { dir: string; root: string };
  repos?: () => Promise<{ name: string; root: string }[]>;
  claudeProjects?: () => Promise<{ cwd: string }[]>;
  /**
   * Notebooks' project folders (notebooks/folder.ts): only those usable now, already narrowed to
   * what each notebook's scope allows. A folder that is gone is simply absent.
   */
  projectFolders?: () => Promise<{ path: string; label: string }[]>;
  platform?: NodeJS.Platform;
}

async function real(p: string): Promise<string | null> {
  try {
    return await realpath(p);
  } catch {
    return null;
  }
}

/** realpath, or the realpath of the nearest existing parent with the rest appended. */
export async function realOrNearest(p: string): Promise<string> {
  const r = await real(p);
  if (r) return r;
  const parent = dirname(p);
  if (parent === p) return p;
  return join(await realOrNearest(parent), basename(p));
}

export function rootSource(deps: RootDeps): RootSource {
  return {
    async roots() {
      const out: FileRoot[] = [];
      const ws = await real(deps.workspace.dir);
      if (ws) out.push({ kind: 'workspace', path: ws, label: 'Workspace' });
      for (const r of (await deps.repos?.().catch(() => [])) ?? []) {
        const p = await real(r.root);
        if (p) out.push({ kind: 'repo', path: p, label: r.name });
      }
      for (const c of (await deps.claudeProjects?.().catch(() => [])) ?? []) {
        const p = await real(c.cwd);
        if (p) out.push({ kind: 'claude_code', path: p, label: basename(p) || p });
      }
      for (const f of (await deps.projectFolders?.().catch(() => [])) ?? []) {
        const p = await real(f.path);
        if (p) out.push({ kind: 'project', path: p, label: f.label });
      }
      return out;
    },
  };
}

/**
 * Is `child` the folder `root` or inside it (whole segments only), compared the way the disk does?
 * `mode` is how the root's volume treats case; it defaults to the platform's.
 */
export function within(
  child: string,
  root: string,
  platform: NodeJS.Platform = process.platform,
  mode?: CaseMode,
): boolean {
  return isInsidePath(child, root, platform, mode);
}

/** "/C:/a/b" (a posix-form Windows path, as resources write it) → "C:/a/b". */
function nativeForm(p: string): string {
  return /^\/[a-zA-Z]:[\\/]/.test(p) ? p.slice(1) : p;
}

export interface Located {
  root: FileRoot;
  /** Real native path of the file (it may not exist yet). */
  path: string;
  /** How the root's volume treats letter case. */
  mode: CaseMode;
}

/**
 * Where an asked-for path lands, or null when it is outside every root.
 * Relative paths and "/workspace/…" are inside the workspace.
 */
export async function locate(
  asked: string,
  roots: FileRoot[],
  workspace: { dir: string; root: string },
  platform: NodeJS.Platform = process.platform,
  caseProbe?: CaseProbe,
): Promise<Located | null> {
  const raw = asked.trim();
  if (!raw || raw.includes('\0')) return null;
  const slashed = raw.replace(/\\/g, '/');
  let target: string;
  if (slashed === workspace.root || slashed.startsWith(`${workspace.root}/`)) {
    const rest = slashed.slice(workspace.root.length).replace(/^\/+/, '');
    target = rest ? join(workspace.dir, ...rest.split('/')) : workspace.dir;
  } else {
    const native = nativeForm(raw);
    target = isAbsolute(native) ? resolve(native) : resolve(workspace.dir, native);
  }
  const resolved = await realOrNearest(target);
  const modes = await Promise.all(roots.map((r) => caseModeOf(r.path, platform, caseProbe)));
  let best: Located | null = null;
  for (const [i, r] of roots.entries()) {
    const mode = modes[i] ?? defaultCaseMode(platform);
    if (within(resolved, r.path, platform, mode) && (!best || r.path.length > best.root.path.length))
      best = { root: r, path: resolved, mode };
  }
  return best;
}

/** The workspace path as models and grants see it: /workspace/… */
export function virtualPath(
  path: string,
  root: FileRoot,
  workspaceRoot: string,
  platform: NodeJS.Platform = process.platform,
  mode?: CaseMode,
): string {
  const below = partsBelow(path, root.path, platform, mode);
  if (!below) {
    // Not under the root: never the workspace itself, so the gate sees an outside path.
    const posixForm = path.replace(/\\/g, '/');
    return posixForm.startsWith('/') ? posixForm : `/${posixForm}`;
  }
  const rel = below.join('/');
  return rel ? `${workspaceRoot}/${rel}` : workspaceRoot;
}

/** realpath for a gate over posix-form real paths ("/C:/a/b"). */
export function nativeProbe(): FsProbe {
  return {
    realpath: async (p: string) => {
      const r = (await realpath(nativeForm(p))).replace(/\\/g, '/');
      return r.startsWith('/') ? r : `/${r}`;
    },
  };
}
