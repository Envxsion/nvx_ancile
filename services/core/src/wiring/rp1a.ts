/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the repository workspace (RP1a)
 *  Ref      |  DESIGN.md §17 · spec RP1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the repository service, its tools and GitHub
 *           |  access in one call, so main.ts
 *           |  holds one line for them, and give the service the one
 *           |  thing it reads from elsewhere: the model a run used.
 *  How      |  `runModelOf` looks the model up in the run's own answer
 *           |  messages first, then in the run ledger and the calls
 *           |  that are not chat answers. A failed lookup is a null,
 *           |  never an error: History then shows the run without a
 *           |  model.
 *  Note     |  Moved out of main.ts unchanged except for the model
 *           |  lookup.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import type { EventBus } from '../events/bus';
import { GhCliClient, GitHubAccessor, GitHubRestClient, savedToken } from '../repos/github';
import { RepoService } from '../repos/service';
import { repoTools } from '../repos/tools';
import type { SecretStore } from '../secrets';
import type { SettingsStore } from '../settings';
import { overrideFor, type ToolRegistry } from '../tools/registry';

/** The model a run answered with, from the run records; null when they hold none (yet). */
export function runModelOf(sql: Sql): (runId: string) => Promise<string | null> {
  return async (runId) => {
    const answer = await sql<{ model_id: string | null }[]>`
      select model_id from core.messages
      where run_id = ${runId} and model_id is not null order by created_at desc limit 1`;
    if (answer[0]?.model_id) return answer[0].model_id;
    const ledger = await sql<{ model: string | null }[]>`
      select models ->> 0 as model from core.run_ledger where run_id = ${runId}`;
    if (ledger[0]?.model) return ledger[0].model;
    const call = await sql<{ model_id: string | null }[]>`
      select model_id from core.model_calls
      where run_id = ${runId} and model_id is not null order by id desc limit 1`;
    return call[0]?.model_id ?? null;
  };
}

/** Repositories (DESIGN §17): git folders, their state, and gated git and GitHub tools. */
export async function wireRepos(d: {
  settings: SettingsStore;
  bus: EventBus;
  sql: Sql;
  secrets: SecretStore;
  tools: ToolRegistry;
  /** The loaded config: config/tools.yaml can set a tier or turn a tool off. */
  config: { tools?: { tools?: Parameters<typeof overrideFor>[0] } | null };
}): Promise<{ repos: RepoService; github: GitHubAccessor }> {
  const repos = new RepoService({ settings: d.settings, bus: d.bus, modelOfRun: runModelOf(d.sql) });
  await repos.load();
  repos.start();
  const github = new GitHubAccessor(new GhCliClient(), new GitHubRestClient(savedToken(d.secrets)));
  for (const t of repoTools(repos, github)) d.tools.register(t, overrideFor(d.config.tools?.tools, t.action));
  return { repos, github };
}
