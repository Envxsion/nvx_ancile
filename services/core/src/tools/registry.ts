/**
 * ------------------------------------------------------------------
 *  Title    |  Tool registry
 *  Ref      |  DESIGN.md §5.2, §12
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One list of every tool a model may call: built-ins, MCP
 *           |  servers and plugins, each with its permission metadata
 *           |  already resolved (default tier, overrides from
 *           |  config/tools.yaml, destructive floor).
 *  How      |  Tools never run themselves: the conductor calls execute()
 *           |  only after the permission gate allowed the call (or a
 *           |  person approved it). Built-ins live in tools/builtin.
 *           |  onChange() tells listeners the list changed (an MCP
 *           |  server connected or went away), so the lab's view of
 *           |  hosted tools (lab/mcp-server.ts) stays live.
 *  Note     |  TODO(phase-3): notebook.search, note.create, web.fetch.
 *           |  TODO(phase-5): embedding-based tool selection so small
 *           |  models are not handed fifty schemas.
 * ------------------------------------------------------------------
 */

import type { Tier } from '@nvx/contracts';
import type { SourceTurn } from '../knowledge/source-tools';

export interface ToolSpec {
  /** Unique name as the model sees it, e.g. "fs_read" or "github__create_issue". */
  name: string;
  description: string;
  inputSchema: unknown;
  action: string;
  tier: Tier;
  destructive: boolean;
  /** No side effects: safe to run again after a crash left it unfinished. */
  readOnly?: boolean;
  /**
   * RF1c: running it again with the same arguments leaves things as one run did (a whole-file write, not an
   * append). A crash that left it unfinished may run it again; any other tool that may have run is checked or asked.
   */
  idempotent?: boolean;
  /**
   * QF14: for a tool that replaces a whole state (a file). After a crash with an unknown outcome the step runs again
   * only if that state is as it was before the first try, or skips if the effect is already in place; otherwise
   * the person is asked. Used instead of the bare `idempotent` re-run.
   */
  stateGuard?: (args: unknown, scope?: ToolScope) => import('../runs/engine').StepGuard;
  /**
   * Dotted paths of arguments that are new on every try (a timestamp, a request id) and so are not part of
   * what a person approves (permissions/argsHash.ts). Absent: every argument is.
   */
  volatileArgs?: readonly string[];
  /**
   * A tool that is polled and may fail a few times on purpose (waiting for a job).
   * The repeated-failure guard (conductor/loopguard.ts) allows it more attempts.
   */
  polls?: boolean;
  /** How long one call may take, when it needs longer than the conductor's default (python_run). */
  timeoutMs?: number;
  /**
   * GH1a: for a shell tool, the grammar its runner speaks (permissions/auto/grammar.ts). The gate's read-only
   * and rules-first rungs allow only where a reader exists for it.
   */
  shell?: 'cmd' | 'pwsh' | 'posix';
  source: { kind: 'builtin' } | { kind: 'mcp'; server: string } | { kind: 'plugin'; plugin: string };
  /**
   * CA3: a tool that exists for one notebook only (a per-notebook extension).
   * Absent: every notebook, and threads outside one, are offered it. A notebook
   * never sees another notebook's tool, in a tools block or in a bridge note.
   */
  notebookId?: string | null;
  /**
   * CD1a: also offered to the lab and to Claude Code threads over Ancile's MCP server, as a hosted tool is
   * (lab/hosted.ts). The gate and the permission preset still decide each call.
   */
  offerToEngines?: boolean;
  /**
   * CD1a: a built-in tool a model is offered only while this is true: a stable fact, not the wording of a question
   * (conductor/tool-offer.ts), so the epoch's tool block stays the same from turn to turn. The code tools say it is
   * true once a language server is turned on; their schemas are not carried by a turn that cannot use them well.
   * Absent: always offered.
   */
  offerWhen?(): boolean;
  /**
   * CD1a: for a call that comes in by MCP, whose scope holds a notebook but not its project folder: fills the
   * rest in (`project`), so the gate and the tool both see the real files. Absent: the scope is used as given.
   */
  scoped?(scope: ToolScope): Promise<ToolScope>;
  /**
   * Arguments → the resource URI the permission check runs on. `scope` is
   * where the call happens (thread, notebook), for tools whose target
   * depends on it, like the repository a thread is linked to.
   */
  resource(args: unknown, scope?: ToolScope): string;
  execute(
    args: unknown,
    ctx: { idempotencyKey: string; signal: AbortSignal; scope?: ToolScope; callId?: string; runId?: string },
  ): Promise<unknown>;
  /**
   * What the approval shows instead of the raw arguments: the resolved
   * target and exactly what will happen (a commit's files and message,
   * the branch a push goes to). Read-only; a failure falls back to the
   * arguments.
   */
  preview?(args: unknown, scope?: ToolScope): Promise<unknown>;
  /**
   * DI3: a tool that may pause the run for a person (a question that waits). Called once the gate has allowed the
   * call and before it runs. It returns the id of what the run is waiting on, or null to run the tool now. The run
   * pauses through the checkpoint an approval uses; when it resumes the call is decided and tried again, so the
   * tool runs once the wait is over. The hook must be safe to call again for the same call.
   */
  hold?(args: unknown, ctx: { runId: string; callId: string; scope?: ToolScope }): Promise<string | null>;
}

/**
 * DI3: ask a tool whether the run should wait before it runs (ToolSpec.hold) and, if so, note what the turn is
 * waiting on in the same place an approval is noted. True means: pause the run.
 */
