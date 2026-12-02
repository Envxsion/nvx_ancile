/**
 * ------------------------------------------------------------------
 *  Title    |  The options an in-memory Core takes
 *  Ref      |  LF1 · moved out of harness.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Name every switch and stand-in a test can hand the
 *           |  harness: models, memory, fact-checks, automations, the
 *           |  task state and the rest.
 *  How      |  A plain interface. Every field is optional; the harness
 *           |  reads each one where it builds the part it belongs to.
 *  Note     |  Types only, so importing this file starts nothing.
 *           |  harness.ts re-exports HarnessOptions.
 * ------------------------------------------------------------------
 */

import type { AnswerEffort, ModelConfig } from '@nvx/contracts';
import type { JobSpec, RunnerExtras } from '../../src/automations/runner';
import type { ContextCompilerDeps } from '../../src/context-compiler/service';
import type { FactcheckDeps, startFactcheck } from '../../src/factcheck/handler';
import type { trustRoutes } from '../../src/factcheck/routes';
import type { SelectionDeps } from '../../src/factcheck/selection';
import type { KnowledgeClient } from '../../src/knowledge/client';
import type { PolicyEvaluator } from '../../src/permissions/decide';
import type { McpReach } from '../../src/privacy/mcp';
import type { ProviderTester } from '../../src/setup/routes';
import type { TaskStateHarnessOptions } from './task-state';

