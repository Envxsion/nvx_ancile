/**
 * ------------------------------------------------------------------
 *  Title    |  Built-in file tools
 *  Ref      |  DESIGN.md §5.2, config/tools.yaml (fs.*)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read, list, write and delete files in the workspace:
 *           |  the smallest tool set that exercises every permission
 *           |  tier (read is AUTO, write is GATED, delete is CRITICAL).
 *  How      |  Models see one virtual root, /workspace, whatever the
 *           |  host. Workspace maps it to a real directory both ways:
 *           |  the permission check runs on the virtual path after
 *           |  symlinks are resolved on the real disk (fsProbe), and
 *           |  execution happens only after that check passed.
 *           |  At execution every read, write and delete is confined
 *           |  again on the real path (files/confine.ts, SC1): a link,
 *           |  junction or ".." that leaves the roots allowed for this
 *           |  notebook is refused with fs.path_escape, and a write
 *           |  opens without following a link and re-checks.
 *  Note     |  Paths may be given relative ("notes/a.md") or absolute
 *           |  ("/workspace/notes/a.md"); anything else is outside.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, join, posix, relative, resolve, sep } from 'node:path';
import { confinedRemove, confinedWrite, confineRead, isInside, pathEscape } from '../../files/confine';
import { knownCaseMode } from '../../files/pathrules';
import type { FsProbe } from '../../permissions/normalize';
import type { ToolScope, ToolSpec } from '../registry';

const MAX_READ_BYTES = 256 * 1024;

export class Workspace {
  constructor(
    /** Real directory on this machine. */
    readonly dir: string,
    /** The path models and permissions see. */
    readonly root = '/workspace',
    /**
     * The real folders an agent in this scope may use. Defaults to the whole
     * workspace; a notebook's scope can narrow it. Never wider than `dir`.
     */
    readonly rootsFor: (scope?: ToolScope) => string[] = () => [dir],
  ) {}

  /** Model-supplied path → absolute virtual path (not yet checked). */
  virtual(p: unknown): string {
    const raw = typeof p === 'string' && p.trim() ? p.trim().replace(/\\/g, '/') : '.';
    if (raw.startsWith('/')) return raw;
    return posix.join(this.root, raw);
  }

  /** Virtual path → real path, or null when it is not under the root. */
  real(virtual: string): string | null {
    const v = posix.normalize(virtual);
    if (v !== this.root && !v.startsWith(`${this.root}/`)) return null;
    const rest = v.slice(this.root.length).replace(/^\//, '');
    return rest ? join(this.dir, ...rest.split('/')) : this.dir;
  }

  /** Real path → virtual path when inside, or a posix form of the real path when not. */
  toVirtual(realPath: string, realRoot: string): string {
    const rel = relative(realRoot, realPath);
    if (rel === '') return this.root;
    if (!rel.startsWith('..') && !/^[a-zA-Z]:/.test(rel)) return posix.join(this.root, ...rel.split(sep));
    const p = realPath.replace(/\\/g, '/');
    return p.startsWith('/') ? p : `/${p}`;
  }

  /** realpath() for the permission engine, over virtual paths. */
  probe(): FsProbe {
    return {
      realpath: async (virtual: string) => {
        const r = this.real(virtual);
        if (r === null) return outsideReal(virtual); // outside the workspace: a project folder's real path
        const [resolved, root] = await Promise.all([realpath(r), realpath(this.dir)]);
        return this.toVirtual(resolved, root);
      },
    };
  }

  async ensure(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
  }
}

/**
 * A real path outside the workspace (a notebook's project folder), resolved the way the disk does: through
 * links, to the nearest folder that exists. So the gate decides on where a file really is, not on how it was
 * spelt. On Windows only a drive path is read this way; anything else is left as written.
 */
