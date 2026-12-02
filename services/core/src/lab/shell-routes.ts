/**
 * ------------------------------------------------------------------
 *  Title    |  !command in the lab composer
 *  Ref      |  ROADMAP LB6 · docs/lab.md (!command) · DESIGN.md §5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A line typed after `!` runs in the thread's lab folder,
 *           |  and what it printed goes into the composer as context
 *           |  for the next message. It is decided exactly as the
 *           |  lab's own shell tool is: shell.exec on the real text,
 *           |  critical, for the lab agent, so a floor refuses what it
 *           |  refuses and every command asks, grant or no grant.
 *  How      |  POST /lab/shell { thread_id, command } asks the gate and
 *           |  answers `asks` (nothing ran). The composer shows the
 *           |  command and the person's yes or no; a yes sends the same
 *           |  line again with `confirm: true`, the gate decides it
 *           |  once more on the real text (recheck), and only then the
 *           |  terminal tool runs it (terminal/agent/run.ts: the same
 *           |  runner and shell as the agent's own command tool; secrets
 *           |  are taken out of the output). A yes is never remembered.
 *  Note     |  The ask is in the composer, not in the approval dialog:
 *           |  a command typed by the person is not a run, and the
 *           |  dialog's answers belong to runs. Only the paired window
 *           |  may call this route (http/localAuth.ts), so `confirm` is
 *           |  a person's click.
 * ------------------------------------------------------------------
 */

import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import {
  AncileError,
  type CommandResult,
  type LabMode,
  LabShellRequest,
  type LabShellResult,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { currentContext, newTraceId } from '../context';
import { body } from '../http/body';
import { notFound } from '../obs/errors';
import { runnerGrammar } from '../permissions/auto/grammar';
import { refusalForModel } from '../permissions/decide';
import type { Gate, GateRequest } from '../permissions/gate';
import type { ThreadRepo } from '../threads/repo';
import type { ToolRegistry } from '../tools/registry';

// The person typing in the lab's shell is a person, not the lab's agent: nobody else is there to answer, so
// what asks stays a confirm in every tier (AZ1).
const LAB_SHELL_PERSON = 'person:lab-shell';

import { mapAsk } from './permission-map';
import { type ModeSource, PLAN_WHY } from './plan-mode';

/** What comes back is for a composer, not a page: a tail of this size is enough to carry an error. */
export const SHELL_OUTPUT_CAP = 8_000;
/** How long a `!` command may run before the composer gets what it has (the command keeps its handle). */
const WAIT_S = 60;

export interface LabShellDeps {
  gate: Pick<Gate, 'check' | 'recheck'>;
  tools: Pick<ToolRegistry, 'get'>;
  repo: Pick<ThreadRepo, 'getThread'>;
  userId: string;
  workspaceId: string;
  /** The folder the lab works in for a thread: where the lab's own shell would run. */
  labDir: (threadId: string) => string;
  mode: ModeSource;
}

/** What a result says, as text a person and a model can read: the output, or its summary and what failed. */
export function outputText(r: CommandResult): string {
  if (r.output) return r.output.trim();
  const lines = [r.report.summary];
  for (const f of r.report.failures.slice(0, 10))
    lines.push(`- ${f.name}${f.assertion ? `: ${f.assertion}` : ''}`);
  for (const f of r.report.findings.slice(0, 10))
    lines.push(`- ${f.file ?? ''}${f.line ? `:${f.line}` : ''} ${f.message}`.trim());
  if (r.report.more) lines.push(`(${r.report.more} more not shown)`);
  return lines.join('\n');
}

const refused = (reason: string) =>
  new AncileError({
    code: 'lab.command_refused',
    title: 'NVX Ancile did not run that command',
    hint: reason,
    status: 403,
    errorClass: 'policy',
  });

export function labShellRoutes(deps: LabShellDeps) {
  const r = new Hono<AppEnv>();

  r.post('/lab/shell', async (c) => {
    const req = await body(c, LabShellRequest);
    const thread = await deps.repo.getThread(req.thread_id);
    if (!thread || thread.workspace_id !== deps.workspaceId) throw notFound('That thread');
    const dir = deps.labDir(thread.id);
    // The same mapping the lab's own `bash` gets (permission-map.ts), so the asks are the same.
    const mapped = mapAsk(
      { permission: 'bash', patterns: [req.command], metadata: { command: req.command } },
      { realDir: dir, virtualDir: dir },
    );
    const gateReq: GateRequest = {
      userId: deps.userId,
      principal: LAB_SHELL_PERSON,
      action: mapped.action,
      resource: mapped.resource,
      toolTier: mapped.tier,
      destructive: mapped.destructive,
      scope: { threadId: thread.id, notebookId: thread.notebook_id, workspaceId: deps.workspaceId },
      runId: null,
      traceId: currentContext()?.traceId ?? newTraceId(),
      tool: mapped.tool,
      args: { command: req.command },
      shell: runnerGrammar(),
    };
    const decision = await deps.gate.check(gateReq);
    if (decision.outcome === 'deny') throw refused(refusalForModel(decision));
    if (decision.outcome === 'ask' && !req.confirm) {
      const mode: LabMode = await Promise.resolve(deps.mode(thread.id)).catch(() => 'plan' as const);
      const result: LabShellResult = {
        state: 'asks',
        command: req.command,
        tier: decision.tier === 'critical' ? 'critical' : 'gated',
        why: mode === 'plan' ? PLAN_WHY : 'A command in the lab always needs your yes.',
      };
      return c.json(result);
    }
    // The person said yes (or the gate let it through): decided again on the real text, then run.
    if (decision.outcome === 'ask') {
      const again = await deps.gate.recheck(gateReq);
      if (again) throw refused(refusalForModel(again));
    }
    const spec = deps.tools.get('terminal_run');
    if (!spec)
      throw new AncileError({
        code: 'lab.command_unavailable',
        title: "Commands can't run just now",
        hint: 'The terminal tools are not loaded. Restart NVX Ancile, then try again.',
        status: 503,
        errorClass: 'transient',
      });
    await mkdir(dir, { recursive: true });
    const done = (await spec.execute(
      { command: req.command, cwd: dir, timeout_s: WAIT_S },
      {
        idempotencyKey: `lab-shell:${randomUUID()}`,
        signal: AbortSignal.timeout((WAIT_S + 15) * 1000),
        scope: { threadId: thread.id, notebookId: thread.notebook_id, workspaceId: deps.workspaceId },
      },
    )) as CommandResult;
    const text = outputText(done);
    const result: LabShellResult = {
      state: 'ran',
      command: done.command,
      status: done.status,
      exit_code: done.exit_code,
      // The end of a long output is where the error is.
      output: text.length > SHELL_OUTPUT_CAP ? text.slice(-SHELL_OUTPUT_CAP) : text,
      truncated: text.length > SHELL_OUTPUT_CAP,
    };
    return c.json(result);
  });

  return r;
}
