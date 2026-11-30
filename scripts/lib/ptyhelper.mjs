/**
 * ------------------------------------------------------------------
 *  Title    |  The terminal helper, built once in the background
 *  Ref      |  UX2 item 4 (spec UX2) · docs/terminal.md
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  A dev run (pnpm start) used to leave the terminal on
 *           |  "the helper is missing, build it yourself". Now the
 *           |  launcher finds the helper (ancile-pty) or, when cargo
 *           |  is on the PATH, builds it once in the background and
 *           |  says so. Without cargo the terminal runs as a limited
 *           |  shell (Core's pipeShell.ts) and the launcher says that.
 *  How      |  `planHelper` decides from facts it is given (which
 *           |  files exist, whether cargo runs); `ensureHelper` acts on
 *           |  the plan with a spawn it is given, so a test runs it
 *           |  without cargo. Core looks for the binary each time a
 *           |  terminal opens, so a build that finishes is used by the
 *           |  next tab with no restart.
 *  Note     |  ANCILE_PTY_BIN or ANCILE_NO_PTY_BUILD=1 skips the build.
 *           |  A build that fails is said once, with its log file.
 * ------------------------------------------------------------------
 */

import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';

const TAURI = ['apps', 'desktop', 'src-tauri'];

/** Where Core looks (services/core/src/terminal/helper.ts findHelperBinary), for a dev checkout. */
export function builtPaths(root, platform = process.platform) {
  const exe = platform === 'win32' ? 'ancile-pty.exe' : 'ancile-pty';
  return ['release', 'debug'].map((d) => join(root, ...TAURI, 'target', d, exe));
}

/**
 * What to do about the helper: 'present' (a binary is there), 'skip' (the person said not to), 'build' (cargo is
 * there and nothing is built) or 'limited' (no cargo: the terminal is a limited shell).
 */
export function planHelper({ root, env = process.env, exists = existsSync, hasCargo, platform }) {
  if (env.ANCILE_PTY_BIN && exists(env.ANCILE_PTY_BIN))
    return { action: 'present', where: env.ANCILE_PTY_BIN };
  const built = builtPaths(root, platform).find((p) => exists(p));
  if (built) return { action: 'present', where: built };
  if (env.ANCILE_NO_PTY_BUILD === '1') return { action: 'skip' };
  return { action: hasCargo ? 'build' : 'limited' };
}

/** True when `cargo --version` runs. */
export function cargoOnPath(spawnSync) {
  try {
    const r = spawnSync('cargo', ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
    return r.status === 0;
  } catch {
    return false;
  }
}

/**
 * Act on the plan. `say(line)` prints one plain line. `spawn` is node's child_process.spawn (or a fake). Returns the
 * plan so a caller or a test can see what was decided.
 */
export function ensureHelper({
  root,
  env = process.env,
  exists = existsSync,
  hasCargo,
  spawn,
  say,
  platform,
}) {
  const plan = planHelper({ root, env, exists, hasCargo, platform });
  if (plan.action === 'limited') {
    say(
      'The terminal helper is not built and cargo is not installed, so the terminal runs as a limited shell (one line at a time, no full-screen programs). Install Rust to build it: cargo build -p ancile-pty in apps/desktop/src-tauri.',
    );
    return plan;
  }
  if (plan.action !== 'build') return plan;
  const logDir = join(root, '.ancile', 'logs');
  mkdirSync(logDir, { recursive: true });
  const logFile = join(logDir, 'pty-build.log');
  const fd = openSync(logFile, 'a');
  say(
    'Building the terminal helper in the background (first run only, a few minutes). Until it is done the terminal runs as a limited shell, and the next terminal you open uses the helper.',
  );
  let child;
  try {
    child = spawn('cargo', ['build', '-p', 'ancile-pty'], {
      cwd: join(root, ...TAURI),
      stdio: ['ignore', fd, fd],
      windowsHide: true,
    });
  } catch (e) {
    closeSync(fd);
    say(`The terminal helper could not start building (${e.message}). The terminal stays a limited shell.`);
    return { ...plan, action: 'failed' };
  }
  const done = () => {
    try {
      closeSync(fd);
    } catch {
      // already closed
    }
  };
  child.on('error', (e) => {
    done();
    say(`The terminal helper could not start building (${e.message}). The terminal stays a limited shell.`);
  });
  child.on('exit', (code) => {
    done();
    say(
      code === 0
        ? 'The terminal helper is built. The next terminal you open uses it.'
        : `The terminal helper did not build (see ${logFile}). The terminal stays a limited shell.`,
    );
  });
  child.unref?.();
  return { ...plan, logFile };
}