async function outsideReal(virtual: string): Promise<string> {
  if (process.platform === 'win32' && !/^\/[a-zA-Z]:\//.test(virtual)) return virtual;
  const walk = async (native: string): Promise<string> => {
    try {
      return await realpath(native);
    } catch {
      const parent = resolve(native, '..');
      if (parent === native) return native;
      return join(await walk(parent), basename(native));
    }
  };
  const real = await walk(resolve(nativeOf(virtual)));
  return posixAbs(real);
}

const pathArg = {
  type: 'string',
  description: 'Path inside /workspace, relative ("notes/a.md") or absolute ("/workspace/notes/a.md").',
};

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/** A real native path in the posix form resources use ("C:\a\b" -> "/C:/a/b"). */
const posixAbs = (p: string): string => {
  const s = p.split('\\').join('/');
  return s.startsWith('/') ? s : `/${s}`;
};
/** "/C:/a/b" (a posix-form Windows path) -> "C:/a/b"; anything else unchanged. */
const nativeOf = (v: string): string => (/^\/[a-zA-Z]:\//.test(v) ? v.slice(1) : v);

/** The drive letter of a project folder given as "C:\a" or "/C:/a" (the working drive when it has none). */
const driveOf = (dir: string): string =>
  /^\/?([a-zA-Z]):/.exec(dir.split('\\').join('/'))?.[1]?.toUpperCase() ??
  /^([a-zA-Z]):/.exec(process.cwd())?.[1]?.toUpperCase() ??
  'C';

/**
 * The path as the model and the gate see it. In a notebook with a project folder (scope.project) a relative
 * path starts in that folder and an absolute one is a real path ("/workspace/..." still means the shared
 * workspace); with none, as before. ".." is folded away here, so a path that leaves the folder is the path
 * outside it, which the gate decides on and execution refuses (files/confine.ts).
 */
export function virtualOf(
  ws: Workspace,
  p: unknown,
  scope?: ToolScope,
  platform: NodeJS.Platform = process.platform,
): string {
  const dir = scope?.project?.dir;
  if (!dir) return ws.virtual(p);
  const raw = typeof p === 'string' && p.trim() ? p.trim().split('\\').join('/') : '.';
  if (raw === ws.root || raw.startsWith(`${ws.root}/`)) return posix.normalize(raw);
  if (raw.startsWith('/') || /^[a-zA-Z]:\//.test(raw)) {
    // QF15e: on Windows a path with no drive ("/Users/me/proj/secrets/x") is read from the current drive when the
    // file is opened, but would be judged here as "fs:/Users/...", where a rule written for "/C:/Users/..."
    // misses it. Give it the drive form, the project folder's drive, so the gate sees what the disk sees.
    const abs = posix.normalize(posixAbs(raw));
    if (platform === 'win32' && !/^\/[a-zA-Z]:(\/|$)/.test(abs)) return `/${driveOf(dir)}:${abs}`;
    return abs;
  }
  return posix.join(posixAbs(dir), raw);
}

/** The real path behind a virtual one, or null when it is not under the workspace root (and no project folder). */
function realOf(ws: Workspace, virtual: string, scope?: ToolScope): string | null {
  const inWorkspace = ws.real(virtual);
  if (inWorkspace !== null || !scope?.project) return inWorkspace;
  return resolve(nativeOf(posix.normalize(virtual)));
}

function needIn(ws: Workspace, args: unknown, scope?: ToolScope): string {
  const real = realOf(ws, virtualOf(ws, (args as { path?: unknown })?.path, scope), scope);
  if (real === null) throw pathEscape('That path is outside the workspace.');
  return real;
}

/** Roots for this call, kept inside the workspace whatever a scope says; a project folder's own roots are added. */
function rootsOf(ws: Workspace, scope?: ToolScope): string[] {
  // These roots are what the call is let into, so other capitals only count as the workspace once its volume is known to ignore case.
  const dir = resolve(ws.dir);
  const mode = knownCaseMode(dir);
  const inside = ws.rootsFor(scope).filter((r) => isInside(resolve(r), dir, process.platform, mode));
  return [...inside, ...(scope?.project?.roots ?? [])];
}

export function fsTools(ws: Workspace): ToolSpec[] {
  const resource = (args: unknown, scope?: ToolScope) =>
    `fs:${virtualOf(ws, (args as { path?: unknown })?.path, scope)}`;
  return [
    {
      name: 'fs_read',
      description: 'Read a text file from the workspace.',
      inputSchema: {
        type: 'object',
        properties: { path: pathArg },
        required: ['path'],
        additionalProperties: false,
      },
      action: 'fs.read',
      tier: 'auto',
      destructive: false,
      readOnly: true,
      source: { kind: 'builtin' },
      resource,
      async execute(args, ctx) {
        const file = (await confineRead(needIn(ws, args, ctx.scope), rootsOf(ws, ctx.scope))).path;
        const info = await stat(file);
        if (info.isDirectory()) throw new Error('That is a folder; use fs_list.');
        const buf = await readFile(file);
        const truncated = buf.length > MAX_READ_BYTES;
        return {
          path: virtualOf(ws, (args as { path: string }).path, ctx.scope),
          bytes: buf.length,
          truncated,
          content: buf.subarray(0, MAX_READ_BYTES).toString('utf8'),
        };
      },
    },
    {
      name: 'fs_list',
      description: 'List the files and folders in a workspace folder.',
      inputSchema: {
        type: 'object',
        properties: { path: { ...pathArg, description: 'Folder to list; defaults to the workspace root.' } },
        additionalProperties: false,
      },
      action: 'fs.list',
      tier: 'auto',
      destructive: false,
      readOnly: true,
      source: { kind: 'builtin' },
      resource,
      async execute(args, ctx) {
        const dir = (await confineRead(needIn(ws, args, ctx.scope), rootsOf(ws, ctx.scope))).path;
        const entries = await readdir(dir, { withFileTypes: true });
        return {
          path: virtualOf(ws, (args as { path?: string })?.path, ctx.scope),
          entries: entries
            .slice(0, 500)
            .map((e) => ({ name: e.name, kind: e.isDirectory() ? 'folder' : 'file' })),
        };
      },
    },
    {
      name: 'fs_write',
      description: 'Create or overwrite a text file in the workspace. Folders are created as needed.',
      inputSchema: {
        type: 'object',
        properties: {
          path: pathArg,
          content: { type: 'string', description: 'The whole new content of the file.' },
        },
        required: ['path', 'content'],
        additionalProperties: false,
      },
      action: 'fs.write',
      tier: 'gated',
      destructive: false,
      // RF1c: the whole new content, so writing it twice leaves the file as writing it once did.
      idempotent: true,
      // QF14: a re-run after a crash overwrites only a file nobody has edited since the first try.
      stateGuard(args, scope) {
        const content = String((args as { content?: unknown }).content ?? '');
        const target = sha256(content);
        const current = async () => {
          try {
            const file = (await confineRead(needIn(ws, args, scope), rootsOf(ws, scope))).path;
            return sha256(await readFile(file));
          } catch (e) {
            return (e as { code?: string }).code === 'ENOENT' ? 'absent' : 'unreadable';
          }
        };
        return {
          snapshot: current,
          unchanged: async (recorded) => (await current()) === recorded,
          alreadyDone: async () =>
            (await current()) === target
              ? {
                  path: virtualOf(ws, (args as { path: string }).path, scope),
                  bytes: Buffer.byteLength(content),
                }
              : undefined,
        };
      },
      source: { kind: 'builtin' },
      resource,
      async execute(args, ctx) {
        const file = needIn(ws, args, ctx.scope);
        const content = String((args as { content?: unknown }).content ?? '');
        await confinedWrite(file, rootsOf(ws, ctx.scope), content, { mkdirp: true });
        return {
          path: virtualOf(ws, (args as { path: string }).path, ctx.scope),
          bytes: Buffer.byteLength(content),
        };
      },
    },
    {
      name: 'fs_delete',
      description: 'Delete a file or an empty folder from the workspace.',
      inputSchema: {
        type: 'object',
        properties: { path: pathArg },
        required: ['path'],
        additionalProperties: false,
      },
      action: 'fs.delete',
      tier: 'critical',
      destructive: true,
      source: { kind: 'builtin' },
      resource,
      async execute(args, ctx) {
        const file = needIn(ws, args, ctx.scope);
        if (file === ws.dir) throw new Error('The workspace root cannot be deleted.');
        await confinedRemove(file, rootsOf(ws, ctx.scope));
        return { path: virtualOf(ws, (args as { path: string }).path, ctx.scope), deleted: true };
      },
    },
  ];
}
