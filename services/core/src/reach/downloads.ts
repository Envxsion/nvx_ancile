/**
 * ------------------------------------------------------------------
 *  Title    |  Reach: "the file I just downloaded"
 *  Ref      |  RP2b item 7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When the person talks about a file they just
 *           |  downloaded, NVX Ancile offers to bring it in. Downloads
 *           |  is read once, only after they agree, and the file is
 *           |  copied into the notebook; nothing ever works inside
 *           |  Downloads, and Downloads is never linked.
 *  How      |  `findDownloads` lists the newest plain files at the top
 *           |  of Downloads (names, sizes and times, never content),
 *           |  and reads nothing at all until `agreed` is true.
 *           |  `bringIn` takes one file by its plain name, refuses a
 *           |  link, a folder or a name with a path in it, never
 *           |  overwrites (a second copy gets a number), and tells the
 *           |  taint ledger the copy came from outside.
 *  Note     |  The copy is the person's own click, not a tool call.
 *           |  A file that was still downloading (.crdownload, .part,
 *           |  .tmp) is not offered.
 * ------------------------------------------------------------------
 */

import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises';
import { extname, join, parse } from 'node:path';
import type { DownloadCandidate, FindDownloadResponse } from '@nvx/contracts';
import { reachErrors } from './errors';

const PARTIAL = /\.(crdownload|part|partial|tmp|download|opdownload)$/i;
const MAX_BYTES = 512 * 1024 * 1024;
const MAX_LISTED = 5;

export interface DownloadsDeps {
  dir: () => string;
  /** The copy came from outside the computer: tell the taint ledger (permissions/outsideFiles.ts). */
  markOutside?: (copyPath: string) => Promise<void>;
  now?: () => number;
}

/** Look in Downloads, once, after the person agreed. Before that nothing is read. */
export async function findDownloads(
  d: DownloadsDeps,
  a: { agreed: boolean; hint?: string },
): Promise<FindDownloadResponse> {
  if (!a.agreed) return { looked: false, candidates: [] };
  const dir = d.dir();
  const names = await readdir(dir).catch(() => [] as string[]);
  const hint = a.hint?.trim().toLowerCase();
  const rows: (DownloadCandidate & { at: number })[] = [];
  for (const name of names) {
    if (PARTIAL.test(name) || name.startsWith('.') || (hint && !name.toLowerCase().includes(hint))) continue;
    const st = await lstat(join(dir, name)).catch(() => null);
    if (!st?.isFile() || st.isSymbolicLink()) continue;
    rows.push({ name, size: st.size, modified_at: st.mtime.toISOString(), at: st.mtimeMs });
  }
  rows.sort((x, y) => y.at - x.at);
  return { looked: true, candidates: rows.slice(0, MAX_LISTED).map(({ at: _at, ...c }) => c) };
}

/** A name with no folder in it: no separator, no dot-dot, no drive, no control character. */
const plain = (name: string) =>
  name.length > 0 &&
  name.length < 256 &&
  !/[\\/:]/.test(name) &&
  name !== '.' &&
  name !== '..' &&
  ![...name].some((ch) => ch.charCodeAt(0) < 32);

/** Copy one file from Downloads into `destDir`; returns the name it was given there. */
export async function bringIn(d: DownloadsDeps, a: { name: string; destDir: string }): Promise<string> {
  if (!plain(a.name))
    throw reachErrors.downloadRefused('Give the file’s name as it is in Downloads, with no folder in it.');
  const from = join(d.dir(), a.name);
  const st = await lstat(from).catch(() => null);
  if (!st) throw reachErrors.downloadNone();
  if (st.isSymbolicLink() || !st.isFile())
    throw reachErrors.downloadRefused('Only a plain file can be brought in, not a shortcut or a folder.');
  if (st.size > MAX_BYTES)
    throw reachErrors.downloadRefused('That file is over 512 MB. Drop it into the notebook instead.');
  await mkdir(a.destDir, { recursive: true });
  const { name, ext } = parse(a.name);
  for (let n = 1; n < 200; n++) {
    const target = n === 1 ? a.name : `${name} (${n})${extname(a.name) || ext}`;
    try {
      await copyFile(from, join(a.destDir, target), constants.COPYFILE_EXCL);
      await d.markOutside?.(join(a.destDir, target)).catch(() => undefined);
      return target;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  throw reachErrors.downloadRefused('There are already too many copies of that file in the notebook.');
}
