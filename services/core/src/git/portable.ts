/**
 * ------------------------------------------------------------------
 *  Title    |  A portable git, fetched when none is found
 *  Ref      |  IN1 (memory needs git) · engines/runtime-fetch.ts (the
 *           |  same pin-and-hash pattern)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A clean Windows computer has no git, and the installer
 *           |  bundles none (no engine or runtime is bundled; anything
 *           |  extra is fetched here, pinned and hashed, when needed).
 *           |  Memory keeps its history with git, so when none is found
 *           |  Core fetches MinGit, the minimal Git for Windows, into
 *           |  its own data folder and runs it by path. No installer
 *           |  runs and nothing needs administrator rights.
 *  How      |  A pin per platform: the release asset's URL, its size
 *           |  and the SHA-256 that Git for Windows publishes for it in
 *           |  the release notes (the same value GitHub shows for the
 *           |  asset; both were read when the pin was made). A fetch
 *           |  downloads through packages/resilience into a staging
 *           |  folder, hashes the bytes as they arrive, refuses the
 *           |  file unless the hash matches, unpacks it with the
 *           |  checking zip reader (zip.ts), looks for the files that
 *           |  must be there, writes NOTICE.txt and a marker, and only
 *           |  then moves it into place. `path()` is the program to run.
 *  Note     |  Git is GPL-2.0. NVX Ancile runs it as a separate program
 *           |  and never links it. The licence is shown three ways: the
 *           |  package's own LICENSE.txt and share/licenses stay in the
 *           |  folder, NOTICE.txt beside them names the version, the
 *           |  licence and where the source is, and the doctor says
 *           |  where the copy came from (docs/desktop.md, Git).
 *           |  Only Windows has a pin: macOS and Linux have a git
 *           |  from their own tools, and git.missing says how to get it.
 * ------------------------------------------------------------------
 */

import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { Readable } from 'node:stream';
import { guarded } from '@nvx/resilience';
import { logFor } from '../obs/logger';
import { gitErrors } from './errors';
import { extractZip, ZipRefused } from './zip';

const log = logFor('git-portable');

export type PortablePlatform = 'win32-x64' | 'win32-arm64';

export interface PortablePin {
  /** The release asset. */
  url: string;
  /** SHA-256 of the zip, hex, as the release notes publish it. */
  sha256: string;
  /** The zip's size: shown before fetching, and the most that is ever downloaded. */
  bytes: number;
  /** Bytes once unpacked: the most that is ever written. */
  unpackedBytes: number;
  /** The program to run, below the unpacked folder. */
  entry: string[];
  /** Files that must be there for the copy to count as whole. */
  required: string[][];
}

/** MinGit, from Git for Windows. The version is the asset's (2.56.1.2); the release tag is v2.56.1.windows.2. */
export const PORTABLE_GIT_VERSION = '2.56.1.2';
export const PORTABLE_GIT_TAG = 'v2.56.1.windows.2';
const RELEASE = `https://github.com/git-for-windows/git/releases/download/${PORTABLE_GIT_TAG}`;
export const PORTABLE_GIT_SOURCE = `https://github.com/git-for-windows/git/releases/tag/${PORTABLE_GIT_TAG}`;

export const PORTABLE_GIT: Record<PortablePlatform, PortablePin> = {
  'win32-x64': {
    url: `${RELEASE}/MinGit-${PORTABLE_GIT_VERSION}-64-bit.zip`,
    sha256: 'e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28',
    bytes: 52_686_313,
    unpackedBytes: 128_228_921,
    entry: ['cmd', 'git.exe'],
    required: [['cmd', 'git.exe'], ['ucrt64', 'bin', 'git.exe'], ['LICENSE.txt']],
  },
  'win32-arm64': {
    url: `${RELEASE}/MinGit-${PORTABLE_GIT_VERSION}-arm64.zip`,
    sha256: '84ae1d8b39131a6ad363004a3681cc9fa7490ce8eb82bc4f956fa047a2701caf',
    bytes: 50_605_000,
    unpackedBytes: 123_975_150,
    entry: ['cmd', 'git.exe'],
    required: [['cmd', 'git.exe'], ['clangarm64', 'bin', 'git.exe'], ['LICENSE.txt']],
  },
};

