/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: small shared helpers
 *  Ref      |  worktrees/service.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The names (branch words, folder keys), the shell
 *           |  runner for a setup command, and the other small
 *           |  things service.ts and tidy.ts both use.
 *  How      |  Pure helpers; `runShell` is the one place a setup
 *           |  command is started, after the gate allowed it.
 * ------------------------------------------------------------------
 */

import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorktreeSetup } from '@nvx/contracts';

export const SETUP_NONE: WorktreeSetup = {
  state: 'none',
  command: null,
  exit_code: null,
  output_tail: null,
  reason: null,
};

export const TIDY_AFTER_DAYS = 7;
export const DISCARDED_RECORD_DAYS = 30;
const SETUP_TIMEOUT_MS = 5 * 60_000;

/** Run a shell command in a folder with a time limit; the end of its output comes back. */
export function runShell(
  c: { command: string; cwd: string },
  track?: (child: import('node:child_process').ChildProcess) => void,
): Promise<{ code: number; output: string }> {
  return new Promise((done) => {
    const child = spawn(c.command, { cwd: c.cwd, shell: true, windowsHide: true, env: process.env });
    track?.(child);
    let tail = '';
    const take = (b: Buffer) => {
      tail = (tail + b.toString('utf8')).slice(-4_000);
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    const timer = setTimeout(() => child.kill(), SETUP_TIMEOUT_MS);
    child.on('error', (e) => {
      clearTimeout(timer);
      done({ code: 1, output: e.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ code: code ?? 1, output: tail });
    });
  });
}

export const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p).replace(/\\/g, '/');
export const shortOf = (runId: string) =>
  runId
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(-6)
    .toLowerCase() || 'run';
export const slugOf = (s?: string) =>
  (s ?? 'run')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '') || 'run';
export const newDefaultId = () => `wt_${Math.random().toString(36).slice(2, 12).padEnd(10, '0')}`;
export const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

/** Dependency folders at the top of a folder without git. */
export async function plainDependencyDirs(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const n of ['node_modules', '.venv', 'venv']) if (await exists(join(dir, n))) out.push(n);
  return out;
}
