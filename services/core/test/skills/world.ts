/**
 * ------------------------------------------------------------------
 *  Title    |  M13a test world
 *  Ref      |  M13a · spec M13a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The skills built by the wiring main.ts calls
 *           |  (wiring/m13a.ts), over the in-memory skill, thread and
 *           |  scope stores, a fake run store and event log, a fake
 *           |  model, and the real routes on a Hono app and the real
 *           |  tools in a registry, so a test asks the way the Cockpit
 *           |  and an agent ask. A run is made the way a turn leaves
 *           |  it: a thread, a question, an answer, tool calls in the
 *           |  event log.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { DEFAULT_SCOPE } from '../../src/scopes/resolve';
import { MemoryScopeStore } from '../../src/scopes/store';
import type { Complete } from '../../src/skills/describe';
import { MemorySkillStore, type SkillStore } from '../../src/skills/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { ToolRegistry, type ToolScope } from '../../src/tools/registry';
import { buildSkills } from '../../src/wiring/m13a';

export const WS = 'wsp_01TESTWORKSPACE000000000000';

export interface MadeRun {
  runId: string;
  threadId: string;
}

export interface RunSpec {
  notebook: string | null;
  question: string;
  /** Each call: the tool, and whether it worked (default true). */
  calls: (string | [string, boolean])[];
  kind?: string;
  /** The turn was typed by you (default), or started some other way (Beam, a flow test, a comment sent to an agent). */
  typed?: boolean;
  /** An automation started the turn. */
  automation?: boolean;
  model?: string;
}

export interface SkillWorld {
  call: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;
  store: SkillStore;
  scopes: MemoryScopeStore;
  service: ReturnType<typeof buildSkills>['service'];
  registry: ToolRegistry;
  /** What the signal layer was told. */
  signals: Record<string, unknown>[];
  /** What a model was asked to describe, in order. */
  asked: { user: string; localOnly: boolean }[];
  /** What the model says next (null: no model may answer). */
  model: { reply: string | null };
  clock: { at: number };
  makeRun: (spec: RunSpec) => Promise<MadeRun>;
  /** Run a tool the way the conductor does: the gate decides on the real arguments, then it runs if not denied. */
  use: (
    tool: string,
    args: unknown,
    o?: { notebook?: string | null; runId?: string; preset?: string },
  ) => Promise<{ outcome: string; result?: any; error?: any }>;
  /** What the gate says to an action on a resource, asked the way the conductor asks (balanced preset). */
  decide: (action: string, resource: string, tier: 'auto' | 'gated' | 'critical') => Promise<string>;
  /** Rate a run well, through the route. */
  rate: (runId: string) => Promise<{ status: number; body: any }>;
  /** Rate two runs of one kind well and return the skill the second proposed. */
  propose: (notebook: string, over?: Partial<RunSpec>) => Promise<string>;
}