export interface HarnessOptions {
  /** Which lab sessions the gateway's key may spend for (absent: none, as when no lab run is going). */
  labCallers?: import('../../src/app').LabCallers;
  scopes?: import('../../src/scopes').ScopeResolver;
  /** More service-token routes under /internal/v1 (a test of a route only the desktop host calls). */
  internalRoutes?: import('hono').Hono<import('../../src/app').AppEnv>[];
  /** The notebooks that exist, as far as the thread routes can tell (absent: not checked). */
  threadNotebooks?: string[];
  /** Notebook retrieval for grounded turns. */
  retriever?: import('../../src/conductor/retrieval').Retriever;
  /** How many sources the turn's notebook has (absent: unknown, so it is searched). */
  sourceCount?: number;
  /** Whether a repository is registered (git tools are offered only then; absent: yes). */
  hasRepos?: boolean;
  /** RL6: store large tool results aside (limit in characters; default 16,000) and offer tool_result_fetch. */
  toolResults?: { limit?: number; ids?: () => string };
  /** TX1: the Saver's mode for every thread (needs toolResults, which holds each fold's full text). */
  saver?: { mode: import('../../src/saver/fold').SaverMode };
  /** DR1: how often a streaming answer is saved to its row (ms). Absent: the default, 2.5 s. */
  partialMs?: number;
  /** MC4, TD1: tools on demand, over the harness's settings. `visible` lists a tool for a notebook or not. */
  toolDemand?: { visible?: import('../../src/tools/demand').Visible };
  /** Tools registered beside the built-in fs tools. */
  extraTools?: import('../../src/tools/registry').ToolSpec[];
  extraRoutes?: import('hono').Hono<import('../../src/app').AppEnv>[];
  /** RF1a: the efficiency layer's hooks on the turn loop (the stuck check, lean context). */
  efficiency?: import('../../src/efficiency/hooks').TurnEfficiency;
  /** S1: how a notebook's sources reach the model (default: follows the model). */
  sourcesMode?: (notebookId: string) => Promise<import('@nvx/contracts').SourcesMode | null>;
  /** S1: whether the thread has a source it may read (absent: yes, so the source tools are offered). */
  hasSources?: (q: { notebookId: string | null; threadId: string }) => Promise<boolean>;
  /** S2: the block of "Always include" sources for a thread's notebook. */
  alwaysInclude?: (q: { notebookId: string; threadId: string }) => Promise<string>;
  /** Context links a turn reads through (docs/notebooks.md). */
  links?: { forTurn(threadId: string): Promise<import('../../src/links/service').TurnLinks> };
  models?: ModelConfig[];
  taskClasses?: Record<string, string[]>;
  offline?: boolean;
  cedar?: Record<string, string>;
  /** A policy evaluator of the test's own (one that can change its mind while a run waits). */
  policy?: PolicyEvaluator;
  tester?: ProviderTester;
  /** Called when a provider's key is saved in setup (the first model check). */
  onKeySaved?: (provider: string) => void;
  /** What Ollama has pulled (the registry asks it); absent: never asked. */
  ollamaTags?: () => Promise<string[] | null>;
  /** A real git memory repository (seeded from memory-template/) and its routes. */
  memory?: boolean;
  /** Memory export and import: the notebooks there are, and those whose scope keeps memory out. */
  memoryNotebooks?: import('../../src/memory/transfer').TransferNotebook[];
  /** Memory's clock, to age watch items (M8). */
  memoryNow?: () => Date;
  /** Look a notebook up by id; the default always finds one. null means it was deleted. */
  memoryNotebook?: (id: string) => Promise<{ id: string; slug: string; title: string } | null>;
  memoryReadOnly?: string[];
  /** Model catalogues for Settings → Models (recorded fixtures). */
  catalogue?: import('../../src/gateway/catalogue').CatalogueSource;
  /** The clock the usage report cuts its range with. */
  now?: () => number;
  /** Knowledge's /evidence for fact-checks; without it, every claim lacks evidence. */
  kn?: Pick<KnowledgeClient, 'post'>;
  /** Extra dependencies for whole-answer fact-checks (scope, web search, the gate). */
  factcheck?: Partial<FactcheckDeps>;
  /** Extra dependencies for checking a highlighted claim (scope, web search, sandbox). */
  selection?: Partial<SelectionDeps>;
  /** Extra dependencies for the trust routes: mission-critical choice, the verdict cache (TR3, SI1). */
  trust?: Partial<Parameters<typeof trustRoutes>[0]>;
  /** Whether a fact-check may use the web (FC4). */
  webFor?: NonNullable<Parameters<typeof startFactcheck>[0]['webFor']>;
  /** What became of cited sources (track G): citations' states and a re-run's previous score. */
  integrity?: import('../../src/knowledge/integrity').SourceIntegrity;
  /** Notebooks in grounded mode: their answers are fact-checked when they finish. */
  grounded?: string[];
  /** Phase 5 operations: logs, traces and replay, MCP server and its apps. */
  ops?: boolean;
  /** Flows: spend so far this month, for rule tests. */
  monthSpendUsd?: number;
  /** Settings → API keys: environment overrides, the service check, RunPod via a Controller. */
  credentials?: {
    env?: Record<string, string | undefined>;
    serviceCheck?: import('../../src/credentials/routes').ServiceCheck;
    cloudflareCheck?: import('../../src/credentials/routes').CloudflareCheck;
    runpod?: import('../../src/credentials/routes').CredentialRouteDeps['runpod'];
  };
  /** CA2: the per-family switch for the end-of-request layout (default on for every family). */
  endContext?: (family: string) => boolean | Promise<boolean>;
  /** HO2b: the task state over memory stores (renderer, routes, refresh, merge); `private` threads are private. */
  taskState?: TaskStateHarnessOptions;
  /** CA6a: the check before every chat send (cache/prefix/guard.ts), to see what a real turn's start does. */
  prefixGuard?: import('../../src/cache/prefix/guard').PrefixGuard;
  /** The conductor's engine hook (thread and notebook instructions, a persona), as main.ts wires it. */
  engineContext?: import('../../src/conductor/pipeline').EngineContextHook;
  /** M11: the context compiler over a memory receipt store (true), or with these parts of its own. */
  contextCompiler?: boolean | Partial<ContextCompilerDeps>;
  /** The built-in automations' switches the features read (Name new threads, Suggest a branch, …). */
  switches?: import('../../src/automations/settings').JobSwitches;
  /** CH7: where notes added while a model works are taken (Pro's route offers them). */
  steer?: import('../../src/conductor/steer').SteerBus;
  /** EN1 (Pro): the effort a notebook default or auto effort chooses for a turn whose thread chose none. */
  effortFor?: (q: import('../../src/conductor/pipeline').EffortQuery) => Promise<AnswerEffort | null>;
  /** ST1b: the settings routes and the recorder for held settings, over stand-in modules (support/held.ts). */
  held?: boolean;
  /** PF1: the per-notebook tool-server list route, over these servers and notebooks. */
  privateMcp?: { specs: Record<string, McpReach>; notebooks: string[] };
  /** Automations: built-in jobs and their extras (setup, options, more handlers). */
  automations?: {
    jobs?: Record<string, JobSpec>;
    handlers?: Record<string, import('../../src/automations/runner').JobHandler>;
    extras?: RunnerExtras;
    notebooks?: string[];
  };
}
