/**
 * ------------------------------------------------------------------
 *  Title    |  Automation routes
 *  Ref      |  ROADMAP Phase 5 · packages/contracts/src/ops.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  List the automations; make, edit and delete your own;
 *           |  change a built-in job's schedule and settings, or reset
 *           |  it to automations.yaml; switch one on or off; run one
 *           |  now; test one that can be tested (memory backup's push).
 *           |  An event-driven built-in has a switch and settings but
 *           |  no schedule; one that is not set up cannot be switched
 *           |  on.
 *  How      |  The contract schemas check the shape; this file checks
 *           |  the rest (the schedule reads and is not too frequent,
 *           |  the notebook, flow and model exist, a built-in's
 *           |  settings are its own options) before the runner applies
 *           |  it. Changes are kept in core.automations, never in the
 *           |  YAML file, which is read-only on the desktop.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type AutomationOption,
  type AutomationView,
  CreateAutomationRequest,
  TestRunRequest,
  UpdateAutomationRequest,
  UserAutomationConfig,
  type UserAutomationKind,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { z } from 'zod';
import type { AppEnv } from '../app';
import { canChat, type ModelRegistry } from '../gateway/registry';
import { body } from '../http/body';
import { type OwnerAction, ownerOf } from '../http/owner';
import { badRequest, notFound } from '../obs/errors';
import { type AutomationHarmDeps, checkAutomationAtSave, keepCheck } from '../safety/harmIntent';
import { lastingHub } from '../surfaces/lasting/ports';
import { MIN_INTERVAL_MINUTES, scheduleProblem } from './cron';
import { builtinConfigProblem } from './jobs';
import { AUTOMATION_OWNER, type AutomationRunner } from './runner';
import { type TestRunDeps, testRun } from './testRun';

/** A built-in's Test (POST /automations/:id/test): what happened, in a sentence. */
export type AutomationTest = (body: Record<string, unknown>) => Promise<{ ok: boolean; detail: string }>;

export interface AutomationRouteDeps {
  runner: AutomationRunner;
  /** Built-ins that can be tested without running them, by id. */
  tests?: Record<string, AutomationTest>;
  /** Checks for what your own automations point at; each is skipped when absent. */
  notebookExists?: (id: string) => Promise<boolean>;
  /** A3: what Test run may read (names only). */
  testRun?: TestRunDeps;
  flowExists?: (id: string) => Promise<boolean>;
  /** The thread an automation adds to still exists (AU1). */
  threadExists?: (id: string) => Promise<boolean>;
  registry?: Pick<ModelRegistry, 'get'>;
  /**
   * SC3b: the harm_intent check on your own automation's goal, at save (RT-20). Absent: not checked (tests that
   * predate it); the runner checks again before each run.
   */
  harm?: AutomationHarmDeps;
  /**
   * PV2a: the refusal for a model on a plan whose terms allow only interactive use (fabric/plan-gate.ts), or
   * null. Absent: not checked. The run checks again (userJobs.ts), since a verdict can tighten after a save.
   */
  interactiveOnly?: (modelId: string) => AncileError | null;
}

export function badSchedule(cron: string, problem: string): AncileError {
  const tooOften = problem.includes('more often');
  return new AncileError({
    code: tooOften ? 'automation.too_often' : 'automation.bad_schedule',
    title: tooOften
      ? `That schedule runs more often than every ${MIN_INTERVAL_MINUTES} minutes`
      : "That schedule can't be used",
    hint: tooOften
      ? `Pick a schedule with at least ${MIN_INTERVAL_MINUTES} minutes between runs.`
      : 'A schedule has five fields: minute, hour, day of month, month and weekday, for example "0 9 * * 1-5".',
    status: 422,
    errorClass: 'permanent',
    context: { cron, problem },
  });
}

function eventDriven(view: AutomationView): AncileError {
  return new AncileError({
    code: 'automation.event_driven',
    title: `${view.title} runs as part of another feature`,
    hint: 'It has no schedule to change; switch it off or change its settings instead.',
    status: 422,
    errorClass: 'permanent',
  });
}

function notSetUp(view: AutomationView): AncileError {
  return new AncileError({
    code: 'automation.not_set_up',
    title: `${view.title} is not set up`,
    hint: view.setup?.hint ?? 'It needs setting up before it can run.',
    status: 422,
    errorClass: 'permanent',
  });
}

const hasNul = (v: unknown): boolean =>
  typeof v === 'string'
    ? v.includes('\u0000')
    : v !== null && typeof v === 'object' && Object.values(v as object).some(hasNul);

