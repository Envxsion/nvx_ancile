/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the efficiency layer and Auto's morning summary
 *  Ref      |  RF1a Â· RF1b Â· RF1c Â· AZ1 Â· moved out of main.ts
 *           |  unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the stuck check, lean context, the plan, build,
 *           |  review and budget presets, the weekly retrospective, and
 *           |  the once-a-day notice of what Auto decided.
 *  How      |  Each part reads its own switch when it runs (Settings,
 *           |  Models, Spend and limits). The retrospective looks once
 *           |  an hour whether a week has passed, and the summary looks
 *           |  once an hour whether it is after the morning hour.
 *  Note     |  The settings service is built later in main(), so it is
 *           |  handed over as a getter and read when a part runs.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import { toolsInScope } from '../conductor/epoch';
import type { Owner } from '../db/bootstrap';
import type { DecisionRouter } from '../decisions/router';
import { LeanContext } from '../efficiency/lean-context';
import { Presets } from '../efficiency/presets';
import { prefApplier, Retro } from '../efficiency/retro';
import { PgLeanStore } from '../efficiency/store';
import { StuckCheck } from '../efficiency/stuck-check';
import { answerRows } from '../efficiency/value-map';
import { isLocalModel } from '../engines/select';
import type { PgEventBus } from '../events/bus';
import { canChat, type ModelRegistry } from '../gateway/registry';
import type { JobModels } from '../jobs/store';
import { MorningSummary } from '../permissions/autoSummary';
import type { PgPermissionStore } from '../permissions/store';
import type { Autonomy } from '../permissions/tiers';
import type { SettingsService } from '../preferences/service';
import type { ScopeResolver } from '../scopes';
import type { PgScopeStore } from '../scopes/store';
import type { PgSettings } from '../settings';
import type { SignalService } from '../signals/service';
import type { ToolRegistry } from '../tools/registry';

export function wireEfficiency(d: {
  preferences: () => SettingsService;
  settings: PgSettings;
  jobModels: JobModels;
  registry: ModelRegistry;
  decisions: DecisionRouter;
  scopes: ScopeResolver;
  signalLayer: SignalService;
  sql: Sql;
  tools: ToolRegistry;
  autonomy: Autonomy;
  owner: Owner;
  scopeStore: PgScopeStore;
  permissions: PgPermissionStore;
  events: PgEventBus;
}) {
  const {
    preferences,
    settings,
    jobModels,
    registry,
    decisions,
    scopes,
    signalLayer,
    sql,
    tools,
    autonomy,
    owner,
    scopeStore,
    permissions,
    events,
  } = d;
  // RF1a: the efficiency layer, part 1. The stuck check asks DM1's decision models (a private notebook only one on
  // this computer); lean context follows the tier (R1) and never changes a private notebook without asking.
  // Settings â€º Models â€º Spend and limits: each part can be switched off (read when used; absent or unreadable: on).
  const efficiencyOn = async (key: 'advanced.stuckCheck' | 'advanced.leanContext' | 'advanced.retro') =>
    (await preferences().get('everywhere')).values[key] !== false;
  // RF1b: Plan, Build, Review and Budget. A model is a pick when it can answer now and is a chat model.
  const presets = new Presets({
    settings,
    jobs: jobModels,
    models: () =>
      registry
        .all()
        .filter((m) => registry.status(m) === 'ready' && canChat(m))
        .map((m) => ({
          id: m.id,
          name: m.display_name,
          billing: isLocalModel(m)
            ? ('local' as const)
            : m.provider === 'claude_code'
              ? ('plan' as const)
              : ('key' as const),
          ready: true,
          tools: m.capabilities.includes('tools'),
        })),
  });
  void presets.load().catch(() => undefined);
  const stuckCheck = new StuckCheck({
    reviewer: () => presets.reviewer(),
    decider: decisions,
    privateOf: async (q) => (await scopes.effective(q)).private === true,
    signals: signalLayer,
    enabled: () => efficiencyOn('advanced.stuckCheck'),
  });
  const leanContext = new LeanContext({
    store: new PgLeanStore(sql),
    tools: (notebookId) => toolsInScope(tools.list(), notebookId),
    tierOf: async ({ notebookId, threadId }) => {
      const priv = (await scopes.effective({ notebookId, threadId })).private === true;
      return { tier: autonomy.for({ notebookId, threadId, private: priv }).tier, private: priv };
    },
    signals: signalLayer,
    enabled: () => efficiencyOn('advanced.leanContext'),
  });
  // RF1c: the weekly "What I'd change". A pass is rules over your own answers (no model), at most one a week;
  // a change is applied only when accepted (in Auto, when it spends no more), and every one has Undo.
  const retro = new Retro({
    settings,
    tier: async () => autonomy.for({ notebookId: null, threadId: null, private: false }).tier,
    enabled: () => efficiencyOn('advanced.retro'),
    appliers: {
      summarise_early: prefApplier(() => preferences(), 'advanced.plannedCompaction', true),
      cheaper_background: {
        apply: async () => {
          await presets.act({ action: 'turn_on', preset: 'budget' });
          return null;
        },
        undo: async () => {
          await presets.act({ action: 'turn_off', preset: 'budget' });
        },
      },
    },
    evidence: async () => {
      const answers = await answerRows({
        sql,
        workspaceId: owner.workspaceId,
        privateOf: async (ids) => {
          const out = new Set<string>();
          for (const id of ids) if (await scopeStore.isPrivate(id).catch(() => true)) out.add(id);
          return out;
        },
      });
      const background = await sql<{ purpose: string; usd: number; calls: number }[]>`
        select purpose, coalesce(sum(cost_usd), 0)::float8 as usd, count(*)::int as calls
        from core.model_calls
        where workspace_id = ${owner.workspaceId} and at > now() - interval '28 days'
          and purpose not in ('chat', 'flow', 'efficiency')
        group by purpose`;
      return {
        answers,
        background: [...background],
        backgroundDays: 28,
        prefs: {
          plannedCompaction:
            (await preferences().get('everywhere')).values['advanced.plannedCompaction'] !== false,
          budgetOn: (await presets.view()).budget.on,
        },
        nameOf: (id) => registry.get(id)?.display_name ?? null,
      };
    },
  });
  void retro.load().catch(() => undefined);
  // Background: look once an hour whether a week has passed; the pass itself is cheap and runs once a week.
  const retroTimer = setInterval(() => void retro.tick(), 3_600_000);
  retroTimer.unref();
  // AZ1: Auto never asks, so once a day, after the morning hour, one notice says what it decided and why (the list
  // is behind it). Nothing decided, nothing said.
  const autoSummary = new MorningSummary({
    store: permissions,
    settings,
    notify: (n) =>
      events.publish({
        type: 'notification',
        id: n.id,
        level: 'info',
        title: n.title,
        body: n.body,
        action: { label: 'See what Auto decided', href: '/settings/privacy' },
        category: 'health',
      }),
  });
  const autoSummaryTimer = setInterval(() => void autoSummary.tick().catch(() => undefined), 3_600_000);
  autoSummaryTimer.unref();
  void autoSummary.tick().catch(() => undefined);
  return { presets, stuckCheck, leanContext, retro, autoSummary };
}
