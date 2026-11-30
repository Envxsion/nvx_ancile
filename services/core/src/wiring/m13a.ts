/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: learned skills
 *  Ref      |  M13a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the skill service from what main.ts already holds,
 *           |  register the two skill tools, and return the routes to
 *           |  mount, so main.ts takes one call.
 *  How      |  `runFacts` reads a run's record: its kind, the tool
 *           |  calls in the event log and whether each worked, what
 *           |  the person asked, the answering model, and whether the
 *           |  notebook is private. Saying a run went well counts
 *           |  `kept` for that model in the signal layer (the one
 *           |  producer that signal has). A model describes the run
 *           |  when one may read it; a private notebook's run only
 *           |  goes to a model on this computer, else code describes
 *           |  it. The tools go through the registry like every
 *           |  built-in, with config/tools.yaml's overrides.
 * ------------------------------------------------------------------
 */

import type { Hono } from 'hono';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import type { RunStore } from '../runs/engine';
import type { RunEventLog } from '../runs/events';
import type { ScopeStore } from '../scopes/store';
import type { SignalService } from '../signals/service';
import { modelComplete } from '../skills/complete';
import { type Describer, modelDescriber, type RunFacts } from '../skills/describe';
import { skillRoutes } from '../skills/routes';
import { SkillService } from '../skills/service';
import { PgSkillStore, type SkillStore } from '../skills/store';
import { skillTools } from '../skills/tools';
import type { ThreadRepo } from '../threads/repo';
import { overrideFor, type ToolRegistry } from '../tools/registry';

export interface SkillsWiring {
  sql: Sql;
  owner: { workspaceId: string };
  runStore: Pick<RunStore, 'get'>;
  runEvents: Pick<RunEventLog, 'since'>;
  threads: Pick<ThreadRepo, 'getThread' | 'getMessage'>;
  scopeStore: Pick<ScopeStore, 'isPrivate'>;
}

export interface SkillsMore {
  registry: Pick<ModelRegistry, 'chain'>;
  gateway: Pick<Gateway, 'stream'>;
  signals: Pick<SignalService, 'count'>;
  tools: Pick<ToolRegistry, 'register'>;
  overrides?: Parameters<typeof overrideFor>[0];
  /** Tests give these; the app gives none and gets Postgres and a model. */
  store?: SkillStore;
  describe?: Describer;
  now?: () => Date;
  cap?: number;
}

const textOf = (parts: readonly { type: string; text?: string }[]) =>
  parts
    .filter((p) => p.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text as string)
    .join('\n');

/**
 * Work you started yourself: a turn whose message you typed (the checkpoint says so, and says when an automation
 * started it instead), or a Coding lab run (always started from a message you sent). A turn started by an
 * automation, Beam, a flow test or a comment sent to an agent is background work and can only read skills.
 */
export function startedByYou(run: { kind: string; checkpoint?: unknown }): boolean {
  if (run.kind === 'agent') return true;
  const input = ((run.checkpoint as { input?: unknown } | null)?.input ?? {}) as {
    automation?: unknown;
    typedByPerson?: unknown;
  };
  return input.typedByPerson === true && input.automation !== true;
}

export function buildSkills(d: SkillsWiring, x: SkillsMore) {
  const runFacts = async (runId: string): Promise<RunFacts | null> => {
    const run = await d.runStore.get(runId);
    if (!run) return null;
    const thread = run.threadId ? await d.threads.getThread(run.threadId) : undefined;
    if (thread && thread.workspace_id !== d.owner.workspaceId) return null;
    const notebookId = thread?.notebook_id ?? null;

    // The tool calls, in order, and whether each worked.
    const called = new Map<string, string>();
    const calls: RunFacts['calls'] = [];
    const slot = new Map<string, number>();
    for (const e of await d.runEvents.since(runId, 0)) {
      if (e.type === 'tool.call') {
        called.set(e.call_id, e.tool);
        slot.set(e.call_id, calls.push({ tool: e.tool, ok: false }) - 1);
      } else if (e.type === 'tool.result') {
        const i = slot.get(e.call_id);
        if (i !== undefined && called.has(e.call_id)) (calls[i] as { ok: boolean }).ok = e.ok;
      }
    }

    // What was asked: the person's message the answer follows.
    const answer = run.messageId ? await d.threads.getMessage(run.messageId) : undefined;
    const ask =
      answer?.role === 'user'
        ? answer
        : answer?.parent_id
          ? await d.threads.getMessage(answer.parent_id)
          : undefined;
    return {
      runId,
      notebookId,
      kind: run.kind,
      startedByYou: startedByYou(run),
      question: ask?.role === 'user' ? textOf(ask.parts as never) : '',
      calls,
      modelId: answer?.role === 'assistant' ? (answer.model_id ?? null) : null,
      private: notebookId ? await d.scopeStore.isPrivate(notebookId).catch(() => true) : false,
    };
  };

  const service = new SkillService({
    store: x.store ?? new PgSkillStore(d.sql),
    workspaceId: d.owner.workspaceId,
    facts: runFacts,
    ...(x.now && { now: x.now }),
    ...(x.cap !== undefined && { cap: x.cap }),
    describe: x.describe ?? modelDescriber(modelComplete({ registry: x.registry, gateway: x.gateway })),
    rated: (f) => {
      if (!f.modelId) return;
      x.signals.count({
        subject_kind: 'model',
        subject: f.modelId,
        task: 'chat.default',
        signal: 'kept',
        notebook_id: f.notebookId,
        run_id: f.runId,
      });
    },
  });
  // Which tools are offered follows whether a skill is published; asked now, and again when that changes.
  void service.refreshOffer().catch(() => undefined);
  const tools = skillTools({ skills: service });
  return { service, tools, routes: skillRoutes({ skills: service }) };
}

/** main.ts's one call: registers the two tools and answers the routes. */
export function wireSkills(d: SkillsWiring, x: SkillsMore): Hono<AppEnv> {
  const built = buildSkills(d, x);
  for (const t of built.tools) x.tools.register(t, overrideFor(x.overrides, t.action));
  return built.routes;
}