/** The platform this computer is, in the pins' words; null when no copy is published for it. */
export function portablePlatform(platform = process.platform, arch = process.arch): PortablePlatform | null {
  if (platform !== 'win32') return null;
  if (arch === 'x64') return 'win32-x64';
  if (arch === 'arm64') return 'win32-arm64';
  return null;
}

const MB = 1024 * 1024;

/** "53 MB", for a sentence. */
export const megabytes = (n: number): string => `${Math.round(n / MB)} MB`;

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

export interface PortableGitDeps {
  /** Ancile's tools folder: the copy goes in `<dir>/git/<version>-<platform>/`. */
  dir: string;
  fetch?: FetchLike;
  pins?: Partial<Record<PortablePlatform, PortablePin>>;
  platform?: PortablePlatform | null;
  /** C2: a download can wait for disk space and memory to allow (guard/). Absent: no wait. */
  guardWait?: () => Promise<void>;
  /** Longest a fetch may take. */
  maxMs?: number;
  now?: () => number;
}

interface Marker {
  version: string;
  platform: string;
  sha256: string;
  fetched_at: string;
}

export class PortableGit {
  private readonly pins: Partial<Record<PortablePlatform, PortablePin>>;
  private readonly platform: PortablePlatform | null;
  private active: { promise: Promise<string>; bytes: number; ctl: AbortController } | null = null;

  constructor(private readonly deps: PortableGitDeps) {
    this.pins = deps.pins ?? PORTABLE_GIT;
    this.platform = deps.platform === undefined ? portablePlatform() : deps.platform;
  }

  private get pin(): PortablePin | null {
    return this.platform ? (this.pins[this.platform] ?? null) : null;
  }

  /** Is there a copy published for this computer? */
  get available(): boolean {
    return this.pin !== null;
  }

  /** The zip's size, for saying before fetching. */
  get downloadBytes(): number | null {
    return this.pin?.bytes ?? null;
  }

  /** Bytes downloaded so far, while a fetch runs; null when none does. */
  get progress(): { bytes: number; total: number } | null {
    return this.active && this.pin ? { bytes: this.active.bytes, total: this.pin.bytes } : null;
  }

  get fetching(): boolean {
    return this.active !== null;
  }

  /** The folder a fetched copy lives in. */
  folder(): string | null {
    return this.platform ? join(this.deps.dir, 'git', `${PORTABLE_GIT_VERSION}-${this.platform}`) : null;
  }

  /** The program to run, when the pinned copy is fetched and whole; otherwise null. */
  async path(): Promise<string | null> {
    const pin = this.pin;
    const dir = this.folder();
    if (!pin || !dir || !this.platform) return null;
    try {
      const m = JSON.parse(await readFile(join(dir, '.fetched.json'), 'utf8')) as Marker;
      if (m.version !== PORTABLE_GIT_VERSION || m.sha256 !== pin.sha256 || m.platform !== this.platform)
        return null;
      for (const f of pin.required) await stat(join(dir, ...f));
      return join(dir, ...pin.entry);
    } catch {
      return null;
    }
  }

  /** Fetch the pinned copy and answer the program to run. One at a time; a second call waits for the first. */
  fetch(): Promise<string> {
    if (this.active) return this.active.promise;
    const pin = this.pin;
    const platform = this.platform;
    if (!pin || !platform)
      return Promise.reject(gitErrors.downloadFailed('No copy of Git is published for this computer.'));
    const ctl = new AbortController();
    const entry = { promise: Promise.resolve(''), bytes: 0, ctl };
    const timer = setTimeout(() => ctl.abort(), this.deps.maxMs ?? 20 * 60_000);
    timer.unref?.();
    entry.promise = (this.deps.guardWait ? this.deps.guardWait() : Promise.resolve())
      .then(() => this.run(pin, platform, entry))
      .catch((e: unknown) => {
        const why = (e as { detail?: string }).detail || (e as Error).message || 'The download failed';
        log.warn({ err: why.slice(0, 200) }, 'git did not download');
        throw (e as { code?: string }).code ? e : gitErrors.downloadFailed(why);
      })
      .finally(() => {
        clearTimeout(timer);
        this.active = null;
      });
    this.active = entry;
    return entry.promise;
  }