export async function skillWorld(
  opts: { cap?: number; withModel?: boolean; store?: SkillStore } = {},
): Promise<SkillWorld> {
  const store = opts.store ?? new MemorySkillStore();
  const threads = new MemoryThreadRepo();
  const scopes = new MemoryScopeStore();
  for (const nb of ['nb_a', 'nb_b', 'nb_private']) scopes.notebooks.add(nb);
  await scopes.setPrivate('nb_private', true);

  const runs = new Map<string, Record<string, unknown>>();
  const events = new Map<string, unknown[]>();
  const signals: Record<string, unknown>[] = [];
  const asked: SkillWorld['asked'] = [];
  const model: SkillWorld['model'] = { reply: null };
  const clock = { at: Date.parse('2026-11-22T00:00:00Z') };
  const complete: Complete = async (a) => {
    asked.push({ user: a.user, localOnly: a.localOnly });
    return model.reply;
  };
  const { modelDescriber } = await import('../../src/skills/describe');

  const registry = new ToolRegistry();
  const built = buildSkills(
    {
      sql: undefined as never,
      owner: { workspaceId: WS },
      runStore: { get: async (id) => runs.get(id) as never },
      runEvents: { since: async (id) => (events.get(id) ?? []) as never },
      threads,
      scopeStore: scopes,
    },
    {
      registry: {} as never,
      gateway: {} as never,
      signals: { count: (s: never) => void signals.push(s) },
      tools: registry,
      store,
      ...(opts.withModel !== false && { describe: modelDescriber(complete) }),
      now: () => new Date(clock.at),
      ...(opts.cap !== undefined && { cap: opts.cap }),
    },
  );
  for (const t of built.tools) registry.register(t);

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.route('/', built.routes);
  const call: SkillWorld['call'] = async (method, path, body) => {
    const res = await app.request(path, {
      method,
      ...(body !== undefined && {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      }),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  let n = 0;
  const makeRun: SkillWorld['makeRun'] = async (spec) => {
    n++;
    const threadId = `thr_${n}`;
    const runId = `run_${n}`;
    await threads.createThread({
      id: threadId,
      workspace_id: WS,
      notebook_id: spec.notebook,
      settings: {},
    } as never);
    await threads.insertMessage({
      id: `msg_q${n}`,
      thread_id: threadId,
      parent_id: null,
      role: 'user',
      parts: [{ type: 'text', text: spec.question }],
      status: 'complete',
      trace_id: `trc_${n}`,
    });
    await threads.insertMessage({
      id: `msg_a${n}`,
      thread_id: threadId,
      parent_id: `msg_q${n}`,
      role: 'assistant',
      parts: [{ type: 'text', text: 'Done.' }],
      status: 'complete',
      model_id: spec.model ?? 'fake/alpha',
      run_id: runId,
      trace_id: `trc_${n}`,
    });
    runs.set(runId, {
      id: runId,
      kind: spec.kind ?? 'chat_turn',
      threadId,
      messageId: `msg_a${n}`,
      // What the conductor keeps of how a turn started: typed by you, unless a test says an automation (or Beam) did.
      checkpoint: {
        input: { typedByPerson: spec.typed ?? true, ...(spec.automation && { automation: true }) },
      },
    });
    events.set(
      runId,
      spec.calls.flatMap((c, i) => {
        const [tool, ok] = typeof c === 'string' ? [c, true] : c;
        return [
          {
            type: 'tool.call',
            call_id: `c${i}`,
            tool,
            args_preview: {},
            tier: 'auto',
            seq: i * 2 + 1,
            at: '',
          },
          { type: 'tool.result', call_id: `c${i}`, ok, seq: i * 2 + 2, at: '' },
        ];
      }),
    );
    return { runId, threadId };
  };

  const scopeOf = (notebook: string | null): EffectiveScope => ({
    notebook_id: notebook,
    thread_id: null,
    private: false,
    scope: { ...DEFAULT_SCOPE },
    provenance: {} as never,
    clamped: [],
    tool_presets: [],
  });

  const use: SkillWorld['use'] = async (tool, args, o = {}) => {
    const spec = registry.get(tool);
    if (!spec) throw new Error(`no tool ${tool}`);
    const notebook = o.notebook === undefined ? 'nb_a' : o.notebook;
    const scope: ToolScope = { notebookId: notebook, threadId: 'thr_x' };
    const gate = createGate({
      policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax(o.preset ?? 'balanced')),
      store: new MemoryPermissionStore(),
      workspaceRoot: '/workspace',
      scopes: { effective: async () => scopeOf(notebook) },
    });
    const decision = await gate.check({
      userId: 'u',
      principal: 'agent:default',
      action: spec.action,
      resource: spec.resource(args, scope),
      toolTier: spec.tier,
      destructive: spec.destructive,
      scope: { threadId: 'thr_x', notebookId: notebook ?? undefined, workspaceId: WS },
      runId: o.runId ?? 'run_none',
      traceId: 't',
      tool: spec.name,
      args,
    } as never);
    if (decision.outcome === 'deny') return { outcome: 'deny' };
    try {
      const result = await spec.execute(args, {
        idempotencyKey: 'k',
        signal: new AbortController().signal,
        scope,
        ...(o.runId && { runId: o.runId }),
      });
      return { outcome: decision.outcome, result };
    } catch (error) {
      return { outcome: decision.outcome, error };
    }
  };

  const decide: SkillWorld['decide'] = async (action, resource, tier) => {
    const gate = createGate({
      policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('balanced')),
      store: new MemoryPermissionStore(),
      workspaceRoot: '/workspace',
      scopes: { effective: async () => scopeOf('nb_a') },
    });
    const d = await gate.check({
      userId: 'u',
      principal: 'agent:default',
      action,
      resource,
      toolTier: tier,
      destructive: false,
      scope: { threadId: 'thr_x', notebookId: 'nb_a', workspaceId: WS },
      runId: 'run_none',
      traceId: 't',
      tool: action,
      args: {},
    } as never);
    return d.outcome;
  };

  const rate = (runId: string) => call('POST', `/runs/${runId}/rating`, { rating: 'good' });

  const propose: SkillWorld['propose'] = async (notebook, over = {}) => {
    const spec: RunSpec = {
      notebook,
      question: 'Summarise the weekly sales report',
      calls: ['fs_read', 'note_create'],
      ...over,
    };
    const a = await makeRun(spec);
    const b = await makeRun(spec);
    await rate(a.runId);
    const second = await rate(b.runId);
    if (second.body?.outcome !== 'proposed') throw new Error(`not proposed: ${JSON.stringify(second.body)}`);
    return second.body.skill_id as string;
  };

  return {
    call,
    store,
    scopes,
    service: built.service,
    registry,
    signals,
    asked,
    model,
    clock,
    makeRun,
    use,
    decide,
    rate,
    propose,
  };
}
