/**
 * ------------------------------------------------------------------
 *  Title    |  Reach: the folders that are never linked
 *  Ref      |  RP2b item 6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Whatever the person says and whichever tier is on, some
 *           |  folders are not linked to a notebook: the home folder
 *           |  and anything above it, system folders, key and
 *           |  credential folders (and any folder that holds one, which
 *           |  is a home folder by another name), NVX Ancile's own
 *           |  data and config, and Downloads (a file is brought in,
 *           |  nothing works inside it).
 *  How      |  `refusal` names the first reason a path is refused, or
 *           |  null. It compares by whole folder names with
 *           |  files/pathrules (a drive's letter case never gets a
 *           |  path past it) and follows links first, so a link named
 *           |  like an ordinary folder is judged by where it leads.
 *  Note     |  Pure but for the disk checks it is given (`holds`,
 *           |  `real`), so a test uses a temp folder and fakes the
 *           |  rest. The list only ever grows.
 * ------------------------------------------------------------------
 */

import { existsSync, realpathSync } from 'node:fs';
import { join, parse, resolve } from 'node:path';
import { isCoveredPath, isSamePath } from '../files/pathrules';

export type Refusal = 'root' | 'home' | 'system' | 'credentials' | 'own_data' | 'downloads' | 'excluded';

/** Folders under home that hold keys, tokens or a sign-in. */
export const CREDENTIAL_FOLDERS = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.azure',
  '.kube',
  '.docker',
  '.config/gcloud',
  '.gcloud',
  '.password-store',
  '.claude',
  '.pki',
  '.terraform.d',
  '.vault-token',
  '.oci',
  '.op',
  '.local/share/keyrings',
  '.mozilla',
  'AppData/Roaming/Microsoft/Credentials',
  'AppData/Local/Microsoft/Credentials',
  'AppData/Roaming/Microsoft/Protect',
  'Library/Keychains',
] as const;

const WINDOWS_SYSTEM = [
  'Windows',
  'Program Files',
  'Program Files (x86)',
  'ProgramData',
  'System Volume Information',
  '$Recycle.Bin',
  'Recovery',
];
const POSIX_SYSTEM = [
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/lib',
  '/lib32',
  '/lib64',
  '/libx32',
  '/proc',
  '/root',
  '/run',
  '/sbin',
  '/sys',
  '/usr',
  '/System',
  '/Library',
  '/private/etc',
  '/private/var/db',
  '/Volumes/Macintosh HD/System',
];

/** The names a folder holds that make it a home folder, whatever it is called. */
const HOME_MARKERS = ['.ssh', '.gnupg', '.aws', '.kube', '.azure'];

export interface SafetyEnv {
  home: string;
  dataDir: string;
  /** Where Downloads is; absent: not checked. */
  downloads?: string;
  /** More system folders (a test's, or the platform's own). */
  systemDirs?: string[];
  platform?: NodeJS.Platform;
  /** Does this folder hold a child of this name? */
  holds?: (folder: string, name: string) => boolean;
  /** The real path (links followed); the path itself when it does not exist. */
  real?: (path: string) => string;
}

const realOf = (p: string): string => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};

/** The system folders of this platform, on every drive Windows names in `drives`. */
export function systemFolders(
  platform: NodeJS.Platform,
  extra: string[] = [],
  drives: string[] = ['C:'],
): string[] {
  const own =
    platform === 'win32' ? drives.flatMap((d) => WINDOWS_SYSTEM.map((n) => `${d}\\${n}`)) : POSIX_SYSTEM;
  return [...own, ...extra];
}

/** Why this path is never linked, or null when it may be (the other checks of a link still apply). */
export function refusal(path: string, env: SafetyEnv): Refusal | null {
  const platform = env.platform ?? process.platform;
  const real = env.real ?? realOf;
  const holds = env.holds ?? ((f: string, n: string) => existsSync(join(f, n)));
  const p = real(resolve(path));
  const covers = (child: string) => isCoveredPath(real(child), p, platform, 'unknown');
  const inside = (root: string) => isCoveredPath(p, real(root), platform, 'unknown');

  // A drive root, a share root or "/" (parse gives the root of whatever path form it was given).
  const root = parse(p).root;
  if (root && isSamePath(root, p, platform, 'unknown')) return 'root';

  // The home folder and everything above it: linking it would link everything below.
  if (covers(env.home)) return 'home';

  if (env.downloads && (inside(env.downloads) || covers(env.downloads))) return 'downloads';

  for (const d of systemFolders(platform, env.systemDirs ?? [], [root.slice(0, 2) || 'C:']))
    if (inside(d)) return 'system';

  // Keys, tokens and sign-ins: the folders themselves, anything inside, and anything that holds one.
  for (const c of CREDENTIAL_FOLDERS) {
    const folder = join(env.home, ...c.split('/'));
    if (inside(folder) || covers(folder)) return 'credentials';
  }
  if (HOME_MARKERS.some((m) => holds(p, m))) return 'credentials';
  // A folder named like a credential store anywhere (a copied key folder, a backup of one).
  if (/(^|[\\/])\.(ssh|gnupg|aws|kube|azure)([\\/]|$)/i.test(p)) return 'credentials';

  // NVX Ancile's own data and config, and any folder that holds them.
  if (inside(env.dataDir) || covers(env.dataDir)) return 'own_data';
  return null;
}