  /** Cancel a fetch under way. */
  cancel(): void {
    this.active?.ctl.abort();
  }

  /** Delete the fetched copy. */
  async remove(): Promise<void> {
    this.cancel();
    await rm(join(this.deps.dir, 'git'), { recursive: true, force: true });
  }

  private async run(
    pin: PortablePin,
    platform: PortablePlatform,
    entry: { bytes: number; ctl: AbortController },
  ): Promise<string> {
    const doFetch: FetchLike = this.deps.fetch ?? ((url, init) => fetch(url, init));
    const signal = entry.ctl.signal;
    const res = await guarded(
      { key: 'git-portable-download', timeoutMs: 60_000, retry: { maxAttempts: 3 }, signal },
      async () => {
        const r = await doFetch(pin.url, { signal });
        if (!r.ok || !r.body) throw new Error(`GitHub answered ${r.status} for the download.`);
        return r;
      },
    );
    const final = this.folder() as string;
    const root = join(this.deps.dir, 'git');
    const staging = join(root, `.fetch-${randomBytes(4).toString('hex')}`);
    await mkdir(staging, { recursive: true });
    try {
      const zipFile = join(staging, 'git.zip');
      const hash = createHash('sha256');
      const out = await open(zipFile, 'w');
      try {
        for await (const chunk of Readable.fromWeb(res.body as never)) {
          const b = chunk as Buffer;
          hash.update(b);
          entry.bytes += b.length;
          if (entry.bytes > pin.bytes + MB) throw new Error('The download was larger than the pinned file.');
          await out.write(b);
        }
      } finally {
        await out.close();
      }
      if (hash.digest('hex') !== pin.sha256)
        throw gitErrors.downloadFailed(
          "The downloaded file did not match the maker's published hash, so it was not used.",
        );
      const tree = join(staging, 'tree');
      try {
        await extractZip(zipFile, tree, { maxBytes: pin.unpackedBytes + MB, signal });
      } catch (e) {
        if (e instanceof ZipRefused) throw gitErrors.downloadFailed(e.message);
        throw e;
      }
      for (const f of pin.required) {
        if (!existsSync(join(tree, ...f)))
          throw gitErrors.downloadFailed(`The package did not contain ${f.join('/')}.`);
      }
      await rm(zipFile, { force: true });
      await writeFile(join(tree, 'NOTICE.txt'), notice(pin));
      const marker: Marker = {
        version: PORTABLE_GIT_VERSION,
        platform,
        sha256: pin.sha256,
        fetched_at: new Date((this.deps.now ?? Date.now)()).toISOString(),
      };
      await writeFile(join(tree, '.fetched.json'), JSON.stringify(marker));
      await rm(final, { recursive: true, force: true });
      await rename(tree, final);
      log.info({ version: PORTABLE_GIT_VERSION, platform }, 'git was fetched');
      return join(final, ...pin.entry);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
}

/** The note kept beside the copy: what it is, its licence and where the source is. */
export function notice(pin: PortablePin): string {
  return [
    'Git, fetched by NVX Ancile',
    '',
    `This folder holds MinGit ${PORTABLE_GIT_VERSION}, the minimal Git for Windows. NVX Ancile`,
    'downloaded it because this computer had no Git for memory to use.',
    '',
    'Licence: GNU General Public License, version 2 (GPL-2.0). The text is in LICENSE.txt in',
    'this folder; the licences of the parts it carries are under the share/licenses folders.',
    `Source: ${PORTABLE_GIT_SOURCE}`,
    `Downloaded from: ${pin.url}`,
    `SHA-256 checked: ${pin.sha256}`,
    '',
    'NVX Ancile runs it as a separate program and never links it into itself.',
    'You can delete this folder. NVX Ancile fetches it again only when it is needed and no',
    'other Git is found.',
    '',
  ].join(sep === '\\' ? '\r\n' : '\n');
}