/** A built-in job's settings: only its own options, each the right type and in range. */
export function checkOptions(options: AutomationOption[], patch: Record<string, unknown>) {
  for (const [key, value] of Object.entries(patch)) {
    const o = options.find((x) => x.key === key);
    if (!o) throw badRequest(`config.${key}: this automation has no setting called ${key}`);
    if (o.type === 'boolean') {
      if (typeof value !== 'boolean') throw badRequest(`config.${key}: expected true or false`);
      continue;
    }
    if (o.type === 'choice') {
      const values = (o.choices ?? []).map((c) => c.value);
      if (typeof value !== 'string' || !values.includes(value))
        throw badRequest(`config.${key}: expected one of ${values.join(', ')}`);
      continue;
    }
    if (typeof value !== 'number' || !Number.isInteger(value))
      throw badRequest(`config.${key}: expected a whole number`);
    if ((o.min !== null && value < o.min) || (o.max !== null && value > o.max))
      throw badRequest(`config.${key}: expected ${o.min ?? '…'} to ${o.max ?? '…'}`);
  }
}

export function automationRoutes(deps: AutomationRouteDeps) {
  const r = new Hono<AppEnv>();
  const { runner } = deps;

  const checkCron = (cron: string) => {
    const problem = scheduleProblem(cron);
    if (problem) throw badSchedule(cron, problem);
  };

  /** What your own automation points at must exist now (it is checked again when it runs). */
  const checkTargets = async (kind: UserAutomationKind, config: Record<string, unknown>) => {
    if (hasNul(config)) throw badRequest('config: contains a NUL character');
    const out = config.output as
      | { kind?: string; thread_id?: string | null; notebook_id?: string }
      | undefined;
    if (out?.kind === 'one_thread' && out.thread_id && deps.threadExists) {
      if (!(await deps.threadExists(out.thread_id))) throw notFound('That thread');
    }
    if (out?.kind === 'notebook_note') {
      if (deps.notebookExists && !(await deps.notebookExists(String(out.notebook_id))))
        throw notFound('That notebook');
      // A note's notebook decides what the run may use, so it is also what the answer is grounded in.
      config.notebook_id = out.notebook_id;
    }
    const nb = typeof config.notebook_id === 'string' ? config.notebook_id : null;
    if (nb && deps.notebookExists && !(await deps.notebookExists(nb))) throw notFound('That notebook');
    if (kind === 'run_flow' && deps.flowExists && !(await deps.flowExists(String(config.flow_id))))
      throw notFound('That flow');
    const model = typeof config.model === 'string' ? config.model : null;
    // PV2a: an automation is work nobody watches; a plan for interactive use only is refused, in its maker's terms.
    const refused = model ? (deps.interactiveOnly?.(model) ?? null) : null;
    if (refused) throw refused;
    if (model && deps.registry) {
      const m = deps.registry.get(model);
      if (!m) throw notFound(`The model ${model}`);
      if (!canChat(m))
        throw new AncileError({
          code: 'model.not_chat',
          title: `${m.display_name} can't answer messages`,
          hint: 'It is an embedding or rerank model. Pick a chat model.',
          status: 422,
          errorClass: 'permanent',
        });
    }
  };

  const viewOr404 = async (id: string) => {
    const v = await runner.view(id);
    if (!v) throw notFound('That automation');
    return v;
  };

  r.get('/automations', async (c) => c.json({ items: await runner.views(), next_cursor: null }));

  /** Make one of your own: every check the route makes, then the runner. The schedule surface (DI3f) calls this too. */
  const createOwn = async (req: z.output<typeof CreateAutomationRequest>, owner: OwnerAction) => {
    // A3: a schedule or an event, never both and never neither.
    const hasTrigger = (req.config as { trigger?: unknown }).trigger !== undefined;
    if (!!req.cron === hasTrigger)
      throw badRequest(
        hasTrigger
          ? 'Pick a schedule or an event, not both.'
          : 'Pick when it starts: a schedule, or an event to listen for.',
      );
    if (req.cron) checkCron(req.cron);
    const tnb = (req.config as { trigger?: { notebook_id?: string | null } }).trigger?.notebook_id;
    if (tnb && deps.notebookExists && !(await deps.notebookExists(tnb))) throw notFound('That notebook');
    await checkTargets(req.kind, req.config as Record<string, unknown>);
    // SC3b: a goal that reads as harm is refused here, with the reason and a way to say what it is for.
    const check = deps.harm
      ? await checkAutomationAtSave(deps.harm, {
          kind: req.kind,
          title: req.title,
          config: req.config as Record<string, unknown>,
          safety: req.safety,
        })
      : null;
    const v = await runner.create(
      {
        kind: req.kind,
        title: req.title,
        cron: req.cron ?? null,
        config: req.config,
        enabled: req.enabled,
      },
      owner,
    );
    if (deps.harm) await keepCheck(deps.harm, v.id, check);
    return v;
  };

  r.post('/automations', async (c) => {
    const req = await body(c, CreateAutomationRequest);
    return c.json(await createOwn(req, ownerOf(c, AUTOMATION_OWNER)), 201);
  });

  // DI3f: the schedule surface makes, tries and takes back an automation through these same functions.
  lastingHub.automations = {
    zone: runner.zone,
    create: (req, owner) => createOwn(CreateAutomationRequest.parse(req), owner),
    remove: async (id, owner) => void (await runner.remove(id, owner)),
    view: async (id) => (await runner.view(id)) ?? null,
    test: (subject) => testRun(subject, { ...deps.testRun }),
    notebookTitle: async (id) => (await deps.testRun?.notebookTitle?.(id)) ?? null,
  };

  r.patch('/automations/:id', async (c) => {
    const req = await body(c, UpdateAutomationRequest);
    const view = await viewOr404(c.req.param('id'));
    if (view.trigger === 'event' && req.cron !== undefined) throw eventDriven(view);
    // Nothing that cannot run is switched on; set it up first.
    if (req.enabled === true && view.setup) throw notSetUp(view);
    if (req.cron !== undefined) checkCron(req.cron);
    let config: Record<string, unknown> | undefined;
    if (view.origin === 'user') {
      if (req.config !== undefined) {
        const kind = view.kind as UserAutomationKind;
        const parsed = UserAutomationConfig[kind].safeParse(req.config);
        if (!parsed.success) {
          const first = parsed.error.issues[0];
          throw badRequest(
            first ? `config.${first.path.join('.')}: ${first.message}` : 'config does not match',
          );
        }
        config = parsed.data as Record<string, unknown>;
        await checkTargets(kind, config);
      }
    } else {
      if (req.title !== undefined) throw badRequest('title: a built-in automation keeps its name');
      if (req.config !== undefined) {
        checkOptions(view.options, req.config);
        config = { ...view.config, ...req.config };
        const problem = builtinConfigProblem(view.id, config);
        if (problem) throw badRequest(problem);
      }
    }
    // SC3b: a changed goal (title or prompt) of your own automation is checked again, as at save.
    let check: Awaited<ReturnType<typeof checkAutomationAtSave>> | undefined;
    if (
      deps.harm &&
      view.origin === 'user' &&
      (req.title !== undefined || config !== undefined || req.safety)
    )
      check = await checkAutomationAtSave(deps.harm, {
        kind: view.kind,
        title: req.title ?? view.title,
        config: config ?? view.config,
        safety: req.safety,
      });
    await runner.edit(
      view.id,
      {
        ...(req.enabled !== undefined && { enabled: req.enabled }),
        ...(req.cron !== undefined && { cron: req.cron }),
        ...(req.title !== undefined && { title: req.title }),
        ...(config && { config }),
      },
      ownerOf(c, AUTOMATION_OWNER),
    );
    if (deps.harm && check !== undefined) await keepCheck(deps.harm, view.id, check);
    return c.json(await viewOr404(view.id));
  });

  r.post('/automations/:id/reset', async (c) => {
    const view = await viewOr404(c.req.param('id'));
    if (view.origin !== 'builtin')
      throw new AncileError({
        code: 'automation.no_default',
        title: 'Only built-in automations have a default',
        hint: 'Edit this one instead, or delete it.',
        status: 422,
        errorClass: 'permanent',
      });
    await runner.reset(view.id, ownerOf(c, AUTOMATION_OWNER));
    return c.json(await viewOr404(view.id));
  });

  r.post('/automations/:id/test', async (c) => {
    const view = await viewOr404(c.req.param('id'));
    const test = view.origin === 'builtin' ? deps.tests?.[view.id] : undefined;
    if (!test)
      throw new AncileError({
        code: 'automation.no_test',
        title: `${view.title} has no test`,
        hint: 'Run it now instead, and read what it did on its card.',
        status: 422,
        errorClass: 'permanent',
      });
    const raw: unknown = await c.req.json().catch(() => ({}));
    const req = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    return c.json(await test(req));
  });

  // A3: what would it do? Changes nothing, calls no model, so it is safe at any time.
  r.post('/automations/:id/test-run', async (c) => {
    const view = await viewOr404(c.req.param('id'));
    if (view.origin !== 'user')
      throw new AncileError({
        code: 'automation.no_test',
        title: `${view.title} has no test run`,
        hint: 'Built-in jobs have a Test button where one applies. Run it now to see what it does.',
        status: 422,
        errorClass: 'permanent',
      });
    const req = await body(c, TestRunRequest);
    return c.json(await testRun({ ...view, id: view.id }, { ...deps.testRun }, req.event));
  });

  r.delete('/automations/:id', async (c) => {
    const view = await viewOr404(c.req.param('id'));
    if (view.origin !== 'user')
      throw new AncileError({
        code: 'automation.builtin',
        title: `${view.title} is built in and can't be deleted`,
        hint: 'Switch it off instead, or reset it to default.',
        status: 422,
        errorClass: 'permanent',
      });
    await runner.remove(view.id, ownerOf(c, AUTOMATION_OWNER));
    return c.body(null, 204);
  });

  r.post('/automations/:id/run', async (c) => {
    const id = c.req.param('id');
    const status = await runner.runNow(id);
    if (status === 'unknown') throw notFound('That automation');
    if (status === 'not_set_up') throw notSetUp(await viewOr404(id));
    if (status === 'busy')
      throw new AncileError({
        code: 'automation.busy',
        title: 'It is running already',
        hint: 'Wait for it to finish.',
        status: 409,
        errorClass: 'permanent',
      });
    return c.json(await viewOr404(id));
  });

  return r;
}
