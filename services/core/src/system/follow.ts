/**
 * ------------------------------------------------------------------
 *  Title    |  Follow a checkout: the setting
 *  Ref      |  ROADMAP BA1 · contracts/follow.ts · docs/desktop.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The desktop app can run a local nvx_ancile checkout's
 *           |  build instead of its bundled code. The Cockpit has no
 *           |  native access and the shell starts before Core, so the
 *           |  setting travels as a file in the data folder: Core
 *           |  writes it here, the shell reads it at its next start.
 *  How      |  GET /system/desktop/follow answers the setting and what
 *           |  the shell reported at its last start (follow-status.json:
 *           |  which branch and commit run, what was rebuilt, what
 *           |  failed). PUT saves it: a folder is accepted only when it
 *           |  is a git checkout of nvx_ancile (the root package.json
 *           |  is named nvx-ancile, services/core is inside it, and so
 *           |  is .git), so a mistake is told now and not at the next
 *           |  start. The shell checks the same things again, because
 *           |  it never trusts the file. Nothing here starts, stops or
 *           |  rebuilds anything: that is the shell's, asked with the
 *           |  desktop command `follow.restart`.
 *  Note     |  Only the desktop app can follow a checkout: elsewhere
 *           |  PUT is refused. The folder is never run, listed or read
 *           |  beyond those three files.
 * ------------------------------------------------------------------
 */

import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AncileError,
  FOLLOW_CONFIG_FILE,
  FOLLOW_REFUSALS,
  FOLLOW_ROOT_NAME,
  FOLLOW_STATUS_FILE,
  FollowConfig,
  FollowPatch,
  type FollowRefusal,
  type FollowState,
  FollowStatus,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';

/** Core's own package, which must sit at services/core (the shell checks the same). */
const CORE_PACKAGE = '@nvx/ancile-core';

/**
 * A full path, as the shell reads one: a drive and a slash, or a share, on Windows; a leading slash elsewhere.
 * (Node would call `\x` absolute on Windows; Rust does not, and the shell has the last word.)
 */
export function isFullPath(p: string, platform: string = process.platform): boolean {
  return platform === 'win32' ? /^(?:[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(p) : p.startsWith('/');
}

const packageName = async (file: string): Promise<string | null> => {
  try {
    const name = (JSON.parse(await readFile(file, 'utf8')) as { name?: unknown }).name;
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
};

export type Checkout = { ok: true; root: string } | { ok: false; reason: FollowRefusal };

/** Is `raw` the full path of a git checkout of nvx_ancile? The same questions, in the same order, as follow.rs. */
export async function checkCheckout(raw: string, platform: string = process.platform): Promise<Checkout> {
  const path = raw.trim();
  const no = (reason: FollowRefusal): Checkout => ({ ok: false, reason });
  if (!path) return no('empty');
  if (!isFullPath(path, platform) || path.split(/[\\/]+/).includes('..')) return no('not_absolute');
  const meta = await stat(path).catch(() => null);
  if (!meta) return no('missing');
  if (!meta.isDirectory()) return no('not_a_folder');
  if (
    (await packageName(join(path, 'package.json'))) !== FOLLOW_ROOT_NAME ||
    (await packageName(join(path, 'services', 'core', 'package.json'))) !== CORE_PACKAGE
  )
    return no('not_nvx_ancile');
  // A folder, or the file a git worktree has.
  if (!(await stat(join(path, '.git')).catch(() => null))) return no('not_git');
  return { ok: true, root: path };
}

const OFF: FollowConfig = { enabled: false, path: '' };

/** A damaged or missing file is "off", as the shell reads it. */
export async function readFollowConfig(dataDir: string): Promise<FollowConfig> {
  try {
    const parsed = FollowConfig.safeParse(
      JSON.parse(await readFile(join(dataDir, FOLLOW_CONFIG_FILE), 'utf8')),
    );
    return parsed.success ? parsed.data : OFF;
  } catch {
    return OFF;
  }
}

/** What the shell said at its last start; null before it has said, or when the file is damaged. */
export async function readFollowStatus(dataDir: string): Promise<FollowStatus | null> {
  try {
    const parsed = FollowStatus.safeParse(
      JSON.parse(await readFile(join(dataDir, FOLLOW_STATUS_FILE), 'utf8')),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The shell may read the file at any moment: write beside it, then rename. */
export async function writeFollowConfig(dataDir: string, config: FollowConfig): Promise<void> {
  const file = join(dataDir, FOLLOW_CONFIG_FILE);
  await mkdir(dataDir, { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(config), 'utf8');
  await rename(`${file}.tmp`, file);
}

const refused = (reason: FollowRefusal) =>
  new AncileError({
    code: 'desktop.follow_folder_refused',
    title: FOLLOW_REFUSALS[reason].title,
    hint: FOLLOW_REFUSALS[reason].hint,
    status: 422,
    errorClass: 'permanent',
    context: { reason },
  });

export function followRoutes(opts: { dataDir: string; desktop: boolean }) {
  const r = new Hono<AppEnv>();
  const state = async (): Promise<FollowState> => ({
    ...(await readFollowConfig(opts.dataDir)),
    status: await readFollowStatus(opts.dataDir),
  });

  r.get('/system/desktop/follow', async (c) => {
    c.header('cache-control', 'no-store');
    return c.json(await state());
  });

  r.put('/system/desktop/follow', async (c) => {
    if (!opts.desktop)
      throw new AncileError({
        code: 'desktop.follow_unavailable',
        title: 'Following a checkout is only in the desktop app',
        hint: 'A source checkout already runs its own code with pnpm start. Open the installed NVX Ancile app to follow one.',
        status: 422,
        errorClass: 'permanent',
      });
    const patch = await body(c, FollowPatch);
    const now = await readFollowConfig(opts.dataDir);
    const next: FollowConfig = {
      enabled: patch.enabled ?? now.enabled,
      path: (patch.path ?? now.path).trim(),
    };
    // Turning it on needs a real checkout, and so does any folder that is saved. Only a cleared folder with the
    // setting off is allowed to be nothing.
    // 29 Nov: a switch-off alone is never refused, so a followed folder that was moved or deleted cannot hold it on.
    if (next.enabled || (patch.path !== undefined && next.path)) {
      const found = await checkCheckout(next.path);
      if (!found.ok) throw refused(found.reason);
    }
    try {
      await writeFollowConfig(opts.dataDir, next);
    } catch (cause) {
      throw new AncileError({
        code: 'desktop.follow_not_saved',
        title: 'The setting could not be saved',
        hint: 'Check that NVX Ancile’s data folder can be written to, then try again.',
        status: 500,
        retryable: true,
        errorClass: 'transient',
        cause,
      });
    }
    return c.json(await state());
  });
  return r;
}
