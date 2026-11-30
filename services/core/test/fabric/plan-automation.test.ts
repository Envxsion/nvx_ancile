/**
 * PV2a: the scheduler refuses a plan whose terms allow only interactive use, and says why in PV2 §3's
 * words: at save (the dialog shows the error) and at run time (a verdict can tighten after a save: nothing
 * starts and the card says the sentence). A plan any work may use, and a key, run as before. Offline only.
 */
import { planRefusalWords } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { CATALOGUE } from '../../src/acp/catalog';
import { automationRoutes } from '../../src/automations/routes';
import { AutomationRunner, MemoryAutomationStore } from '../../src/automations/runner';
import { userJobs } from '../../src/automations/userJobs';
import {
  interactiveOnly,
  interactiveOnlyPlanOf,
  type PlanGateDeps,
  planGate,
} from '../../src/fabric/plan-gate';
import { PlanBook } from '../../src/fabric/verdicts';
import { errorHandler } from '../../src/obs/errors';
import { MemoryRunStore } from '../../src/runs/store';
import { MemorySettings } from '../../src/settings';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { ownerMiddleware, testOwnerAction } from '../support/ownerAction';

async function gateDeps(): Promise<PlanGateDeps & { book: PlanBook }> {
  const book = new PlanBook({ settings: new MemorySettings() });
  await book.load();
  return {
    book,
    billingOf: (id) => CATALOGUE.find((d) => d.id === id)?.billing ?? null,
    planOfModel: (id) => (id === 'zai/glm-5' ? 'zai' : null),
  };
}

const KIMI_LINE =
  "This automation can't use the Kimi plan: Kimi allows only interactive use. Choose a key or another plan.";

describe('which plans work nobody watches may not use', () => {
  it('Kimi, Qwen and Z.ai are for interactive use; Copilot, Codex and a key are not limited', async () => {
    const d = await gateDeps();
    expect(interactiveOnlyPlanOf(d, 'acp/kimi')?.id).toBe('kimi');
    expect(interactiveOnlyPlanOf(d, 'acp/qwen')?.id).toBe('qwen');
    expect(interactiveOnlyPlanOf(d, 'zai/glm-5')?.id).toBe('zai');
    expect(interactiveOnlyPlanOf(d, 'acp/copilot')).toBeNull();
    expect(interactiveOnlyPlanOf(d, 'acp/codex')).toBeNull();
    // An engine that bills a key carries no plan, whatever its maker's plans say.
    expect(interactiveOnlyPlanOf(d, 'acp/deepseek')).toBeNull();
    expect(interactiveOnlyPlanOf(d, 'anthropic/claude-sonnet-5-5')).toBeNull();
    expect(interactiveOnlyPlanOf(d, null)).toBeNull();
  });
});

describe('the scheduler refuses an interactive-only plan for an automation', () => {
  it('at run time: nothing starts, and the card says why in the maker’s terms', async () => {
    const d = await gateDeps();
    const repo = new MemoryThreadRepo();
    const runs = new MemoryRunStore();
    const store = new MemoryAutomationStore();
    const now = new Date('2026-11-08T09:00:00+11:00');
    const handlers = userJobs({
      turn: { repo, runs, worker: { kick() {} }, registry: {} as never },
      workspaceId: 'wsp_test',
      now: () => now,
      interactiveOnly: (m) => {
        const p = interactiveOnlyPlanOf(d, m);
        return p ? planRefusalWords(p) : null;
      },
    });
    const runner = new AutomationRunner({}, {}, store, () => now, { userHandlers: handlers, zone: 'UTC' });
    const a = await runner.create(
      {
        kind: 'ask_model',
        title: 'Morning brief',
        cron: '0 9 * * *',
        config: { prompt: 'What changed?', notebook_id: null, model: 'acp/kimi' },
        enabled: true,
      },
      testOwnerAction(),
    );
    await runner.runNow(a.id);
    const view = (await runner.views()).find((v) => v.id === a.id);
    expect(view?.last_detail).toBe(KIMI_LINE);
    expect(view?.last_status).toBe('skipped');
    // No thread and no run were made: nothing was sent to the plan.
    expect([...repo.threads.values()]).toHaveLength(0);
    expect([...runs.runs.values()]).toHaveLength(0);
  });

  it('at save: the dialog gets the refusal with what to do', async () => {
    const d = await gateDeps();
    const runner = new AutomationRunner({}, {}, new MemoryAutomationStore(), undefined, {});
    const app = new Hono();
    app.onError(errorHandler);
    app.use('*', ownerMiddleware);
    app.route(
      '/',
      automationRoutes({
        runner,
        interactiveOnly: (m) => {
          const p = interactiveOnlyPlanOf(d, m);
          return p ? interactiveOnly(p) : null;
        },
      }) as unknown as Hono,
    );
    const res = await app.request('/automations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'ask_model',
        title: 'Hourly note',
        cron: '0 * * * *',
        config: { prompt: 'Summarise the week', model: 'acp/qwen' },
      }),
    });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; title: string; hint: string } };
    expect(body.error).toMatchObject({
      code: 'plans.interactive_only',
      title: "This automation can't use the Qwen plan",
      hint: 'Qwen allows only interactive use. Choose a key or another plan.',
    });
  });
});

describe('an engine’s plan, where work starts', () => {
  it('refuses until you confirm the terms, then lets it start', async () => {
    const d = await gateDeps();
    const gate = planGate(d);
    expect(() => gate('kimi')).toThrow(expect.objectContaining({ code: 'plans.not_confirmed' }));
    await d.book.confirm('kimi', '2026-10-25');
    expect(() => gate('kimi')).not.toThrow();
    // An engine that bills a key is not a plan: nothing to confirm.
    expect(() => gate('deepseek')).not.toThrow();
  });
});
