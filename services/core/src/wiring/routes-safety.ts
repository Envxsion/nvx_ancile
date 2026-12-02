/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the routes for safety caps, cases and autonomy
 *           |  tiers
 *  Ref      |  LF1 Â· moved out of main.ts unchanged Â· SC3a Â· SC11 Â·
 *           |  R1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Mount the routes for the harm caps the person can raise,
 *           |  the 'this was wrong' cases made from logged decisions,
 *           |  and the autonomy tiers with Auto review.
 *  How      |  A case is redacted before it is written, and a scope
 *           |  that cannot be read counts as private.
 *  Note     |  The permission routes stay in main(), which holds the
 *           |  one place the approval answer is bound.
 * ------------------------------------------------------------------
 */

import { resolve } from 'node:path';
import type { Hono } from 'hono';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import { pgDecisionReads } from '../cases/pg';
import { caseRoutes } from '../cases/routes';
import { CaseStore } from '../cases/store';
import type { loadEnv } from '../env';
import { type AutoReviewSettings, autonomyRoutes } from '../permissions/autonomy-routes';
import { type SafetyCapsStore, safetyCapsRoutes } from '../permissions/harm';
import type { PgPermissionStore } from '../permissions/store';
import type { Autonomy } from '../permissions/tiers';
import type { ScopeRef, ScopeResolver } from '../scopes';
import type { PgThreadRepo } from '../threads/repo';

export function wireSafetyRoutes(d: {
  safetyCaps: SafetyCapsStore;
  env: ReturnType<typeof loadEnv>;
  sql: Sql;
  threads: PgThreadRepo;
  scopes: ScopeResolver;
  autonomy: Autonomy;
  autoReviewSettings: AutoReviewSettings;
  privateOf: (ref: ScopeRef) => Promise<boolean>;
  permissions: PgPermissionStore;
}): Hono<AppEnv>[] {
  const { safetyCaps, env, sql, threads, scopes, autonomy, autoReviewSettings, privateOf, permissions } = d;
  return [
    safetyCapsRoutes(safetyCaps),
    // SC11: "This was wrong" turns a logged decision into a redacted case (no policy changes here).
    caseRoutes(
      new CaseStore({
        dir: resolve(env.ANCILE_DATA_DIR, 'cases'),
        ...pgDecisionReads(sql, {
          notebookOf: async (threadId) => (await threads.getThread(threadId))?.notebook_id ?? null,
          privateOf: async ({ threadId, notebookId }) =>
            (await scopes.effective({ threadId, notebookId }).catch(() => null))?.private ?? true,
        }),
      }),
    ),
    // R1: the autonomy tiers and Auto review you configure.
    autonomyRoutes({
      autonomy,
      review: autoReviewSettings,
      privateOf,
      notebookOf: async (threadId) => (await threads.getThread(threadId))?.notebook_id ?? null,
      recentDecisions: async (limit) =>
        (await permissions.listDecisions(limit)).map((d) => ({
          action: d.action,
          resource: d.resource,
          outcome: d.outcome,
        })),
    }),
  ];
}
