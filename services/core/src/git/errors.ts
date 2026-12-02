/**
 * ------------------------------------------------------------------
 *  Title    |  Errors for a git that cannot be had
 *  Ref      |  IN1 (memory needs git) · docs/errors.md (git.*)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Memory, notes and the settings history keep their
 *           |  history with git. When there is none to run, the person
 *           |  gets what happened and what to do, not "spawn git
 *           |  ENOENT".
 *  How      |  Four errors: git.missing (none found, and none to
 *           |  fetch), git.fetching (a copy is being downloaded now),
 *           |  git.download_failed (it could not be downloaded or did
 *           |  not match its pinned hash), git.blocked (it downloaded
 *           |  but this computer will not run it).
 *  Note     |  The hint for git.missing names the way to install git
 *           |  on this system, and the setting that points NVX Ancile
 *           |  at a git it should use.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

/** How to get git on this system, in a sentence. */
export function installHint(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return 'Install Git from git-scm.com';
  if (platform === 'darwin')
    return 'Install Git by running "xcode-select --install" in Terminal, or with Homebrew ("brew install git")';
  return 'Install Git with your package manager (for example "sudo apt install git")';
}

export const gitErrors = {
  missing: (opts: { fetchOff?: boolean; platform?: NodeJS.Platform; detail?: string } = {}) =>
    new AncileError({
      code: 'git.missing',
      title: 'Git is not installed, so memory cannot keep its history',
      hint: `${installHint(opts.platform)}, then try again. ${
        opts.fetchOff ? 'NVX Ancile is set not to download one itself (ANCILE_GIT_FETCH). ' : ''
      }If Git is already installed somewhere unusual, set ANCILE_GIT to the git program. Nothing was changed.`,
      status: 503,
      errorClass: 'permanent',
      ...(opts.detail && { detail: opts.detail.slice(0, 400) }),
    }),
  fetching: (size?: string) =>
    new AncileError({
      code: 'git.fetching',
      title: 'NVX Ancile is getting Git',
      hint: `Memory needs Git to keep its history. A small copy${size ? ` (about ${size})` : ''} is downloading into NVX Ancile's own folder, and memory works again in a minute. Nothing else is installed.`,
      status: 503,
      errorClass: 'transient',
      retryable: true,
    }),
  downloadFailed: (why: string) =>
    new AncileError({
      code: 'git.download_failed',
      title: 'Git did not download',
      hint: 'Check this computer can reach github.com, then try again. If downloads are blocked here, install Git from git-scm.com instead. Nothing from a download that failed its check is used.',
      status: 502,
      errorClass: 'transient',
      retryable: true,
      detail: why.slice(0, 500),
    }),
  blocked: (path: string, why: string) =>
    new AncileError({
      code: 'git.blocked',
      title: 'This computer will not run the copy of Git NVX Ancile downloaded',
      hint: 'Security software may be blocking it. Allow the folder named below, or install Git from git-scm.com and restart NVX Ancile. Memory is not changed.',
      status: 503,
      errorClass: 'permanent',
      detail: `${path}: ${why}`.slice(0, 500),
    }),
};
