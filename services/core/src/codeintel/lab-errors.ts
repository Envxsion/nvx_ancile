/**
 * ------------------------------------------------------------------
 *  Title    |  Errors the lab's run left behind (LB7)
 *  Ref      |  CD1a · item 4 ·
 *           |  lab/handler.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The lab works for a whole run before NVX Ancile sees
 *           |  what it changed. When the run is over, the files it
 *           |  changed are looked at by the language server; any
 *           |  errors are said in the thread's answer and handed to
 *           |  the lab at its next turn, with the next step, so they
 *           |  are fixed first or explained.
 *  How      |  `labErrors` asks for the errors of at most five code
 *           |  files inside the lab's folder (eight each), within 8
 *           |  seconds, and returns the words to hand over, or null
 *           |  when there is nothing to say (no server, no errors).
 *           |  `withLabErrors` puts those words before the next
 *           |  prompt, once.
 *  Note     |  Never blocks or fails a run: a server that is off,
 *           |  slow or crashed just means nothing is said.
 * ------------------------------------------------------------------
 */

import type { CodeDiagnostics } from '@nvx/contracts';
import { serverForFile } from './catalogue';
import type { CodeIntel } from './service';

export interface LabErrors {
  files: number;
  errors: number;
  /** The words handed to the lab at its next turn. */
  text: string;
}

/** The thread setting that carries the words from one run to the next. */
export const LAB_ERRORS_SETTING = 'lab_errors';

const MAX_FILES = 5;
const MAX_PER_FILE = 8;
const BOUND_MS = 8000;

export async function labErrors(
  service: Pick<CodeIntel, 'diagnostics'>,
  dir: string,
  files: readonly string[],
): Promise<LabErrors | null> {
  const code = files.filter((f) => serverForFile(f)).slice(0, MAX_FILES);
  if (!code.length) return null;
  const scope = { workspaceId: '', project: { dir, roots: [dir] } };
  let timer: NodeJS.Timeout | undefined;
  const found = await Promise.race([
    Promise.all(
      code.map((path) =>
        service.diagnostics({ path, limit: MAX_PER_FILE }, scope).catch((): CodeDiagnostics | null => null),
      ),
    ),
    new Promise<null>((r) => {
      timer = setTimeout(() => r(null), BOUND_MS);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
  if (!found) return null;
  const lines: string[] = [];
  let errors = 0;
  let withErrors = 0;
  for (const d of found) {
    if (d?.source !== 'language_server') continue;
    const errs = d.items.filter((i) => i.severity === 'error');
    if (!errs.length) continue;
    withErrors++;
    errors += d.errors;
    for (const e of errs) lines.push(`${e.at}  ${e.message}`);
    if (d.errors > errs.length) lines.push(`(${d.errors - errs.length} more in that file)`);
  }
  if (!errors) return null;
  return {
    files: withErrors,
    errors,
    text: [
      `Your last run left ${errors === 1 ? 'an error' : `${errors} errors`} in ${withErrors === 1 ? 'a file' : 'files'} it changed:`,
      ...lines,
      'Fix these first, or say why they stay. code_diagnostics checks a file again.',
    ].join('\n'),
  };
}

/** The next prompt, with the errors the last run left said first (once). */
export const withLabErrors = (prompt: string, left: unknown): string =>
  typeof left === 'string' && left.trim() ? `${left.trim()}\n\n${prompt}` : prompt;