export async function holdCall(
  spec: ToolSpec,
  call: { args: unknown; callId: string },
  o: { run: string; scope?: ToolScope; cp: { waiting: { approvalId: string; callId: string } | null } },
): Promise<boolean> {
  const held = await spec.hold?.(call.args, {
    runId: o.run,
    callId: call.callId,
    ...(o.scope && { scope: o.scope }),
  });
  if (held) o.cp.waiting = { approvalId: held, callId: call.callId };
  return Boolean(held);
}

export interface ToolScope {
  threadId?: string | null;
  notebookId?: string | null;
  /** A repository @-mentioned on this message: git tools act on it. */
  repoId?: string | null;
  workspaceId?: string;
  /**
   * QF15b: the notebook's project folder when it has a usable one: file tools and the terminal start there.
   * `roots` are the real folders inside it the notebook's scope allows. Device-only: never logged or sent.
   */
  project?: { dir: string; roots: string[] } | null;
  /** S1: what this turn has spent looking at sources, and the passages it gave (the source tools read it). */
  sources?: SourceTurn;
}

export interface ToolOverride {
  tier?: Tier;
  disabled?: boolean;
  destructive?: boolean;
}

/**
 * LB5: wraps every tool's execute. The permission check has already allowed the call; this runs around the
 * effect (the shadow store's checkpoints). It never changes the arguments or the result.
 */
export type ExecAround = (
  spec: ToolSpec,
  args: unknown,
  ctx: Parameters<ToolSpec['execute']>[1],
  run: () => Promise<unknown>,
) => Promise<unknown>;

/** CD1a: runs after a tool, with its result; returns the result to hand on (usually the same, with more). */
export type ExecAfter = (
  spec: ToolSpec,
  args: unknown,
  ctx: Parameters<ToolSpec['execute']>[1],
  result: unknown,
) => Promise<unknown>;

/**
 * RP2b: runs when a tool threw. It may return an error to throw in its place (the one-tap fix for a folder the
 * notebook cannot reach yet), or null to leave the original. It must never throw.
 */
export type ExecFailed = (
  spec: ToolSpec,
  args: unknown,
  ctx: Parameters<ToolSpec['execute']>[1],
  err: unknown,
) => Promise<Error | null>;

export class ToolRegistry {
  private tools = new Map<string, ToolSpec>();
  private readonly listeners = new Set<() => void>();
  private around: ExecAround | null = null;
  private readonly afters: ExecAfter[] = [];
  private readonly failures: ExecFailed[] = [];

  /** RP2b: add a step that may explain a tool's failure better (it never hides one). */
  addFailure(fn: ExecFailed): void {
    this.failures.push(fn);
  }

  /**
   * CD1a (LB7): add a step that runs after a tool has run and may add to what comes back (the errors a file now
   * has, after a write). It must never throw; a call's own result is what it was given, with something added.
   */
  addAfter(fn: ExecAfter): void {
    this.afters.push(fn);
  }

  /** LB5: set the wrapper (once, at start). Tools registered before and after are wrapped alike. */
  setAround(fn: ExecAround | null): void {
    this.around = fn;
  }

  register(tool: ToolSpec, override?: ToolOverride): void {
    if (override?.disabled) return;
    const destructive = override?.destructive ?? tool.destructive;
    let tier = override?.tier ?? tool.tier;
    if (destructive && tier === 'auto') tier = 'gated'; // the floor holds even against config
    const spec: ToolSpec = { ...tool, tier, destructive };
    const inner = tool.execute.bind(tool);
    spec.execute = async (args, ctx) => {
      let done: unknown;
      try {
        done = await (this.around ? this.around(spec, args, ctx, () => inner(args, ctx)) : inner(args, ctx));
      } catch (err) {
        for (const f of this.failures) {
          const better = await f(spec, args, ctx, err).catch(() => null);
          if (better) throw better;
        }
        throw err;
      }
      let out = done;
      for (const after of this.afters) out = await after(spec, args, ctx, out);
      return out;
    };
    this.tools.set(tool.name, spec);
    this.changed();
  }

  unregisterSource(match: (s: ToolSpec['source']) => boolean): void {
    let removed = false;
    for (const [name, t] of this.tools)
      if (match(t.source)) {
        this.tools.delete(name);
        removed = true;
      }
    if (removed) this.changed();
  }

  /**
   * Called after every change to the list (synchronously, so a burst of
   * registrations calls it once per tool: debounce on the listener's side).
   * Returns the function that stops listening.
   */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        // A listener's failure is its own; the registry has changed regardless.
      }
    }
  }

  get(name: string): ToolSpec | undefined {
    return this.tools.get(name);
  }

  list(): ToolSpec[] {
    return [...this.tools.values()];
  }
}

/** The override config/tools.yaml sets for an action like "fs.write" (tools.fs.write). */
export function overrideFor(
  tools: Record<string, Record<string, ToolOverride>> | undefined,
  action: string,
): ToolOverride | undefined {
  const i = action.indexOf('.');
  if (i < 0) return undefined;
  return tools?.[action.slice(0, i)]?.[action.slice(i + 1)];
}

/** MCP annotations → default tier (DESIGN.md §5.2). */
export function tierFromMcpAnnotations(
  a: { readOnlyHint?: boolean; destructiveHint?: boolean } | undefined,
): Tier {
  if (a?.destructiveHint) return 'critical';
  if (a?.readOnlyHint) return 'auto';
  return 'gated';
}
