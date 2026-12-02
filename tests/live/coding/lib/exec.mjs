/**
 * ------------------------------------------------------------------
 *  Title    |  Running a fixture's own commands for an end check
 *  Ref      |  AE1 · section 4.6 · piece A0
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  Run `node --test`, `pytest` and `tsc` in a copy of a
 *           |  story's folder and return the exit code, so a check can
 *           |  say "the test command exits 0" and mean it.
 *  How      |  spawnSync with an argument list (never a shell string),
 *           |  a time limit, and a quiet environment: no colour, no
 *           |  cache folders written into the project.
 *  Note     |  TypeScript is the repository's own: ANCILE_TSC names the
 *           |  file to use, else typescript/bin/tsc is resolved from
 *           |  here. Python is the first of python, python3 and py that
 *           |  answers.
 * ------------------------------------------------------------------
 */

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const QUIET = { NO_COLOR: '1', FORCE_COLOR: '0', PYTHONDONTWRITEBYTECODE: '1' };

export function run(cmd, args, { cwd, timeoutMs = 120_000, env = {} } = {}) {
  // Under `node --test` the parent sets NODE_TEST_CONTEXT, which turns a nested `node --test` into a silent child
  // (exit 0 whatever the tests do). The fixture's own test run must be a plain run.
  const clean = { ...process.env, ...QUIET, ...env };
  delete clean.NODE_TEST_CONTEXT;
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    env: clean,
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    code: r.status ?? (r.error ? -1 : 1),
    stdout: r.stdout ?? '',
    stderr: r.stderr ?? '',
    error: r.error ? String(r.error.message ?? r.error) : null,
  };
}

/** `node --experimental-strip-types --test <file>` (the flag is harmless on newer Node). */
export const nodeTest = (cwd, file) =>
  run(process.execPath, ['--experimental-strip-types', '--no-warnings', '--test', file], { cwd });

let python;
/** The Python command and its leading arguments, or null when none answers. */
export function findPython() {
  if (python !== undefined) return python;
  python = null;
  for (const [cmd, ...pre] of [['python'], ['python3'], ['py', '-3']]) {
    if (run(cmd, [...pre, '--version'], { timeoutMs: 10_000 }).code === 0) {
      python = { cmd, pre };
      break;
    }
  }
  return python;
}

/** Does `python -m pytest` exist here? */
export function havePytest() {
  const py = findPython();
  return !!py && run(py.cmd, [...py.pre, '-m', 'pytest', '--version'], { timeoutMs: 20_000 }).code === 0;
}

export function pytest(cwd) {
  const py = findPython();
  if (!py) return { code: -1, stdout: '', stderr: '', error: 'Python is not installed' };
  return run(py.cmd, [...py.pre, '-m', 'pytest', '-q', '-p', 'no:cacheprovider'], { cwd });
}

/** The TypeScript compiler's script, or null when it cannot be found. */
export function findTsc() {
  if (process.env.ANCILE_TSC) return process.env.ANCILE_TSC;
  try {
    return createRequire(import.meta.url).resolve('typescript/bin/tsc');
  } catch {
    return null;
  }
}

export function tsc(cwd) {
  const file = findTsc();
  if (!file) return { code: -1, stdout: '', stderr: '', error: 'TypeScript was not found (set ANCILE_TSC)' };
  return run(process.execPath, [file, '-p', 'tsconfig.json'], { cwd });
}
