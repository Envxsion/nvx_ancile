/**
 * ------------------------------------------------------------------
 *  Title    |  Errors after an edit (LB7)
 *  Ref      |  CD1a · item 4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An agent that writes a file should hear at once if the
 *           |  file no longer compiles, instead of finding out three
 *           |  steps later. After the built-in agent writes a code
 *           |  file, the file's new errors come back with the
 *           |  tool's own result, with the next step.
 *  How      |  A hook on the tool registry (tools/registry.ts
 *           |  addAfter) looks at each `fs_write` of a file inside
 *           |  the notebook's project folder that a turned-on language
 *           |  server covers, and asks the server for that file's
 *           |  errors (service.diagnostics). "New" means not shown to
 *           |  the agent before for that file: what it has been told
 *           |  and has not fixed is not repeated, and an error that
 *           |  comes back after a fix is new again. At most eight are
 *           |  listed, with a count of the rest. The wait is bounded
 *           |  (3.5 s): a server that is slow or still starting adds
 *           |  nothing, and never delays or fails the write.
 *  Note     |  Silent unless there is something to say: no server,
 *           |  no errors, or only ones already shown means the result
 *           |  is unchanged. The lab does the same after a run
 *           |  (lab/handler.ts `codeErrors`).
 * ------------------------------------------------------------------
 */

import type { CodeDiagnostic } from '@nvx/contracts';
import { logFor } from '../obs/logger';
import type { ToolScope, ToolSpec } from '../tools/registry';
import { fileOfAt } from './briefing';
import type { CodeIntel } from './service';

const log = logFor('codeintel');

/** What an agent is handed with the result of an edit. */
export interface ErrorsAfterEdit {
  file: string;
  /** Errors in the file now that were not shown before. */
  errors: number;
  items: { at: string; message: string; code: string | null; line: string | null }[];
  more: number;
  /** The next step, in words. */
  next: string;
}

export const NEXT_STEP =
  'These errors are in the file you just wrote. Fix them before you go on, or tell the person why they stay. code_diagnostics checks the file again.';

export interface AfterEditDeps {
  service: Pick<CodeIntel, 'diagnostics'>;
  /** Most errors listed (default 8). */
  maxErrors?: number;
  /** Longest to wait for the server (default 3.5 s). */
  maxMs?: number;
}

const keyOf = (d: CodeDiagnostic): string => `${d.code ?? ''}|${d.message}|${d.line ?? ''}`;

export class AfterEdit {
  /** The errors each file has already been reported with, by project and path. Small: oldest forgotten first. */
  private readonly known = new Map<string, Set<string>>();

  constructor(private readonly deps: AfterEditDeps) {}

  /** The new errors of a file just written, or null when there is nothing to say. */
  async check(path: string, scope: ToolScope | undefined): Promise<ErrorsAfterEdit | null> {
    if (!scope?.project) return null;
    const ms = this.deps.maxMs ?? 3500;
    let timer: NodeJS.Timeout | undefined;
    const d = await Promise.race([
      this.deps.service.diagnostics({ path, limit: 50 }, scope),
      new Promise<null>((r) => {
        timer = setTimeout(() => r(null), ms);
        timer.unref?.();
      }),
    ])
      .catch(() => null)
      .finally(() => clearTimeout(timer));
    if (d?.source !== 'language_server' || !d.fresh) return null;
    const key = `${scope.project.dir}\0${path}`;
    const seen = this.known.get(key) ?? new Set<string>();
    const errors = d.items.filter((i) => i.severity === 'error');
    const now = new Set(errors.map(keyOf));
    // Remember what is wrong now (so a fix and a later slip are told again), oldest files first out.
    this.known.delete(key);
    this.known.set(key, now);
    if (this.known.size > 500) this.known.delete(this.known.keys().next().value as string);
    const fresh = errors.filter((e) => !seen.has(keyOf(e)));
    if (!fresh.length) return null;
    const cap = this.deps.maxErrors ?? 8;
    return {
      file: errors[0] ? fileOfAt(errors[0].at) : path,
      errors: fresh.length,
      items: fresh.slice(0, cap).map((e) => ({ at: e.at, message: e.message, code: e.code, line: e.line })),
      more: Math.max(0, fresh.length - cap),
      next: NEXT_STEP,
    };
  }

  /** For `ToolRegistry.addAfter`: adds `errors_after_edit` to the result of an `fs_write`. Never throws. */
  hook() {
    return async (
      spec: ToolSpec,
      args: unknown,
      ctx: { scope?: ToolScope },
      result: unknown,
    ): Promise<unknown> => {
      if (spec.name !== 'fs_write' || !result || typeof result !== 'object' || Array.isArray(result))
        return result;
      const path = (args as { path?: unknown } | null)?.path;
      if (typeof path !== 'string' || !path) return result;
      try {
        const found = await this.check(path, ctx.scope);
        return found ? { ...(result as object), errors_after_edit: found } : result;
      } catch (err) {
        log.debug({ err: (err as Error).message }, 'errors after an edit could not be read');
        return result;
      }
    };
  }
}
