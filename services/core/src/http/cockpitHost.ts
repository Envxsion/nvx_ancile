/**
 * ------------------------------------------------------------------
 *  Title    |  The Cockpit's own host name, made once per install
 *  Ref      |  DESIGN.md §4.1, §5.8 · docs/api.md (The Cockpit's address)
 *           |  · packages/contracts/src/cockpit-host.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Cookies are scoped by host name, not by port. A browser
 *           |  paired on `localhost:7701` would send its session to
 *           |  every other app the person opens on `localhost` (a page
 *           |  an agent built, on another port), and that app could
 *           |  replay it. The Cockpit is served, and its session is set,
 *           |  on `<label>.ancile.localhost` instead: a name no other
 *           |  app on this computer has any reason to use.
 *  How      |  The label is 16 random characters from a 32-letter
 *           |  alphabet (80 bits), made the first time Core starts on a
 *           |  data folder and kept in `cockpit-host` there. Two starters
 *           |  racing (Core, the launcher, the desktop app) end with the
 *           |  same label: the file is written whole under a temporary
 *           |  name and linked into place, which never replaces one
 *           |  that is already there. A file that is not a label is
 *           |  replaced.
 *  Note     |  Not a secret (the data folder is the person's own, and a
 *           |  web page cannot read it), so it may be logged. Deleting
 *           |  the file gives the install a new name; every browser then
 *           |  pairs again, once.
 * ------------------------------------------------------------------
 */

import { randomBytes } from 'node:crypto';
import { link, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { COCKPIT_HOST_FILE, cockpitHostName, parseCockpitLabel } from '@nvx/contracts';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/** 80 random bits as 16 characters of a 32-letter alphabet (every 5 bits is one character). */
export function newCockpitLabel(bytes: Buffer = randomBytes(10)): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return out;
}

export interface CockpitHost {
  label: string;
  /** `<label>.ancile.localhost`, without a port. */
  host: string;
  path: string;
  /** Made by this call (the first start on this data folder), not read. */
  created: boolean;
}

export const cockpitHostPath = (dataDir: string) => join(dataDir, COCKPIT_HOST_FILE);

async function readLabel(path: string): Promise<string | null> {
  try {
    return parseCockpitLabel(await readFile(path, 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/** The Cockpit's label for this data folder: read it, or make it. */
export async function ensureCockpitHost(
  dataDir: string,
  fresh: () => string = newCockpitLabel,
): Promise<CockpitHost> {
  const path = cockpitHostPath(dataDir);
  await mkdir(dataDir, { recursive: true });
  const existing = await readLabel(path);
  const done = (label: string, created: boolean): CockpitHost => ({
    label,
    host: cockpitHostName(label),
    path,
    created,
  });
  if (existing) return done(existing, false);
  const label = fresh();
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, `${label}\n`, { mode: 0o600, flag: 'wx' });
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        await link(tmp, path);
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
          // No hard links here (some file systems): a rename is the next best atomic step.
          await rename(tmp, path);
          break;
        }
        const theirs = await readLabel(path);
        if (theirs) return done(theirs, false);
        // Something is there that is not a label: clear it away and try again.
        if (attempt >= 3) {
          await rename(tmp, path);
          break;
        }
        await unlink(path).catch(() => undefined);
      }
    }
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
  return done(label, true);
}
