/**
 * ------------------------------------------------------------------
 *  Title    |  Core entry point
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Boot in an order that fails early and clearly:
 *           |  environment â†’ tracing â†’ database (with retry) â†’
 *           |  backup and migrations (db/prepare.ts; a database it
 *           |  cannot safely open shows the start-up screen instead,
 *           |  system/startup.ts) â†’ owner â†’ configuration â†’ secrets and
 *           |  models â†’ permissions â†’ run worker â†’ supervisor â†’ HTTP.
 *           |  Boot tests have already run (scripts/boot.mjs) before
 *           |  this process is started in strict mode.
 *           |  `--preflight` (the desktop app, before Knowledge
 *           |  migrates): check and back up only, then exit 0, or 3
 *           |  for a newer database, 4 for anything else that stops.
 *  Note     |  A stray rejected promise is logged, not fatal: one bad
 *           |  background write must not take every open answer down.
 *           |  An uncaught exception is logged and exits (state may be
 *           |  broken); the supervisor or the dev runner restarts Core.
 * ------------------------------------------------------------------
 */

import { randomBytes } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { homedir as osHomedir, totalmem as osTotalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import {
  AncileError,
  CLAUDE_CODE_PROVIDER,
  DecisionRouteId,
  isClaudeCodeModel,
  type OcrSettings,
  type OcrView,
  type PermissionPreset,
  PRESET_OF_TIER,
  planRefusalWords,
  readPreset,
  type SearchResponse,
  type TierPreset,
  tierOfPreset,
} from '@nvx/contracts';
import { CircuitBreaker } from '@nvx/resilience';
import { ulid } from 'ulid';
import { AcpLive } from './acp/live';
import { EngineRegistry } from './acp/registry';
import { acpEngineRoutes, engineKeySource, PgEngineState } from './acp/routes';
import { denyHost } from './acp/signin';
import { createActivity } from './activity';
import { activityRoutes } from './activity/routes';
import { createApp } from './app';
import { attachmentRoutes } from './attachments/routes';
import { AttachmentService } from './attachments/service';
import {
  AutomationRunner,
  awaitAnswer,
  builtinOptions,
  jobSetup,
  memoryCaptureLink,
  PgAutomationStore,
  scheduledJobs,
  testMemoryPush,
  userJobs,
} from './automations';
import { scheduleRoutes } from './automations/comingUp';
import { automationRoutes } from './automations/routes';
import { BuiltinSettings, KnowledgeSync } from './automations/settings';
import { automationActions, startEventTriggers, withFactFailed } from './automations/wiring';
import { appVersion, chosenTier, RELEASE_BUILD, telemetryEndpoint, trustedKeys } from './build';
import { pgDecisionReads } from './cases/pg';
import { caseRoutes } from './cases/routes';
import { CaseStore } from './cases/store';
import { chatImportRoutes } from './chatimport/routes';
import { ChatImportService } from './chatimport/service';
import { PgChatImportStore } from './chatimport/store';
import { createClaudeCode } from './claudecode';
import { ClaudeCodeFolderTrust } from './claudecode/folder-trust';
import { ClaudeCodeLive, nativeProbe } from './claudecode/live';
import { ClaudeCodeMcpList } from './claudecode/mcp-list';
import { ClaudeCodeMcpManage } from './claudecode/mcp-manage';
import { ClaudeMcpEndpoint } from './claudecode/mcp-server';
import { claudeConfigDir } from './claudecode/paths';
import { PlanLimits } from './claudecode/plan-limits';
import { PgPlanSampleStore, PlanSamples } from './claudecode/plan-samples';
import { claudeCodeRoutes } from './claudecode/routes';
import { PgRepoPairStore, SameRepoFinder } from './claudecode/same-repo';
import { PgClaudeCodeStore } from './claudecode/store';
import { ComputeAgent } from './compute/agent';
import { startComputeBridge } from './compute/bridge';
import { controllerClient } from './compute/controller';
import { computeRoutes, connectRunPod, disconnectRunPod, providerSync } from './compute/routes';
import { wakeKeySync } from './compute/wake';
import { type EndContextSwitch, endContextOn, PgEpochStore, toolsInScope } from './conductor/epoch';
import { declaredTools, requestOverhead } from './conductor/overhead';
import { chatTurnHandler } from './conductor/pipeline';
import { capPerSource, DEFAULT_LIMITS, fetchK, knowledgeRetriever } from './conductor/retrieval';
import { sourceAccess } from './conductor/source-access';
import { SteerBus } from './conductor/steer';
import { type AncileConfig, ConfigError, loadConfig } from './config/load';
import { newTraceId, setFetchSpanHook } from './context';
import {
  CREDENTIALS,
  credentialRoutes,
  ENV_FOR_SECRET,
  GIT_REMOTE,
  MEMORY_REMOTE_SECRET,
} from './credentials/routes';
import { findPgTools, listBackups, takeBackup } from './db/backup';
import { ensureOwner } from './db/bootstrap';
import { connect } from './db/client';
import { setDatabasePort, setLastTested } from './db/damage';
import { type Prepared, prepareDatabase } from './db/prepare';
import { RestoreTester, readLastTest } from './db/restoreTest';
import { controllerMigrationsDir, knowledgeVersionsDir, schemaState } from './db/version';
import { decideRoute, decisionTriage } from './decisions/ask';
import { ALLOWANCES, CLOUDFLARE_ALLOWANCE, SECRETS as DECISION_SECRETS } from './decisions/catalogue';
import { DecisionRouter } from './decisions/router';
import { decisionRoutes } from './decisions/routes';
import { buildChecks } from './diagnostics/checks';
import { clientErrorRoutes } from './diagnostics/client-errors';
import { diagnosticRoutes, PgDiagnosticStore } from './diagnostics/routes';
import { DiagnosticRunner } from './diagnostics/runner';
import { WebRecorder, webRecordRoutes } from './diagnostics/web-record';
// RF1a: the efficiency layer, part 1.
import { FactLedger, PgFactStore } from './efficiency/fact-ledger';
import { LeanContext } from './efficiency/lean-context';
import { offPeakHook } from './efficiency/offpeak';
import { Presets } from './efficiency/presets';
import { prefApplier, Retro } from './efficiency/retro';
import { efficiencyRoutes } from './efficiency/routes';
import { PgLeanStore } from './efficiency/store';
import { StuckCheck } from './efficiency/stuck-check';
import { answerRows } from './efficiency/value-map';
import { ClaudeCodeEngine, Engines, GatewayEngine, scopeFromDb } from './engines';
import { AcpEngine } from './engines/acp';
import { claudeHooks } from './engines/claude';
import { gatewayContextHook } from './engines/gateway';
import { ClaudeMemoryMirror } from './engines/memory';
import { ClaudeCodeModelClient, syncClaudeCodeModels } from './engines/mode-a';
import { engineRoutes } from './engines/routes';
import { EngineRuntimes } from './engines/runtime-fetch';
import { isLocalModel, setOllamaEndpoint } from './engines/select';
import { PgEngineStore } from './engines/store';
import { loadEnv } from './env';
import { PgEventBus } from './events/bus';
import { Budget, PgCapSpend } from './fabric/budget';
import { budgetRoutes } from './fabric/budget-routes';
import { Fabric } from './fabric/fabric';
import {
  interactiveOnly,
  interactiveOnlyPlanOf,
  type PlanGateDeps,
  planGate,
  planOfEngine,
} from './fabric/plan-gate';
import { codexReadings, PlanReports, refusalReading } from './fabric/plan-readings';
import { planRoutes } from './fabric/plan-routes';
import { QueuedClient, SourceQueue } from './fabric/queue';
import { fabricRoutes } from './fabric/routes';
import { PgSourceSpend } from './fabric/spend';
import { fetchVerdicts, PlanBook, VERDICTS_EVERY_MS } from './fabric/verdicts';
import { preflightJudge } from './factcheck/allow';
import { PgVerdictCacheStore, VerdictCache } from './factcheck/cache';
import { correctClaim } from './factcheck/correct';
import { factcheckHandler, startFactcheck } from './factcheck/handler';
import { countVerdicts, isSealed } from './factcheck/pipeline';
import { trustRoutes } from './factcheck/routes';
import { checkSelection } from './factcheck/selection';
import { canonicalFamily, familyFromModelId, JudgeSlots } from './factcheck/steps';
import { PgFactcheckStore } from './factcheck/store';
import { DECISION_TRIAGE_TIERS, fromDecisions, setTriageProvider } from './factcheck/triage';
import { webAvailability, webPolicy } from './factcheck/web';
import { webSearchChain } from './factcheck/web-models';
import { nativeProbe as filesProbe, rootSource } from './files/roots';
import { fileRoutes } from './files/routes';
import { FileService } from './files/service';
import { flowRoutes, memoryText } from './flows/routes';
import { PgFlowStore } from './flows/store';
import { flowTools } from './flows/tools';
import { flowTryHandler } from './flows/try';
import { FlowsService } from './flows/turn';
import { flowToolDeps } from './flows/wire';
import { Allowances, Counters } from './free/allowances';
import { freeRoutes } from './free/routes';
import { paidFromCredit } from './gateway/billing';
import { CreditLedger, PgCreditSpend } from './gateway/credit';
import { creditRoutes } from './gateway/credit-routes';
import { installLiveGuard, installSendGuard, liveGuardActive, liveStatus } from './gateway/e2e-guard';
import { HttpEmbedBackend } from './gateway/embed';
import { FakeProvider } from './gateway/fake';
import { Gateway } from './gateway/gateway';
import { AiSdkClient, DEFAULT_SECRET, languageModelFor } from './gateway/providers';
import { canChat, ModelRegistry, RoutingClient } from './gateway/registry';
import { configureGit, gitBinary } from './git/binary';
import { createGuard } from './guard/wire';
import { supervisorHooks } from './health/hooks';
import { coreProbes } from './health/probes';
import { restartAdapterFor } from './health/restart';
import { healthRoutes, systemHealthOf } from './health/routes';
import { DEFAULT_SUPERVISOR, startSupervisor } from './health/supervisor';
import { historyRoutes } from './history/routes';
import { HistoryMarks } from './history/service';
import { createHistory } from './history/wire';
import { startLocalAccess } from './http/localSetup';
import { PgNonceStore } from './http/nonce';
import { requireOwnerAction } from './http/owner';
import { sessionEvents } from './http/sessionEvents';
import { imageRoutes } from './images/routes';
import { ImageService } from './images/service';
import { ImageStore, PgImageRows } from './images/store';
import { imageTool } from './images/tool';
import { attachedFiles } from './interpreter/attached';
import { interpreterRoutes } from './interpreter/routes';
import { PyodideRuntime } from './interpreter/runtime';
import { InterpreterService, PgFigureStore } from './interpreter/service';
import { pythonTool } from './interpreter/tool';
import { jobRoutes } from './jobs/routes';
import { JobModels } from './jobs/store';
import { alwaysInclude } from './knowledge/always-include';
import { knowledgeClient } from './knowledge/client';
import { EmbeddingService } from './knowledge/embedding';
import { PgTombstoneStore, sourceIntegrity } from './knowledge/integrity';
import { anyReadableSource, sourceTools } from './knowledge/source-tools';
import { knowledgeStorage } from './knowledge/versions';
import { labCallers } from './lab/callers';
import { HttpEngine } from './lab/engine-client';
import { LAB_PRINCIPAL, LabMirror } from './lab/event-mirror';
import { readLabFormat, writeLabFormat } from './lab/format-setting';
import { labHandler } from './lab/handler';
import { LabPasses } from './lab/hosted';
import { LabMcpEndpoint } from './lab/mcp-server';
import { labRoutes } from './lab/routes';
import { LicenceClock } from './license/clock';
import { DeviceKey } from './license/device';
import { licenseRoutes } from './license/routes';
import {
  assertNoLicenceTokensInEnv,
  HostBackend,
  migrateLicenceTokens,
  SecretBackend,
  type TokenBackend,
  withLicenceTokens,
} from './license/tokens';
import { hasFeature, OFFICIAL_LICENSE_KEYS, parseKeyMap } from './license/verify';
import { linkRoutes } from './links/routes';
import { LinkService, type LinkServiceDeps } from './links/service';
import { PgLinkStore } from './links/store';
import { threadSummary } from './links/summary';
import { LoadedModels } from './localmodels/loaded';
import { OllamaClient } from './localmodels/ollama';
import { localModelRoutes } from './localmodels/routes';
import { LocalModels } from './localmodels/service';
import { logIngestRoutes, logRoutes } from './logs/routes';
import { McpAdvisories } from './mcp/advisory';
import { watchClaudeCodeMcp } from './mcp/claude-code-watch';
import { mcpClientRoutes } from './mcp/clients';
import { McpDetector } from './mcp/detect';
import { EngineMcpProxy } from './mcp/engine-proxy';
import { McpToolGuard, PgMcpApprovalStore } from './mcp/guard';
import { McpImport } from './mcp/import';
import { McpManager } from './mcp/manager';
import { McpOfferService } from './mcp/offer';
import { McpPresets } from './mcp/presets';
import { toolRoutes } from './mcp/routes';
import { mcpEndpoint, PgMcpClientStore } from './mcp/server';
import { McpService } from './mcp/service';
import { PgMcpServerStore } from './mcp/store';
import { McpUsage } from './mcp/usage';
import { MemoryIndex, PgMemoryIndexSink } from './memory/index';
import { utilityFrom } from './memory/llm';
import { notebookLookup } from './memory/notebookLookup';
import { PgProposalStore } from './memory/proposals';
import { GitMemoryProvider } from './memory/repo';
import { memoryRoutes } from './memory/routes';
import { DEFAULT_MEMORY_CONFIG, MemoryService } from './memory/service';
import { MemoryTransfer } from './memory/transfer';
import { ModelDefaultsStore, modelDefaultsRoutes } from './models/defaults';
import { modelWatchRoutes } from './models/watch/routes';
import { modelRefusal } from './models/watch/testcall';
import { CodexClient } from './native/codex';
import { allowanceOf, codexReporter, locateOnPath, mmxReporter, PlanReporters } from './native/reporters';
import { sourcesOf as notebookSourceList } from './notebooks/delete';
import { folderRoutes } from './notebooks/folder-routes';
import { NotebookMergeService } from './notebooks/merge';
import { PgMergeStore } from './notebooks/merge-store';
import { notebookRoutes } from './notebooks/routes';
import { notificationRoutes, PgNotificationStore, startNotificationSink } from './notifications/routes';
import { log, setLogTap } from './obs/logger';
import { traceRoutes } from './obs/routes';
import { setSpanSink, startSpan } from './obs/spans';
import { ObsPipeline, PgObsStore, toNewLog } from './obs/store';
import { startTracing, stopTracing } from './obs/tracing';
import { fromInfo } from './openrouter/advisor';
import { EndpointsCache } from './openrouter/endpoints';
import { openRouterRoutes } from './openrouter/routes';
import { OpenRouterService } from './openrouter/service';
import { OutboxRelay } from './outbox/relay';
import { busStreamRoutes, busSystemRoutes } from './outbox/routes';
import { busProbe } from './outbox/status';
import { CoreOutbox } from './outbox/writer';
import {
  AutoReview,
  VerdictCache as AutoVerdictCache,
  PgPlanStore,
  PgVerdictStore,
} from './permissions/auto';
import { ReviewerCheck } from './permissions/auto/check';
import { autoRoutes } from './permissions/auto/routes';
import { reviewContext } from './permissions/auto/sources';
import { chosenReviewers, coreReviewers, largerReviewers } from './permissions/auto/wire';
import { AutoReviewSettings, autonomyRoutes } from './permissions/autonomy-routes';
import { MorningSummary } from './permissions/autoSummary';
import { loadCedarEvaluator } from './permissions/cedar';
import { configureChildEnvPass } from './permissions/childEnv';
import type { PolicyEvaluator } from './permissions/decide';
import { GATE, type GateRoot, gateFor } from './permissions/factory';
import { composeFixed } from './permissions/fixed';
import type { GateAutonomy } from './permissions/gate';
import { HarmGuard, SafetyCapsStore, safetyCapsRoutes } from './permissions/harm';
import { systemResolve } from './permissions/outbound';
import { reconcileApprovals, withdrawApprovals } from './permissions/reconcile';
import { heldForTier } from './permissions/retries';
import { permissionRoutes } from './permissions/routes';
import { configureSelfTargets } from './permissions/selfguard';
import { selfTargetsOf } from './permissions/selfTargets';
import { similarFor } from './permissions/similar';
import { PgPermissionStore } from './permissions/store';
import { PgTaintStore, TaintLedger } from './permissions/taint';
import { DecisionTallies, PgTallyStore } from './permissions/tally';
import { Autonomy, PgTierRows } from './permissions/tiers';
import { flowsPort, gitMemory, knowledgeSources, pgAutomations, pgSettings } from './portability/adapters';
import { portabilityRoutes } from './portability/routes';
import { PortabilityService } from './portability/service';
import { HeldSettings, heldAdapters } from './preferences/held';
import { recordHeldChanges } from './preferences/heldRoutes';
import { GitSettingsHistory } from './preferences/history';
import { settingsRoutes } from './preferences/routes';
import { SettingsService } from './preferences/service';
import { keepsLocalOrUnsure, privateOrUnsure } from './privacy/helper-scope';
import { PrivateMcp } from './privacy/mcp';
import { PrivacyPolicies } from './privacy/policy';
import { privacyRoutes } from './privacy/routes';
import { loadPro } from './pro';
import { proAnswers } from './pro/answers';
import { proDataRoutes } from './pro/data';
import { proExportSource } from './pro/exportsource';
import { DEVICE_KEY as DEVICE_ID_KEY } from './pro/free';
import { proPackHost } from './pro/packs';
import { lockedProRoutes, ownerIdentity, proRoutes } from './pro/routes';
import { proServices } from './pro/services';
import { sqlSyncSource } from './pro/sync-source';
import type { ProHooks, ProRemoval, ProTrashEvent } from './pro/types';
import { RepoGuard } from './repos/guard';
import { repoRoutes } from './repos/routes';
import { PgRunEventLog } from './runs/events';
import { PgRunLedger } from './runs/ledger';
import { runLedgerRoutes } from './runs/routes';
import { StopAll } from './runs/stop-all';
import { stopAllRoutes } from './runs/stop-all-routes';
import { PgRunStore } from './runs/store';
import { RunWorker } from './runs/worker';
import { type AutomationHarmDeps, guardAutomations, HarmIntent } from './safety/harmIntent';
import { Labels, PgLabelStore } from './safety/labels';
import { entityCandidates, NeedToKnow, PgNeedToKnowLog, PgPurposeStore } from './safety/needToKnow';
import { safetyRoutes } from './safety/routes';
import { FoldBackoff } from './saver/backoff';
import { isSaverMode, type SaverMode } from './saver/fold';
import { memoryOpenTool } from './saver/memory-open';
import { allowedSources, checkToolCall, PgScopeStore, scopeResolver } from './scopes';
import { keepsLocal } from './scopes/combine';
import { classifier, PgSharedHistoryStore, SharedHistory } from './scopes/history';
import { scopeRoutes } from './scopes/routes';
import { layerFactcheckWeb, outcomesOf } from './search/factcheck';
import { EngineHealth } from './search/health';
import { SearchLayer, searchFreeDeps } from './search/layer';
import { Quotas } from './search/quota';
import { PgReliabilityStore, Reliability } from './search/reliability';
import { searchRoutes } from './search/routes';
import { SearchSettingsStore } from './search/settings';
import { searchTools } from './search/tools';
import { lateReader } from './search/web-mode';
import { EnvFirstSecretStore, importEnvKeys, PgSecretStore, SecretBox, takeEnvSecrets } from './secrets';
import { PgSettings, SETTING } from './settings';
import { liveTester, setupRoutes } from './setup/routes';
import { patternLesson } from './signals/lesson';
import { signalRoutes } from './signals/routes';
import { SignalService } from './signals/service';
import { PgSignalStore } from './signals/store';
import {
  observeApi as signalApi,
  checked as signalChecked,
  finishedCall as signalFinished,
  receipt as signalReceipt,
  observeRunEvents as signalRunEvents,
} from './signals/writers';
import { PgStateStore, stateRoutes } from './state/routes';
import { bootRestore } from './system/bootRestore';
import { DesktopHost, desktopInternalRoutes, desktopRoutes } from './system/desktop';
import { sourceDiskGuard } from './system/disk';
import {
  beginSession,
  CLEAN_EXIT_CODES,
  HEARTBEAT_MS,
  heartbeat,
  markCleanExit,
  recoveryRoutes,
  settleInterrupted,
} from './system/recovery';
import { mustApply, readStaged } from './system/stagedRestore';
import { startupInternalRoutes, startupRoutes, stoppedApp } from './system/startup';
import { themeRoutes } from './system/theme';
import { type TidyDeps, tidyRoutes, tidyStorage } from './system/tidy';
import {
  readUpdateChannel,
  setUpdateChannel,
  UpdateOfferBox,
  updateInternalRoutes,
  updateRoutes,
} from './system/updates';
import { WakeWatch } from './system/wake';
import { EnvCapture } from './taskstate/env';
import { LabFileMirror, ToolFileMirror } from './taskstate/files';
import { HandoverService, pickSummary, type SummarySource, threadSummariser } from './taskstate/handover';
import { handoverRoutes } from './taskstate/handover-routes';
import { pgContextOf, pgPathSource } from './taskstate/pg-context';
import { TaskRecorder } from './taskstate/recorder';
import { makeStepRegater, ResumeService } from './taskstate/resume';
import { taskStateRoutes } from './taskstate/routes';
import { readCapped, TaskStateService } from './taskstate/service';
import { PgTaskBackend, TaskStateLog } from './taskstate/store';
import { TurnWork } from './taskstate/work';
import { flowShape, observeApi, observeRunEvents, serverEnv, usageOf } from './telemetry/collect';
import { telemetryRoutes } from './telemetry/routes';
import { Telemetry } from './telemetry/service';
import { PgTelemetryStore } from './telemetry/store';
import { utilityWaiting } from './terminal/agent/detached';
import { OutputStore } from './terminal/agent/handles';
import { CommandRunner } from './terminal/agent/run';
import { terminalTools } from './terminal/agent/tools';
import { findHelperBinary, ProcessHelper } from './terminal/helper';
import { TerminalManager } from './terminal/manager';
import { TabStore, tabsPath } from './terminal/restore';
import { terminalRoutes } from './terminal/routes';
import { PgBookmarkStore } from './threads/bookmarks';
import { PgBranchStore } from './threads/branches';
import { branchRoutes } from './threads/branchRoutes';
import { ancestorPath } from './threads/path';
import { asTree, PgThreadRepo } from './threads/repo';
import { threadRoutes } from './threads/routes';
import { PgSendLocks } from './threads/send-lock';
import { StoredInService, storedInRoutes } from './threads/stored-in';
import { branchSuggester } from './threads/suggest';
import { pgTagIndex, tagRoutes } from './threads/tagRoutes';
import { threadNamer } from './threads/title';
import { demandTools, ToolDemand } from './tools/demand';
import { DEFAULT_OFFLOAD_CHARS, PgToolArtifacts, RETENTION_DAYS, resultFetchTool } from './tools/offload';
import { overrideFor } from './tools/registry';
import { trashRoutes } from './trash/routes';
import { scheduleDailyPass } from './trash/schedule';
import { RecentlyDeleted } from './trash/service';
import { PgStorageProbe, StoragePolicy } from './trash/storage';
import { wireUndo } from './undo/wire';
import { CacheLedger, PgCacheLedgerStore } from './usage/cache-ledger';
import { PgCallLedger } from './usage/ledger';
import { PgUsageSource, spendUsd, usageHistory } from './usage/report';
import { usageRoutes } from './usage/routes';
import { autoTierOf, autoTierOfThread, undoForGate } from './wiring/az1';
import { wirePv6 } from './wiring/pv6';
import { projectAt, projectFolderFor, taskWorkHooks, testRunPreview } from './wiring/qf15';
import * as w22 from './wiring/w22';

// The desktop app says which NVX Ancile this is; otherwise the version Core was built as (build.ts).
const VERSION = appVersion();
/** Reasons Core stops before opening the database, and shows its start-up screen instead. */
const STOPS = new Set([
  'system.database_newer',
  'system.backup_failed',
  'system.disk_full',
  'system.migration_failed',
]);
/** `--preflight` (the desktop app, before Knowledge migrates): exit codes. */
const PREFLIGHT_NEWER = 3;
const PREFLIGHT_FAILED = 4;
process.on('unhandledRejection', (reason) => {
  log.error({ err: reason }, 'a background task failed and nobody handled it');
});
process.on('uncaughtException', (err) => {
  log.fatal({ err }, 'Core hit an error it cannot recover from; exiting');
  process.exit(1);
});
async function main() {
  // First, before anything starts or spawns: the licence tokens the desktop host handed over leave the
  // environment, so no child process of Core can inherit them (PF1).
  const handedTokens = HostBackend.fromEnv(process.env);
  assertNoLicenceTokensInEnv(process.env);
  /** Pro's part in answering (set once Pro has loaded; absent in the free build). */
  let proHooks: ProHooks | undefined;
  // Something was removed for good (a notebook, a purged thread, a deleted source): Pro drops the
  // copies and pointers it kept. Read when it happens, like every hook, and never allowed to fail the removal.
  const proRemoved = async (e: ProRemoval) => {
    await proHooks?.removed?.(e);
  };
  let env: ReturnType<typeof loadEnv>;
  try {
    env = loadEnv();
  } catch (err) {
    console.error((err as Error).message);
    process.exit(78); // EX_CONFIG
  }
  startTracing({
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    namespace: env.OTEL_SERVICE_NAMESPACE,
    version: VERSION,
  });
  await mkdir(resolve(env.ANCILE_DATA_DIR), { recursive: true });
  // Who may reach Core and on which names (docs/api.md): the install key, the paired browsers, the Cockpit's own host
  // name and the allow-list of Host headers. Made before anything listens, so even the start-up screen below answers
  // only the owner (http/localSetup.ts).
  const { localAuth, hosts, origins } = await startLocalAccess(env, resolve(env.ANCILE_DATA_DIR));
  // No tool call may reach Ancile's own API, services or database, or change its folders (permissions/selfguard.ts).
  configureSelfTargets(selfTargetsOf(env));

  // PG1: so a refused connection to this port is told in words ("The database is not answering"), not as a bug.
  setDatabasePort(env.DATABASE_URL);
  const database = await connect(env.DATABASE_URL, { poolMax: env.DATABASE_POOL_MAX });
  // Never backwards, never without a backup, never onto a full disk (db/prepare.ts).
  const preflight = process.argv.includes('--preflight');
  const dataDir = resolve(env.ANCILE_DATA_DIR);
  const knowledgeDir = knowledgeVersionsDir(env.ANCILE_KNOWLEDGE_MIGRATIONS_DIR);
  const controllerDir = controllerMigrationsDir(env.ANCILE_CONTROLLER_MIGRATIONS_DIR);
  // A restore chosen in setup is applied first, before the database is opened for anything else (SU1).
  if (!preflight && mustApply(await readStaged(dataDir))) {
    const seen = await schemaState(database.sql, { knowledgeDir }).catch(() => null);
    await bootRestore({
      sql: database.sql,
      url: env.DATABASE_URL,
      dataDir,
      version: VERSION,
      schema: () => ({ expected: seen?.expected ?? '', current: seen?.current ?? null }),
      allowedOrigins: origins,
      localAuth,
      hosts,
      managed: env.ANCILE_RUNTIME === 'desktop',
      ...(env.NODE_ENV === 'production' &&
        existsSync(resolve(env.ANCILE_COCKPIT_DIST ?? '../../apps/cockpit/dist')) && {
          cockpitDist: resolve(env.ANCILE_COCKPIT_DIST ?? '../../apps/cockpit/dist'),
        }),
      listen: (fetch) =>
        serve({ fetch, hostname: env.ANCILE_HOST, port: env.ANCILE_PORT }, () =>
          log.warn({}, 'applying a restore chosen in setup: showing its progress'),
        ),
    });
    return;
  }
  let prepared: Prepared;
  try {
    prepared = await prepareDatabase({
      sql: database.sql,
      url: env.DATABASE_URL,
      dataDir,
      appVersion: VERSION,
      knowledgeDir,
      controllerDir,
      preflight,
      allowNewer: !RELEASE_BUILD && env.ANCILE_ALLOW_NEWER_DATABASE,
    });
  } catch (err) {
    if (!(err instanceof AncileError) || !STOPS.has(err.code)) throw err;
    log.error({ code: err.code, detail: err.detail }, err.title);
    if (preflight) {
      await database.close();
      process.exit(err.code === 'system.database_newer' ? PREFLIGHT_NEWER : PREFLIGHT_FAILED);
    }
    const cockpit = resolve(env.ANCILE_COCKPIT_DIST ?? '../../apps/cockpit/dist');
    const seen = await schemaState(database.sql, { knowledgeDir }).catch(() => null);
    const stopped = stoppedApp({
      error: err,
      sql: database.sql,
      url: env.DATABASE_URL,
      dataDir,
      version: VERSION,
      schema: () => ({ expected: seen?.expected ?? '', current: seen?.current ?? null }),
      allowedOrigins: origins,
      localAuth,
      hosts,
      managed: env.ANCILE_RUNTIME === 'desktop',
      ...(env.NODE_ENV === 'production' && existsSync(cockpit) && { cockpitDist: cockpit }),
    });
    serve({ fetch: stopped.fetch, hostname: env.ANCILE_HOST, port: env.ANCILE_PORT }, () =>
      log.warn({ code: err.code }, 'Core stopped before opening the database: showing the start-up screen'),
    );
    return;
  }
  if (preflight) {
    log.info(
      { backup: prepared.backup?.name ?? null, skipped: prepared.skipped },
      'preflight: the database is ready to update',
    );
    await database.close();
    process.exit(0);
  }
  if (prepared.applied.length) log.info({ applied: prepared.applied }, 'database migrated');
  const schemaNow = () => ({ expected: prepared.state.expected, current: prepared.state.expected });
  let config: AncileConfig;
  try {
    config = await loadConfig(resolve(env.ANCILE_CONFIG_DIR));
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error([err.message, err.detail, err.hint].filter(Boolean).join('\n'));
      process.exit(78);
    }
    throw err;
  }
  configureChildEnvPass(config.tools?.child_env?.pass ?? []);
  const { sql } = database;
  const owner = await ensureOwner(sql);
  // DR1: was the last stop a clean one? A normal exit (0, or 75 = start every service again) writes the marker;
  // the desktop app writes it when it quits. A crash, a blue screen or a power cut leaves none.
  const recoverySession = beginSession(dataDir);
  const safeMode = recoverySession.safeMode.active;
  if (safeMode) log.warn('safe mode is on: engines, automations and extensions are off');
  process.on('exit', (code) => {
    if (CLEAN_EXIT_CODES.includes(code)) markCleanExit(dataDir);
  });
  setInterval(() => heartbeat(dataDir), HEARTBEAT_MS).unref();

  // ---- Phase 5: every log line and span into the store Admin reads ----
  const obsStore = new PgObsStore(sql);
  const obs = new ObsPipeline(obsStore);
  setLogTap((raw) => {
    const line = toNewLog(raw, 'core');
    if (line) obs.pushLog(line);
  });
  setSpanSink((span) => obs.pushSpan(span));
  setFetchSpanHook((method, url, spanId) => {
    const span = startSpan(
      `${method} ${url.host}${url.pathname}`,
      'client',
      { 'http.url': `${url.origin}${url.pathname}` },
      { spanId },
    );
    return {
      end: (status, error) =>
        span.end(error || (status ?? 0) >= 500 ? 'error' : 'ok', {
          'http.status': status,
          ...(error && { error }),
        }),
    };
  });
  // ---- end Phase 5 observability ----

  const events = await PgEventBus.start(sql);
  // C2: this computer's memory, disk and stray-process guards. Settings are read when they run (advanced.hostGuard and
  // the four lines); work that can wait asks it (engine turns, automations, memory learning, downloads, new sources).
  const hostGuard = createGuard({
    sql,
    dataDir,
    readPrefs: async () => (await preferences.get('everywhere')).values,
    publish: (p) => void events.publishMessage('guard.changed', p).catch(() => undefined),
    activeWork: async () =>
      Number(
        (
          await sql<
            { n: string }[]
          >`select count(*) as n from core.runs where status in ('queued', 'running')`
        )[0]?.n ?? 0,
      ),
  });
  // Every notice is kept for the notification centre (90 days).
  const notifications = new PgNotificationStore(sql, owner.userId);
  startNotificationSink(events, notifications);
  // Every pairing, and every refusal of a sign-in of the old kind, is a line in the guard's ledger and a notice.
  localAuth.observe(sessionEvents({ ledger: hostGuard.ledger, bus: events }));
  // IN1: the git that memory, notes, settings history and backups run. The person's own when there is one (on PATH or
  // where installers put it); none found on Windows: a pinned, hashed portable copy is fetched into the data folder,
  // once, and the person is told (a notification). Nothing is fetched when ANCILE_GIT_FETCH is off.
  configureGit({
    dir: resolve(env.ANCILE_DATA_DIR, 'tools'),
    configured: env.ANCILE_GIT,
    autoFetch: env.ANCILE_GIT_FETCH,
    guardWait: () => hostGuard.guard.hold('download', 'Downloading Git'),
    notify: (n) =>
      void events
        .publish({
          type: 'notification',
          id: n.id,
          level: n.level,
          title: n.title,
          body: n.body,
          action: { label: 'Open Health', href: '/settings/health' },
          category: 'health',
        })
        .catch(() => undefined),
  });
  const settings = new PgSettings(sql);
  // The effort and thinking every thread gets when it chose none (Models â€º Defaults and routing).
  const modelDefaults = new ModelDefaultsStore(settings);
  // The built-in automations' switches and settings, read by the features they serve.
  const automationStore = new PgAutomationStore(sql);
  const builtinSettings = new BuiltinSettings(config.automations?.jobs ?? {}, automationStore);
  await builtinSettings
    .refresh()
    .catch((err: unknown) => log.warn({ err }, 'automation settings not read; using the defaults'));
  const savedSecrets = new PgSecretStore(sql, new SecretBox(env.ANCILE_SECRET_KEY));
  // GH1b: provider keys leave Core's own environment here, into the one object that reads them.
  const envSecrets = takeEnvSecrets(process.env, ENV_FOR_SECRET);
  const imported = await importEnvKeys(savedSecrets, envSecrets);
  // A key set in the environment wins over the saved one (Settings â†’ API keys shows it read-only).
  const secrets = new EnvFirstSecretStore(savedSecrets, envSecrets, ENV_FOR_SECRET);
  if (imported.length) log.info({ secrets: imported }, 'stored provider keys from the environment');

  // Where Ollama is decides whether it counts as this computer or your own network (engines/local.ts).
  setOllamaEndpoint(env.OLLAMA_BASE_URL);
  // Models: config, plus the offline test model when asked for.
  const registry = new ModelRegistry({
    models: config.models?.models ?? [],
    taskClasses: config.routing?.task_classes ?? {},
    secrets,
    settings,
    offline: env.ANCILE_OFFLINE_MODELS,
    // An Ollama model Ollama has not pulled is never offered or chosen (it could not answer).
    ollamaTags: async () => {
      const ollama = new OllamaClient({ baseUrl: env.OLLAMA_BASE_URL ?? 'http://localhost:11434' });
      const tags = await Promise.race([
        ollama.tags(),
        new Promise<never>((_, no) => setTimeout(() => no(new Error('slow')), 1_500).unref()),
      ]);
      return tags.map((t) => t.name).filter(Boolean);
    },
    // The chat models Ollama has are listed by themselves: what each can do (tools, vision, its window).
    ollamaFacts: (name) =>
      Promise.race([
        new OllamaClient({ baseUrl: env.OLLAMA_BASE_URL ?? 'http://localhost:11434' }).facts(name),
        new Promise<null>((ok) => setTimeout(() => ok(null), 1_500).unref()),
      ]),
  });
  await registry.refresh();
  // SK1: the model each background job uses (Settings â€º Models â€º Background jobs). Automatic until one is chosen.
  const jobModels = new JobModels(settings);
  await jobModels.load();
  registry.setJobChoices(jobModels);
  // CR1: the plan's monthly API credit. Models paid from it follow the ledger (registry.setCredit).
  const creditLedger = new CreditLedger({
    settings,
    spend: new PgCreditSpend(sql, owner.workspaceId),
    onState: (s) => registry.setCredit(s),
    notify: (n) =>
      events.publish({
        type: 'notification',
        id: n.id,
        level: n.level,
        title: n.title,
        body: n.body,
        action: { label: 'Open usage', href: '/settings/usage' },
        category: 'health',
      }),
  });
  await creditLedger.load().catch((err: unknown) => log.warn({ err }, 'the monthly credit was not read'));
  await registry.refresh();
  // Late in a cycle the goal can switch on by itself, and 80% can be passed: look every few minutes.
  setInterval(
    () =>
      void creditLedger
        .check()
        .then(() => creditLedger.refreshGoal())
        .catch(() => undefined),
    5 * 60_000,
  ).unref();
  events.subscribe(Number.MAX_SAFE_INTEGER, (e) => {
    if (e.type === 'run.updated' && e.status === 'succeeded' && creditLedger.enabled)
      void creditLedger.check().catch(() => undefined);
  });
  // The first raw usage each provider sends is logged (numbers only), so what it
  // really reports for cache hits and writes can be checked against our counts.
  const usageSeen = new Set<string>();
  const endpoints = {
    controllerUrl: env.CONTROLLER_URL,
    controllerToken: env.CONTROLLER_TOKEN,
    ollamaUrl: env.OLLAMA_BASE_URL,
    onRawUsage: (provider: string, usage: Record<string, number>) => {
      if (usageSeen.has(provider)) return;
      usageSeen.add(provider);
      log.info({ provider, usage }, 'first raw usage from this provider');
    },
  };
  // ---- Phase 5: remote compute (the Controller) ----
  const compute = controllerClient({ url: env.CONTROLLER_URL, token: env.CONTROLLER_TOKEN });
  // A saved RunPod key goes back to the Controller whenever it has none: it
  // holds the key only in memory, so every restart of it (every launch of the
  // desktop app) starts keyless. At start, when its events reconnect, and each minute.
  const syncProvider = providerSync(compute, secrets);
  // CM2: SSH keys for stop commands are held only in memory by the Controller too.
  const syncWakeKeys = wakeKeySync(compute, secrets);
  const stopCompute = startComputeBridge({
    client: compute,
    registry,
    bus: events,
    onConnect: () => {
      void syncProvider();
      void syncWakeKeys();
    },
  });
  void syncProvider();
  void syncWakeKeys();
  setInterval(() => {
    void syncProvider();
    void syncWakeKeys();
  }, 60_000).unref();
  // ---- end Phase 5 ----
  // Engines (docs/engines.md): Claude Code as a model registers its own client here once it is built.
  // Images (docs/images.md): kept by content in the data folder; vision models read them by id.
  const imageStore = new ImageStore(resolve(env.ANCILE_DATA_DIR, 'images'), new PgImageRows(sql));
  // OpenRouter (docs/openrouter.md): endpoint lists, routing presets, served provider, cost.
  const usageSource = new PgUsageSource(sql);
  const openRouter = new OpenRouterService({
    settings,
    endpoints: new EndpointsCache({ settings, config: () => config.openrouter }),
    config: () => config.openrouter,
    models: (id) => registry.get(id),
    usageHistory: () => usageHistory(usageSource, owner.workspaceId, Date.now()),
    planUsed: async () => {
      const p = await planLimits.get({ refresh: false });
      const used = p.windows.map((w) => w.percent).filter((n): n is number => n !== null);
      return { known: p.available === true, percent: used.length ? Math.max(...used) : null };
    },
  });
  const sdkClient = new AiSdkClient(
    secrets,
    endpoints,
    async (id) => {
      const got = await imageStore.get(id);
      return got ? { bytes: got.bytes, mime: got.record.mime } : null;
    },
    (m, req) => openRouter.forCall(m, req),
  );
  // CR1: a key marked as drawing on the plan's credit reads "out of credit" as the credit being spent.
  sdkClient.planCredit = (m) => paidFromCredit(m, creditLedger.enabled);
  sdkClient.onCreditExhausted = () => void creditLedger.markExhausted().catch(() => undefined);
  const routingClient = new RoutingClient(sdkClient, new FakeProvider({ wordDelayMs: 25 }));
  // FB1: the model fabric is built below, once Claude Code and the engines exist. A source that allows
  // only so many requests at once queues the rest here, before any stream opens (fabric/queue.ts).
  let fabric: Fabric | null = null;
  const fabricQueue = new SourceQueue();
  const modelClient = new QueuedClient(routingClient, fabricQueue, {
    slotFor: (m) => fabric?.slotFor(m) ?? null,
  });
  // Every model call that is not a chat answer is counted in Usage with its purpose (usage/ledger.ts).
  const callLedger = new PgCallLedger(sql, owner.workspaceId);
  // CA7: every model call's cache row, and why it missed (usage/cache-ledger.ts). Pruned by the cleanup job.
  const cacheLedger = new CacheLedger(new PgCacheLedgerStore(sql, owner.workspaceId));
  // SR4: is a notebook private, or does it keep its data here? Set once scopes exist (below); until
  // then, and for a notebook that cannot be read, the answer is yes: a hosted model is never the default.
  let notebookKeepsLocal: (notebookId: string) => Promise<boolean> = async () => true;
  // IL1a: the signal layer. Built once its notebook and privacy readers exist (below); producers made
  // before then reach it through this reference and count nothing until it is set.
  let signals: SignalService | null = null;
  const gateway = new Gateway({
    client: modelClient,
    // FB1: every call in the ledger names the source that paid for it.
    sourceOf: (m) => registry.sourceOf(m.id),
    // A provider that says there is no more credit: the fabric steps past that source until it has some.
    onSourceOut: (m) => void fabric?.noteOut(m).catch(() => undefined),
    embedBackend: new HttpEmbedBackend(secrets, endpoints),
    keepsLocal: (id) => notebookKeepsLocal(id),
    ledger: callLedger,
    cacheLedger,
    // CA6a: before each chat send, is its start the bytes the last request sent? Told on the bus; never blocks.
    prefixGuard: w22.prefixGuardFor(events),
    breaker: new CircuitBreaker(),
    // A cold node says how long it needs; wait that long plus two minutes.
    computeEtaMarginMs: 120_000,
    // A model the provider will not serve to this account (a privacy setting, a plan) is skipped by every
    // chain from now on, until a key or setting changes or the daily test passes (models/watch).
    onModelRefused: (model, attempt) => {
      const why = modelRefusal({ attempts: [attempt] });
      if (why) void registry.markUnavailable(model.id, why, new Date().toISOString()).catch(() => undefined);
    },
  });
  // The daily model watch (MD4, MD5), and on its clock the free catalogue (FR1): both in wiring/fr1.ts.
  const { modelWatch, freeCatalogue, freeRoute } = w22.watchWithFreeCatalogue({
    registry,
    sql,
    settings,
    secrets,
    gateway,
    events,
    config,
    signals: () => signals,
    fabric: () => fabric,
  });
  gateway.observe(freeRoute.observer); // FR1b: free offers gone or out of quota mid-turn
  const chatReady = registry
    .info()
    .filter(
      (m) =>
        !m.alias_of &&
        m.status === 'ready' &&
        !m.capabilities.includes('embeddings') &&
        !m.capabilities.includes('rerank'),
    );
  log.info(
    { models: chatReady.map((m) => m.id), offline: env.ANCILE_OFFLINE_MODELS },
    chatReady.length ? 'chat models ready' : 'no chat model is ready yet: add a key in onboarding',
  );

  // Tools and permissions.
  const { workspace, tools } = await w22.buildToolbox(env, config);
  // RL6: large tool results are stored aside; the model fetches parts of them with tool_result_fetch.
  const toolResults = new PgToolArtifacts(sql);
  // TX1: the Saver backs off from a tool whose folded output the model keeps opening in full.
  const saverBackoff = new FoldBackoff();
  tools.register(
    resultFetchTool(toolResults, (a, runId) => saverBackoff.open(a.thread_id, a.tool, runId)),
    overrideFor(config.tools?.tools, 'tool.result_fetch'),
  );
  // MC4, TD1: above the cap, connector tools are found on demand. A private notebook lists only the tools it may use.
  const toolDemand = new ToolDemand(settings, async (t, notebookId) => {
    if (t.source.kind !== 'mcp' || !notebookId || !(await notebookKeepsLocal(notebookId))) return true;
    return (await privateMcp.check(t.source.server, notebookId)).ok;
  });
  for (const t of demandTools(tools, toolDemand))
    tools.register(t, overrideFor(config.tools?.tools, t.action));
  setInterval(
    () => void toolResults.purge(new Date(Date.now() - RETENTION_DAYS * 86_400_000)).catch(() => undefined),
    6 * 3_600_000,
  ).unref();
  const permissions = new PgPermissionStore(sql);
  // The rug-pull guard (docs/plugins.md): each MCP server's approved tool list (the verdict cache joins below).
  let forgetVerdicts: (prefix: string) => void = () => undefined;
  const mcpGuard = new McpToolGuard({
    store: new PgMcpApprovalStore(sql),
    grants: permissions,
    forgetVerdicts: (prefix) => forgetVerdicts(prefix),
    bus: events,
  });
  // EH1e: which servers have been used (the list's lean view) and the advisory check of an npx or uvx package.
  const mcpUsage = new McpUsage(settings);
  const mcpAdvisories = new McpAdvisories({ settings });
  const mcp = new McpManager(tools, {
    secrets,
    version: VERSION,
    events,
    guard: mcpGuard,
    onUsed: (server) => mcpUsage.touch(server),
    beforeConnect: (spec) => mcpAdvisories.beforeConnect(spec),
  });
  // Servers from config/mcp.yaml (read-only in the app) and ones added in Admin â†’ Plugins; a file name wins.
  const mcpServers = new McpService({
    store: new PgMcpServerStore(sql),
    secrets,
    settings,
    manager: mcp,
    files: config.mcp?.servers ?? [],
    guard: mcpGuard,
    usage: mcpUsage,
    advisories: mcpAdvisories,
  });
  // In the background: a slow or broken MCP server never delays boot.
  // DR1: safe mode starts without extensions (MCP servers).
  if (!safeMode) void mcpServers.start().catch((err) => log.error({ err }, 'MCP start failed'));
  // Repositories (DESIGN Â§17; RP1a): git folders, their state, and gated git and GitHub tools (wiring/rp1a.ts).
  const { repos, github } = await w22.wireRepos({ settings, bus: events, sql, secrets, tools, config });
  // R1: Hands-off folded into Auto (a fast decision model settling each step is what it was for). A
  // saved hands_off is rewritten once; its old id still reads everywhere (readPreset).
  {
    const saved = await settings.get<string>(SETTING.preset);
    if (saved === 'hands_off') {
      await settings.set(SETTING.preset, 'auto');
      log.info({ from: 'hands_off', to: 'auto' }, 'permission preset folded into the Auto tier');
    }
  }
  let policy = await loadCedarEvaluator({
    files: config.policies,
    preset: readPreset((await settings.get<string>(SETTING.preset)) ?? config.tools?.preset),
  });
  // R1: each tier's policy, loaded once: a thread or notebook set to another tier runs under its own.
  const tierPolicies = new Map<TierPreset, PolicyEvaluator>();
  for (const preset of ['careful', 'balanced', 'auto'] as const)
    tierPolicies.set(preset, await loadCedarEvaluator({ files: config.policies, preset }));
  // R1: the autonomy tiers (everywhere, every private notebook, a notebook, a thread); the narrowest wins.
  const autonomy = new Autonomy({
    rows: new PgTierRows(sql),
    onChanged: (c) => log.info({ scope: c.scope, tier: c.tier }, 'autonomy tier changed'),
  });
  await autonomy.load(tierOfPreset((await settings.get<string>(SETTING.preset)) ?? config.tools?.preset));
  // R1: Auto review as you set it (the chain, thresholds, the cap, your rules), and each run's decision tally.
  const autoReviewSettings = new AutoReviewSettings(settings);
  await autoReviewSettings.load();
  const decisionTallies = new DecisionTallies({ store: new PgTallyStore(sql) });
  // Scopes (docs/scopes.md) are floors in every preset; Auto mode (docs/auto-mode.md) is the `auto` preset.
  const scopeStore = new PgScopeStore(sql);
  // The bus works out each message's privacy from its notebook (and a thread's notebook), never from the sender.
  events.usePrivacy({
    notebookOf: async (scope) =>
      scope.notebook ?? (scope.thread ? ((await scopeStore.threadNotebook(scope.thread)) ?? null) : null),
    isPrivate: (id) => scopeStore.isPrivate(id),
  });
  // IB1b: the outbox between Core and Knowledge. Core is the only broker; its relay passes both outboxes to the bus.
  const outbox = new CoreOutbox({ bus: events });
  const relay = new OutboxRelay({ sql, bus: events });
  await relay.start();
  const scopes = scopeResolver(scopeStore);
  const privateOf = privateOrUnsure(scopes); // a scope nobody can read counts as private
  // What private notebooks may use beyond the floor (docs/privacy.md); every feature asks this one object.
  const privacy = new PrivacyPolicies({
    settings,
    isPrivate: (id) => scopeStore.isPrivate(id),
    // A thread that left a private notebook keeps its limits on itself (scopes/inherit.ts).
    threadPrivate: async (id) =>
      (await scopeStore.getPatch('thread', id)).patch.data_leaves_machine === false,
  });
  // Decision models (docs/decisions.md): one router for Auto review, flow routers, fact-check triage and the rest.
  const freeCounters = new Counters(settings);
  // BG1: spend caps (switch, ask or stop), your margins on free allowances, and the switches made for money.
  const routeSpend = new PgSourceSpend(sql, owner.workspaceId);
  const budget = new Budget({
    settings,
    spend: new PgCapSpend(
      sql,
      owner.workspaceId,
      (provider) =>
        registry
          .all()
          .filter((m) => m.provider === provider)
          .map((m) => m.id),
      (source, from, to) => routeSpend.spentUsd(source, from, to),
    ),
    notify: (n) =>
      events.publish({
        type: 'notification',
        id: n.id,
        level: 'info',
        title: n.title,
        body: n.body,
        action: { label: 'Open spend and limits', href: '/settings/models' },
        category: 'health',
      }),
    time: (iso) => fabric?.timeOf(iso) ?? iso,
  });
  await budget.load();
  const freeAllowances = new Allowances(freeCounters, ALLOWANCES, Date.now, budget.margins);
  const decisions = new DecisionRouter({
    settings,
    counters: freeCounters,
    allowances: freeAllowances,
    secrets,
    privacy,
    ledger: callLedger,
    // SK1: the route the person chose to try first for triage and decisions.
    pinned: () => {
      const id = DecisionRouteId.safeParse(jobModels.route('triage'));
      return id.success ? id.data : null;
    },
    // IL1a (DM1): each pick is weighed later: overturned when the person routes or asks again, else it held up.
    onReceipt: (r, ctx) => {
      if (signals) signalReceipt(signals, liveGuardActive)(r, ctx);
    },
  });
  // SC3b: the harm_intent question set, over DM1's router (rules only when no decision model answers).
  const harmIntent = new HarmIntent({ decider: decisions });
  // SC4: notebook labels (Normal, Sensitive, Private) and the need-to-know check on what leaves a Sensitive one.
  const labels = new Labels({
    store: new PgLabelStore(sql),
    isPrivate: (id) => scopeStore.isPrivate(id),
    threadNotebook: (id) => scopeStore.threadNotebook(id),
  });
  const runPurposes = new PgPurposeStore(sql);
  const needToKnowLog = new PgNeedToKnowLog(sql);
  const entityMemo = new Map<string, { at: number; names: string[] }>();
  const needToKnow = new NeedToKnow({
    labels,
    decider: decisions,
    log: needToKnowLog,
    // The notebook's own names, for the rules when no decision model answers: from its titles, kept ten minutes.
    entities: async (nb) => {
      const held = entityMemo.get(nb);
      if (held && Date.now() - held.at < 10 * 60_000) return held.names;
      const rows = await sql<{ t: string }[]>`
        (select title as t from core.notebooks where id = ${nb})
        union all (select title as t from core.threads where notebook_id = ${nb} order by updated_at desc limit 300)
        union all (select title as t from core.notes where notebook_id = ${nb} order by updated_at desc limit 300)`;
      const names = entityCandidates(rows.map((r) => r.t ?? ''));
      entityMemo.set(nb, { at: Date.now(), names });
      if (entityMemo.size > 200) entityMemo.delete(entityMemo.keys().next().value as string);
      return names;
    },
    // What the run's outgoing text is for: what you said, else the goal you or the agent set (never a title).
    purposeOf: async ({ runId, threadId }) => {
      const said = runId ? await runPurposes.get(runId) : null;
      if (said) return said;
      if (!threadId) return null;
      const row = await taskService.currentRow(threadId).catch(() => null);
      const goal = row?.state.goal;
      return goal && goal.source !== 'title' ? goal.text : null;
    },
  });
  // A private notebook may use hosted decisions only when allowed, but a decision server on this machine always counts.
  privacy.setLocalAvailable((capability) =>
    capability === 'decisions_off_machine' ? decisions.localAvailable() : false,
  );
  const autoPlans = new PgPlanStore(sql);
  // HO2a's storage, read by Auto mode for a run's goal and decisions (and by the task-state log below).
  const taskBackend = new PgTaskBackend(sql, owner.workspaceId);
  let presetNow: string = readPreset((await settings.get<string>(SETTING.preset)) ?? config.tools?.preset);
  const gateAuto = {
    review: new AutoReview({
      reviewers: coreReviewers({ decisions, gateway: gateway.as('permission'), registry }),
      // SC7: the larger model, asked only when the decision model was unsure.
      larger: largerReviewers({ gateway: gateway.as('permission'), registry }),
      plans: autoPlans,
      // SC7: the run's verdict cache, kept with the run record so a resumed run starts from it.
      verdicts: new AutoVerdictCache({ store: new PgVerdictStore(sql) }),
      // SC7: the run's goal and decisions, only as the agent or the person wrote them (sources.ts).
      runContext: async (runId) => {
        const [row, evs] = await Promise.all([taskBackend.row(runId), taskBackend.events(runId)]);
        return row || evs.length ? reviewContext(row?.state ?? null, evs) : null;
      },
      // R1: your chain, thresholds and cap; a model you chose; the run's model decisions so far.
      config: () => autoReviewSettings.current(),
      modelReviewer: chosenReviewers({ gateway: gateway.as('permission'), registry }),
      modelDecisions: (runId) => decisionTallies.modelDecisions(runId),
      emit: (runId, event) => runEvents.append(runId, event),
      // Reviewer offline: once per outage, quietly (no toast); the Cockpit shows one line.
      onReviewerStatus: (st) =>
        void events
          .publish({
            type: 'auto.reviewer',
            status: st.status === 'offline' ? 'offline' : 'online',
            outage_id: st.outage_id,
            reason: st.reason,
            local_only: st.local_only,
          })
          .catch(() => undefined),
    }),
    enabled: () => presetNow === 'auto',
  };
  forgetVerdicts = (prefix) => void gateAuto.review.forget(prefix);
  const applyPreset = async (raw: string) => {
    // R1: the global tier; hands_off (retired) reads as Auto.
    const preset = readPreset(raw);
    presetNow = preset;
    policy = await loadCedarEvaluator({ files: config.policies, preset });
    autonomy.setGlobal(tierOfPreset(preset));
    log.info({ preset }, 'permission preset changed');
  };
  // The permission preset: PUT /permissions/preset sets it, and so does undoing a change to it (held settings).
  const presetStore: {
    get(): Promise<PermissionPreset>;
    set(next: PermissionPreset): Promise<void>;
  } = {
    get: async () => readPreset((await settings.get<string>(SETTING.preset)) ?? config.tools?.preset),
    set: async (next) => {
      // R1: hands_off is still accepted and saved as Auto.
      const preset = readPreset(next);
      await settings.set(SETTING.preset, preset);
      await applyPreset(preset);
    },
  };
  const policyRef: PolicyEvaluator = {
    forbids: (r) => policy.forbids(r),
    escalation: (r) => policy.escalation(r),
    relax: (r) => policy.relax?.(r) ?? null,
    readOnlyShell: () => policy.readOnlyShell?.() ?? false,
  };
  // R1: every gate reads each call's tier, runs that tier's policy, holds your rules and tallies the run.
  const gateAutonomy: GateAutonomy = {
    for: (input) => autonomy.for(input),
    policyFor: (tier) => tierPolicies.get(PRESET_OF_TIER[tier]) ?? policyRef,
  };
  const gateR1 = {
    autonomy: gateAutonomy,
    userRules: () => autoReviewSettings.current().rules,
    onDecided: (o: { runId: string; rung: Parameters<DecisionTallies['note']>[1]; capped: boolean }) =>
      void decisionTallies.note(o.runId, o.rung, o.capped),
  };
  const privateMcp = new PrivateMcp({ settings, specOf: (n) => mcp.specOf(n) });
  // SC3a: the fixed harm floors, with caps the person can raise from Settings (the paired browser only).
  const safetyCaps = new SafetyCapsStore(settings);
  await safetyCaps.load();
  const harmGuard = new HarmGuard(safetyCaps.current);
  // SC3b: what each run and thread read from outside, kept with the run record (core.run_taint).
  const taintLedger = new TaintLedger({ store: new PgTaintStore(sql) });
  // SC6: the network and supply-chain floors, shared by every gate so a yes holds across them for its run.
  const outbound = w22.outboundGuard(systemResolve); // moved to wiring/guards.ts unchanged
  // AM1: agent mail (wiring/am1.ts): its fixed check joins the gate's below, its tool and routes mount at the end.
  const mail = w22.newMail({ sql, owner, scopes, autonomy, outbox, events, taint: taintLedger });
  // CT1: agents and GPU nodes, and outward repository actions: fixed rules the gate runs on the real arguments.
  const computeAgent = new ComputeAgent({ client: compute, settings, caps: safetyCaps.current });
  await computeAgent.load();
  for (const t of computeAgent.tools()) tools.register(t, overrideFor(config.tools?.tools, t.action));
  const fixedChecks = composeFixed(
    computeAgent.fixed,
    new RepoGuard(repos, github),
    w22.worktrees.guard(repos),
    mail.guard,
  ); // RP2c, AM1
  const inAutoTierOf = autoTierOf(scopes, autonomy); // AZ1: a scope that cannot be read is private (wiring/az1.ts)
  let undoService: ReturnType<typeof wireUndo>['service'] | null = null;
  // Every gate is built from these checks (permissions/factory.ts); a gate leaves one out only through its profile.
  const gateChecks: GateRoot = {
    policy: policyRef,
    ...gateR1,
    undo: undoForGate(() => undoService, workspace),
    notebookOf: async (id) => (await threads.getThread(id).catch(() => undefined))?.notebook_id ?? null,
    notebookFolders: () => projectFolders.mainFolders(), // the data-folder floor closes another notebook's folder (ownData.ts)
    store: permissions,
    scopes,
    auto: gateAuto,
    mcpTools: mcpGuard,
    mcpPrivate: privateMcp,
    harm: harmGuard,
    outbound,
    fixed: fixedChecks,
    taint: taintLedger,
    harmIntent,
    needToKnow,
  };
  // A gate rooted at the folder an engine, Claude Code or the terminal works in.
  const folderGate = (root: string) =>
    gateFor(gateChecks, GATE.folder, {
      workspaceRoot: root,
      fs: nativeProbe(),
      projectFolder: projectAt(() => projectFolders, root),
    });
  const gate = gateFor(gateChecks, GATE.root, {
    workspaceRoot: workspace.root,
    fs: workspace.probe(),
    projectFolder: w22.worktrees.gateFinder(projectFolderFor(() => projectFolders)), // RP2a: the run's own worktree
  });
  const heldRuns = w22.newHeldRuns(env.ANCILE_APPROVAL_TTL_S * 1000, gate); // DI3: runs paused on a question the approvals pass must leave alone; a press is decided at the gate
  // Durable runs.
  // RL1a: the run ledger, written inside the run store's own transactions; it tells the bus when a row moves.
  const runLedger = new PgRunLedger(sql, owner.workspaceId, {
    onChanged: (c) => void events.publishMessage('run.ledger.changed', c).catch(() => undefined),
  });
  const runStore = new PgRunStore(sql, runLedger);
  // RL1c: what agents do with compute is recorded in the ledger (it used to be a list in a setting).
  computeAgent.setEffects(runLedger);
  // HO2a: each run's task state (the event log and its fold). The writers here need no model; a fault is
  // logged and never stops a run (run_steps and approval_records stay the records of truth).
  // HO2b: every committed write tells the bus that the thread's state moved (ids and a revision, no content).
  const taskStates = new TaskStateLog(
    taskBackend,
    undefined,
    (c) => void events.publishMessage('task.state.changed', c).catch(() => undefined),
  );
  const taskContext = pgContextOf(sql);
  const taskRecorder = new TaskRecorder(taskStates, taskContext, (run_id, err) =>
    log.warn({ run_id, err: (err as Error).message }, 'could not record task state'),
  );
  // HO2b: the model-free writers for files: what Claude Code's write tools and a lab run really changed.
  const turnWork = new TurnWork(taskRecorder, taskStates, taskContext);
  const labFiles = new LabFileMirror(taskRecorder);
  // The folders a thread's files live in: its lab folder, then its notebook's project folder when it is usable.
  const taskRoots = async (threadId: string): Promise<string[]> => {
    const f = await projectFolders.resolveProjectFolder({ threadId }).catch(() => null);
    return [resolve(workspace.dir, 'labs', threadId), ...(f && f.state === 'ready' ? [f.path] : [])];
  };
  // HO2b: what the Task tab shows, what a person edits, what a model reads, and the compaction refresh.
  const taskService = new TaskStateService({
    log: taskStates,
    contextOf: taskContext,
    paths: pgPathSource(sql),
    // The reality check reads the thread's project folder when it is usable; no folder, no check.
    rootsOf: taskRoots,
    // A private thread's refresh is asked of the utility models only if every one of them runs here.
    utilityIsLocal: () => {
      try {
        const chain = registry.chain('utility');
        return chain.length > 0 && chain.every((m) => isLocalModel(m));
      } catch {
        return false;
      }
    },
  });
  // HO2c: where and on what a run works (folder, engine and version, models), written as it takes its first step
  // so the resume check can tell that any of them has moved.
  const envCapture = new EnvCapture({
    recorder: taskRecorder,
    current: async (runId) => (await taskStates.get(runId))?.state.env ?? null,
    read: async (runId) => {
      const run = await runStore.get(runId);
      if (!run?.threadId) return null;
      const [row, folder] = await Promise.all([
        runLedger.get(runId).catch(() => null),
        projectFolders.resolveProjectFolder({ threadId: run.threadId }).catch(() => null),
      ]);
      const engine = row?.engine ?? null;
      return {
        folderPath: folder?.path ?? null,
        gitRoot: null,
        engine,
        engineVersion:
          engine === 'claude_code'
            ? ((await claudeCode.service.status().catch(() => null))?.version ?? null)
            : null,
        models: row?.models ?? [],
      };
    },
  });
  // One sender per thread across windows (threads/send-lock.ts).
  const sendLocks = new PgSendLocks(sql);
  // One repository in two folders: folder notebooks that are one repository (claudecode/same-repo.ts).
  const sameRepo = new SameRepoFinder({
    projects: () => claudeCodeStore.projects(owner.workspaceId),
    notebook: async (id) => {
      const n = await notebooks.get(id);
      return n && n.workspace_id === owner.workspaceId && !n.archived_at ? { title: n.title } : null;
    },
    pairs: new PgRepoPairStore(sql),
    // Notebook merge (notebooks/merge.ts) is wired below, so a pair can be merged.
    canMerge: true,
  });
  // Anonymous usage statistics (docs/telemetry.md): off until you say yes.
  let tierNow: () => 'free' | 'pro' | 'max_access' = () => 'free';
  const telemetry = new Telemetry({
    store: new PgTelemetryStore(sql),
    settings,
    version: VERSION,
    channel: env.NODE_ENV === 'production' && !VERSION.includes('-') ? 'release' : 'dev',
    endpoint: telemetryEndpoint(env.NVX_TELEMETRY_URL),
    tier: () => tierNow(),
    env: serverEnv,
  });
  // IL1a: tool results become tool and connector signals (an MCP server's tools count for the server).
  const runEvents = signalRunEvents(
    observeRunEvents(new PgRunEventLog(sql), telemetry),
    { count: (s) => signals?.count(s) },
    (tool) => {
      try {
        const action = tools.get(tool)?.action ?? '';
        const server = /^mcp\.([^.]+)\./.exec(action)?.[1];
        return server ? { kind: 'connector', subject: server } : { kind: 'tool', subject: tool };
      } catch {
        return { kind: 'tool', subject: tool };
      }
    },
  );
  const threads = new PgThreadRepo(sql);
  const undo = wireUndo({ dataDir, tools, workspace, hostGuard, runStore, threads, labFiles });
  undoService = undo.service; // AZ1
  w22.wireRepoTree({ repos, undo: undo.service, gateway, registry, privacy, env }); // RP1bc: wiring/rp1bc.ts
  w22.worktrees.bind({
    dataDir,
    sql,
    runStore,
    gate,
    undo: undo.service,
    threads,
    owner,
    cancel: (id) => worker.cancel(id),
    taint: taintLedger,
  }); // RP2a
  const branchStore = new PgBranchStore(sql);
  let memoryFiles: { exists(path: string): Promise<boolean> } | undefined;
  const notesKit = w22.wireNotes({ sql, dataDir, owner, scopeStore, config, env, memory: () => memoryFiles });
  const notebooks = notesKit.notebooks;
  // IL1a: the signal layer (signals/service.ts). Counts only; nothing on a turn waits for it.
  signals = new SignalService({
    store: new PgSignalStore(sql),
    liveTest: liveGuardActive,
    notebook: async (id) => {
      const n = await notebooks.get(id);
      if (!n) return null;
      const isPrivate = await scopeStore.isPrivate(id).catch(() => true);
      return {
        private: isPrivate,
        shared: isPrivate ? await privacy.allows('signals_shared', { notebookId: id, private: true }) : false,
        // The live tests' own notebook (scripts/test-live.mjs): nothing done there is counted.
        test: /^Live tests\b/.test(n.title),
      };
    },
    runNotebook: async (runId) => {
      const run = await runStore.get(runId);
      return run?.threadId ? ((await threads.getThread(run.threadId))?.notebook_id ?? null) : null;
    },
    model: (id) => {
      const m = registry.get(id);
      return m
        ? { name: m.display_name, tier: registry.tierOf(m), outputPerMtok: m.price.output_per_mtok }
        : null;
    },
    // MM1: a pattern of corrections on one kind of task proposes a model quirk through the memory module. A
    // proposal only (run_outcome is never written without your yes); only the shared record, so a private
    // notebook's pattern never reaches a memory file.
    onPattern: (p) => {
      if (p.scope !== 'global') return;
      void Promise.resolve()
        .then(() => memory.consider(patternLesson(p, registry.get(p.subject)?.display_name ?? p.subject)))
        .catch((err) => log.warn({ err }, 'could not propose a lesson from a pattern of corrections'));
    },
  });
  const signalLayer: SignalService = signals;
  void signalLayer.load();
  // RF1a: the efficiency layer, part 1. The stuck check asks DM1's decision models (a private notebook only one on
  // this computer); lean context follows the tier (R1) and never changes a private notebook without asking.
  // Settings â€º Models â€º Spend and limits: each part can be switched off (read when used; absent or unreadable: on).
  const efficiencyOn = async (key: 'advanced.stuckCheck' | 'advanced.leanContext' | 'advanced.retro') =>
    (await preferences.get('everywhere')).values[key] !== false;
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
      summarise_early: prefApplier(() => preferences, 'advanced.plannedCompaction', true),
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
            (await preferences.get('everywhere')).values['advanced.plannedCompaction'] !== false,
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
  registry.setRecordReader(signalLayer);
  const countFinished = signalFinished(signalLayer);
  gateway.onFinished((c) => {
    countFinished(c);
    // BG1: a cap is honoured before the next rebuild reads the receipts.
    if (fabric && c.costUsd > 0) {
      budget.noteSpend(c.model, fabric.sourceOf(c.model), c.costUsd);
      void fabric.refresh().catch(() => undefined);
    }
  });
  // Works with Claude Code (docs/claude-code.md): the person's own CLI, read
  // through the Claude bridge (a separate MIT program holding Anthropic's SDK).
  const claudeCodeStore = new PgClaudeCodeStore(sql);
  // The test profile (ANCILE_PROFILE=e2e) never reaches a real model, and ANCILE_CLAUDE_CODE=off switches
  // the whole Claude Code module off: no bridge, no detection, no import, no models (e2e-guard.ts).
  installSendGuard(env.ANCILE_PROFILE);
  // A live test run (`pnpm test:live`) lists the only models Core may call and the most it may spend (LT1).
  if (installLiveGuard(env.ANCILE_LIVE_ALLOW, env.ANCILE_LIVE_CAP_USD)) {
    const g = liveStatus();
    log.warn(
      { allow: g?.allow, cap_usd: g?.cap_usd },
      'Live test guard is on: only the listed models can be called',
    );
  }
  const claudeOff: string | null =
    env.ANCILE_PROFILE === 'e2e'
      ? 'Off in the test profile'
      : env.ANCILE_CLAUDE_CODE === 'off'
        ? 'Switched off (ANCILE_CLAUDE_CODE=off)'
        : null;
  const claudeCode = createClaudeCode({
    off: claudeOff,
    workspaceId: owner.workspaceId,
    dataDir: resolve(env.ANCILE_DATA_DIR),
    logLevel: env.ANCILE_LOG_LEVEL,
    settings,
    bus: events,
    threads,
    notebooks,
    store: claudeCodeStore,
  });
  // Claude Code's own MCP servers get the same rug-pull guard as NVX Ancile's (docs/plugins.md).
  watchClaudeCodeMcp(claudeCode.bridge, mcpGuard);
  notebookKeepsLocal = async (id) => {
    try {
      return keepsLocal(await scopes.effective({ notebookId: id }));
    } catch {
      return true;
    }
  };
  const kn = knowledgeClient({
    baseUrl: env.KNOWLEDGE_URL,
    serviceToken: env.ANCILE_SERVICE_TOKEN,
    // A search in a private notebook, or one that keeps its data here, embeds its query on this computer (SR4).
    searchLocalOnly: async (b) =>
      typeof b.notebook_id === 'string' ? notebookKeepsLocal(b.notebook_id) : false,
  });
  // The code interpreter (docs/interpreter.md): python_run runs in a Cockpit window's sandbox.
  const pyodide = new PyodideRuntime({ dataDir: resolve(env.ANCILE_DATA_DIR) });
  const interpreterFigures = new PgFigureStore(sql);
  const interpreter = new InterpreterService({
    figures: interpreterFigures,
    publish: (e) => events.publish(e),
  });
  tools.register(
    pythonTool(interpreter, attachedFiles({ threads, kn, scopes })),
    overrideFor(config.tools?.tools, 'code.run'),
  );
  // image_generate (docs/images.md): a provider from config/images.yaml, behind the permission gate.
  const images = new ImageService({
    store: imageStore,
    config: () => config.images,
    secrets,
    scopes,
    threads,
    onImage: (source, kind) => {
      telemetry.feature(`image_${source}`);
      if (kind) telemetry.feature(`image_provider_${kind}`);
    },
  });
  await images.providers().catch(() => undefined);
  tools.register(imageTool(images), overrideFor(config.tools?.tools, 'image.generate'));
  setInterval(() => void imageStore.sweep().catch(() => undefined), 60 * 60_000).unref();
  // Passages per turn and per source (config/retrieval.yaml), and what became of cited sources (track G).
  const retrievalLimits = {
    k: config.retrieval?.k ?? DEFAULT_LIMITS.k,
    perSource: config.retrieval?.per_source_max ?? DEFAULT_LIMITS.perSource,
  };
  const tombstones = new PgTombstoneStore(sql);
  const integrity = sourceIntegrity({ workspaceId: owner.workspaceId, tombstones, kn });
  // Memory: a git repository of markdown files, indexed, injected and learned into.
  const memoryProvider = new GitMemoryProvider({
    root: resolve(env.ANCILE_DATA_DIR, 'memory'),
    author: { name: env.ANCILE_MEMORY_AUTHOR_NAME, email: env.ANCILE_MEMORY_AUTHOR_EMAIL },
    template: resolve(
      env.ANCILE_MEMORY_TEMPLATE_DIR ?? resolve(env.ANCILE_CONFIG_DIR, '..', 'memory-template'),
    ),
  });
  const ownerName =
    (await sql<{ display_name: string }[]>`select display_name from core.users where id = ${owner.userId}`)[0]
      ?.display_name ?? 'You';
  const memoryIndexSink = new PgMemoryIndexSink(sql);
  memoryFiles = memoryProvider;
  const memoryIndex = new MemoryIndex(memoryProvider, memoryIndexSink);
  const memoryProposals = new PgProposalStore(sql);
  // RF1b: project facts become lessons through the memory module; set below, once memory exists.
  let factLedger: FactLedger | undefined;
  const memory = new MemoryService({
    // M7: neighbours by meaning, from a model on this computer (Knowledge's local one); words when none is ready.
    // Vectors are kept in core.memory_entries. The "Read memory once a thread goes quiet" setting decides batching.
    embedder: (texts) => kn.post<{ model: string; vectors: number[][] }>('/embeddings/text', { texts }),
    vectors: memoryIndexSink.vectorStore(),
    hiddenEntries: async (notebookId) => (factLedger ? factLedger.hidden(notebookId) : new Set()),
    // C2: memory learning waits while memory is low.
    guardWait: () => hostGuard.guard.hold('memory_learning', 'Memory learning'),
    provider: memoryProvider,
    index: memoryIndex,
    proposals: memoryProposals,
    config: config.memory ?? DEFAULT_MEMORY_CONFIG,
    user: { name: ownerName, email: `${owner.userId}@ancile.local` },
    settings,
    // R1 (GR3): the tier of the thread or notebook a fact came from: Manual proposes, Auto applies (with Undo).
    autonomyOf: async ({ threadId, notebookId }) =>
      autonomy.for({ threadId, notebookId, private: await privateOf({ threadId, notebookId }) }).tier,
    bus: events,
    // HO2b: the run that proposed a note is told to its task state (the proposal, and the commit if it was applied).
    onRunProposal: async (e) => {
      await taskRecorder.mirrorMemoryProposal(e.runId, e.proposalId);
      if (e.applied && e.commit) await taskRecorder.mirrorNote(e.runId, e.targetPath.slice(0, 120), e.commit);
    },
    utility: utilityFrom({
      gateway: gateway.as('memory'),
      registry,
      promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
    }),
    privacy,
    threads,
    // M10: the folder whose files an entry may cite. TODO(phase-5): every ready folder, not just the first.
    workFolder: async () => (await projectFolders.readyRoots())[0]?.path ?? null,
    notebook: async (id) => {
      const n = await notebooks.get(id);
      return n ? { id: n.id, slug: n.slug, title: n.title } : null;
    },
    // Whose a notebook's memory file is, for moving an entry out of a private one (M6).
    notebooks: notebookLookup({ workspaceId: owner.workspaceId, notebooks, scopes: scopeStore }),
  });
  factLedger = new FactLedger({
    store: new PgFactStore(sql),
    memory,
    notebook: async (id) => {
      const n = await notebooks.get(id);
      return n ? { id: n.id, slug: n.slug, title: n.title } : null;
    },
    enabled: async () => (await preferences.get('everywhere')).values['advanced.projectFacts'] !== false,
  });
  // Answers still work without memory; Health and the Memory page say why. With no git found, a portable copy is
  // being fetched (IN1) and that can take a minute: start-up does not wait for it, and memory starts when it is there.
  const startMemory = () =>
    memory.start().catch((err: unknown) => log.error({ err }, 'memory could not start'));
  if (await gitBinary().locate()) await startMemory();
  else
    void gitBinary()
      .ensure()
      .then(startMemory, (err: unknown) =>
        log.error({ err }, 'memory could not start: there is no git to keep its history with'),
      );
  // One-click local models (docs/models.md): Ollama's pull, or fastembed via Knowledge.
  const localModels = new LocalModels({
    catalogue: config.localModels?.models ?? [],
    ollamaUrl: env.OLLAMA_BASE_URL ?? 'http://localhost:11434',
    registry,
    kn,
  });
  // SU1: chats brought in from ChatGPT, Claude or Open WebUI; unfinished imports carry on after a restart.
  const chatImports = new ChatImportService({
    store: new PgChatImportStore(sql),
    threads,
    workspaceId: owner.workspaceId,
    dir: join(dataDir, 'imports'),
  });
  void chatImports.resume().catch((err: unknown) => log.warn({ err }, 'chat imports did not resume'));
  // LM1: which Ollama models are in memory, with Unload, Keep loaded and warm-on-pick.
  const loadedModels = new LoadedModels({
    ollama: new OllamaClient({ baseUrl: env.OLLAMA_BASE_URL ?? 'http://localhost:11434' }),
    registry,
    probe: { totalmem: () => osTotalmem() },
  });
  // TX1b: with Saver on, memory over its budget is an index; this reads one note of it in full.
  tools.register(
    memoryOpenTool({ open: (id, req) => memory.openEntry(id, req) }),
    overrideFor(config.tools?.tools, 'memory.read'),
  );
  // Export and import (docs/memory.md): imports only ever propose.
  const memoryTransfer = new MemoryTransfer({
    service: memory,
    provider: memoryProvider,
    index: memoryIndex,
    proposals: memoryProposals,
    user: { name: ownerName, email: `${owner.userId}@ancile.local` },
    notebooks: notebookLookup({ workspaceId: owner.workspaceId, notebooks, scopes: scopeStore }),
    memoryWritable: async (id) => (await scopes.effective({ notebookId: id })).scope.memory_write,
  });
  // The lab lane: optional, it needs Bun. Core is its only way to a model.
  const engine =
    env.AGENT_ENGINE_URL && env.AGENT_ENGINE_TOKEN
      ? new HttpEngine(env.AGENT_ENGINE_URL, env.AGENT_ENGINE_TOKEN)
      : null;
  const labPasses = new LabPasses();
  const mirror = engine
    ? new LabMirror({
        engine,
        events: runEvents,
        gate,
        permissions,
        bus: events,
        ledger: hostGuard.ledger,
        userId: owner.userId,
        approvalTtlMs: env.ANCILE_APPROVAL_TTL_S * 1000,
        tools,
        passes: labPasses,
        // The lab lists its hosted tools per running thread: tell it when that changes.
        onTurns: () => labMcp?.changed(),
        onStep: undo.lab.onStep,
      })
    : null;
  mirror?.start();
  // The hosted MCP tools, offered to the lab as one server behind its gateway token. The engine's
  // connection carries no thread, so a call is tied to the lab runs working now and their notebooks.
  const labMcp =
    engine && mirror && env.AGENT_GATEWAY_TOKEN
      ? new LabMcpEndpoint({
          registry: tools,
          gate,
          passes: labPasses,
          token: env.AGENT_GATEWAY_TOKEN,
          userId: owner.userId,
          workspaceId: owner.workspaceId,
          turns: () => mirror.activeTurns(),
          notebookOf: async (threadId) => (await threads.getThread(threadId))?.notebook_id ?? null,
          version: VERSION,
        })
      : null;
  // PV6: a lab run in a notebook that keeps its data here is answered by models on this computer only.
  const labPrivacy = wirePv6({ mirror, threads, scopes, registry });
  // Live Claude Code sessions (docs/claude-code.md): turns run in the person's own
  // Claude Code through the bridge; Ancile's MCP server gives them the notebook's sources.
  const claudePasses = new LabPasses();
  const claudeSecret = randomBytes(32).toString('base64url');
  // ---- Phase 3 (C): context links and notebook merge (docs/notebooks.md) ----
  /** Context packs attached to a thread or its notebook (Pro); set once Pro has loaded. */
  let proTurnContext: NonNullable<LinkServiceDeps['packs']> = async () => [];
  const summaryOf = threadSummary({ threads, branches: branchStore });
  const contextLinks = new LinkService({
    workspaceId: owner.workspaceId,
    store: new PgLinkStore(sql),
    scopes,
    lookup: {
      thread: async (id) => {
        const t = await threads.getThread(id);
        return t ? { title: t.title, notebook_id: t.notebook_id, workspace_id: t.workspace_id } : null;
      },
      notebook: async (id) => {
        const n = await notebooks.get(id);
        return n ? { title: n.title, workspace_id: n.workspace_id } : null;
      },
    },
    summaryOf,
    packs: (q) => proTurnContext(q),
    // SC4: a thread that reads a Sensitive notebook or thread across a link becomes Sensitive.
    labels,
  });
  // S1: the model reads the notebook's sources itself (list_sources, search_sources, read_source).
  const sourceContentOf = (id: string, version?: number) =>
    kn.get<{ markdown: string; version: number }>(
      `/sources/${encodeURIComponent(id)}/content?workspace_id=${encodeURIComponent(owner.workspaceId)}${version ? `&version=${version}` : ''}`,
    );
  const alwaysDeps = {
    marks: async (id: string) => (await notebooks.get(id))?.always_include ?? [],
    sources: (id: string) => notebookSourceList(kn, id),
    content: (id: string) => sourceContentOf(id),
  };
  const sourceAccessFor = sourceAccess({
    scopes,
    links: contextLinks,
    notebookTitle: async (id) => (await notebooks.get(id))?.title ?? null,
  });
  for (const t of sourceTools({
    retriever: knowledgeRetriever(kn, retrievalLimits),
    workspaceId: owner.workspaceId,
    limits: retrievalLimits,
    access: sourceAccessFor,
    sources: (id) => notebookSourceList(kn, id),
    content: sourceContentOf,
    always: async (id) => (await notebooks.get(id))?.always_include.map((m) => m.source_id) ?? [],
  }))
    tools.register(t, overrideFor(config.tools?.tools, t.action));
  const notebookMerge = new NotebookMergeService({
    workspaceId: owner.workspaceId,
    store: new PgMergeStore(sql),
    scopes: scopeStore,
    kn,
    memory: {
      read: async (path) => {
        try {
          const f = await memory.file(path);
          return { content: f.content, version: f.version };
        } catch (err) {
          // Only a missing file is "no memory"; anything else stops the merge (notebook.merge_memory_unreadable).
          const code = (err as { code?: string }).code;
          if (code === 'memory.not_found' || code === 'ENOENT') return null;
          throw err;
        }
      },
      save: async (path, content, base, message) => {
        const r = await memory.save(path, { content, base_sha: base, message });
        return { version: r.version };
      },
      revert: async (sha) => {
        await memory.revert(sha);
      },
    },
  });
  // ---- end Phase 3 (C) ----
  const ccHost = env.ANCILE_HOST === '0.0.0.0' || env.ANCILE_HOST === '::' ? '127.0.0.1' : env.ANCILE_HOST;
  /** A notebook's sources, id and title (the MCP server's list, and what a live session is told changed). */
  const notebookSources = async (id: string) =>
    (
      await kn.get<{ id: string; title: string }[]>(
        `/notebooks/${encodeURIComponent(id)}/sources?workspace_id=${encodeURIComponent(owner.workspaceId)}`,
      )
    ).map((s) => ({ id: s.id, title: s.title }));
  const claudeMcpDeps: ConstructorParameters<typeof ClaudeMcpEndpoint>[0] = {
    secret: claudeSecret,
    registry: tools,
    gate,
    passes: claudePasses,
    userId: owner.userId,
    workspaceId: owner.workspaceId,
    version: VERSION,
    thread: async (id) => {
      const t = await threads.getThread(id);
      if (!t || t.workspace_id !== owner.workspaceId) return null;
      const nb = t.notebook_id ? await notebooks.get(t.notebook_id) : undefined;
      return { notebookId: t.notebook_id, notebookTitle: nb?.title ?? null };
    },
    search: ({ notebookId, query, k, sourceIds }) =>
      kn.post('/search', {
        workspace_id: owner.workspaceId,
        notebook_id: notebookId,
        ...(sourceIds?.length && { source_ids: sourceIds }),
        query,
        k,
        mode: 'hybrid',
        rerank: true,
      }),
    notebookSources,
    sourceList: (id) => notebookSourceList(kn, id),
    sourceContent: (id) =>
      kn.get<{ markdown: string }>(
        `/sources/${encodeURIComponent(id)}/content?workspace_id=${encodeURIComponent(owner.workspaceId)}`,
      ),
    memorySearch: async (q, limit) => (await memory.search(q, limit)).items,
    passages: (threadId, hits) => claudeLive.passages(threadId, hits),
    traceOf: (threadId) => claudeLive.traceOf(threadId),
    sourceIdsOf: (threadId) => claudeLive.sourceIdsOf(threadId),
    limits: retrievalLimits,
    // Claude Code reads through a link only where its scope and the linked one allow Claude Code.
    linkedNotebooks: async (threadId) =>
      (await contextLinks.forTurn(threadId, { engine: 'claude_code', local: false })).notebooks,
  };
  const claudeMcp = new ClaudeMcpEndpoint(claudeMcpDeps);
  // EH1e: the same server for Codex and the ACP engines, one key per engine, so a token binds one thread and one
  // engine. Their linked notebooks and live passages are Claude Code's own; engines read the thread's notebook.
  const engineMcp = new EngineMcpProxy({
    ...claudeMcpDeps,
    passages: undefined,
    traceOf: undefined,
    sourceIdsOf: undefined,
    linkedNotebooks: undefined,
    // EH1f: an ask about an engine's call is the same card any other ask raises, held until it is answered.
    ask: (engine, threadId, a) =>
      acpLive.askProxied(threadId, {
        engine,
        name: a.name,
        input: a.args,
        action: a.action,
        decision: a.decision,
        recheck: a.recheck,
        signal: a.signal,
      }),
  });
  const mcpOffers = new McpOfferService({
    secret: claudeSecret,
    url: (engine) =>
      `http://${ccHost.includes(':') ? `[${ccHost}]` : ccHost}:${env.ANCILE_PORT}/mcp/engine/${encodeURIComponent(engine)}`,
    codexOthers: async () => (await mcpDetector.detect('codex')).servers.map((x) => x.name),
    // EH1f: the engine's card lists a server it was left with on.
    onChange: (engine, servers) => engineRegistry.noteLeftOn(engine, servers),
  });
  // ---- Engines (docs/engines.md): one thread, any model ----
  const engineStore = new PgEngineStore(sql);
  /** Bridge handles Claude Code as a model drives (their events are not a live session's). */
  const modeAHandles = new Set<string>();
  // ---- end Engines ----
  const planLimits = new PlanLimits({
    settings,
    bridge: claudeCode.bridge,
    cli: () => claudeCode.service.cliPath(),
    env: () => claudeCode.service.cliEnv(),
    openHandle: () => claudeLive.openHandle(),
    samples: new PlanSamples(new PgPlanSampleStore(sql)),
    bus: events,
  });
  // Admin â†’ Plugins: the MCP servers you have in Claude Code, read-only (claudecode/mcp-list.ts).
  const claudeMcpList = new ClaudeCodeMcpList({
    settings,
    bridge: claudeCode.bridge,
    cli: () => claudeCode.service.cliPath(),
    env: () => claudeCode.service.cliEnv(),
    folders: async () => (await claudeCode.service.projects()).map((p) => p.cwd),
    ignoreHandle: (h) => modeAHandles.has(h),
    bus: events,
  });
  claudeMcpList.watch();
  // Use, add and remove Claude Code's MCP servers, only through its own `claude mcp` command.
  const claudeMcpManage = new ClaudeCodeMcpManage({
    cli: claudeCode.cli,
    servers: mcpServers,
    settings,
    sourceOf: async (name) =>
      (await claudeMcpList.get()).servers.find((s) => s.name === name)?.source ?? null,
    changed: () => void claudeMcpList.get({ refresh: true }).catch(() => undefined),
  });
  const mcpPresets = new McpPresets(mcpServers);
  // HO2c: continue on another model (critical handover), hand a run's record to an engine, ask the agent that did it.
  const taskPaths = pgPathSource(sql);
  const summarySource: SummarySource = {
    summaries: (id) => branchStore.summaries(id, 'compaction'),
    pathIds: async (id, head) => {
      const byId = new Map(asTree(await threads.messages(id)).map((m) => [m.id, m] as const));
      const h = head ?? (await threads.getThread(id))?.active_head_id ?? null;
      if (!h || !byId.has(h)) return [];
      return ancestorPath(byId, h).map((m) => m.id);
    },
  };
  const summaryFor = (
    threadId: string,
    headId: string | null,
    windowTokens: number | null,
    reserve: number,
  ) => pickSummary(summarySource, threadId, headId, windowTokens, reserve);
  // May the thread's state go to the cloud? Not from a private notebook, nor from a scope that keeps data here.
  const threadCloudOk = async (threadId: string): Promise<boolean> => {
    const facts = await taskPaths.thread(threadId);
    if (!facts || facts.private) return false;
    return !(await keepsLocalOrUnsure(scopes, { notebookId: facts.notebook_id, threadId }));
  };
  const handoverSvc = new HandoverService({
    service: taskService,
    log: taskStates,
    settings,
    // SC4: what a handoff gives another model or engine is checked on its way out.
    needToKnow: (input) => needToKnow.crossing(input),
    thread: async (id) => {
      const t = await threads.getThread(id);
      return t && t.workspace_id === owner.workspaceId
        ? { id: t.id, notebook_id: t.notebook_id, title: t.title }
        : null;
    },
    modelAllowed: async (threadId, modelId) => {
      const m = registry.get(modelId);
      if (!m || !registry.enabled(m)) return { ok: false, reason: 'That model is not available.' };
      if (!(await threadCloudOk(threadId)) && !isLocalModel(m))
        return {
          ok: false,
          reason: "This thread's data stays on this machine, and that model runs elsewhere.",
        };
      return { ok: true, window: m.context_window ?? null };
    },
    summaryFor,
    // A thin task state with no stored summary: the thread, summarised without a model.
    summariseThread: threadSummariser(threads),
  });
  const cc5 = w22.wireHandoff({
    sql,
    owner,
    threads,
    taskService,
    taskStates,
    handover: handoverSvc,
    runs: runStore,
    registry,
    gateway,
    settings,
    events,
    needToKnow,
    taint: taintLedger,
    cloudOk: threadCloudOk,
    folders: () => projectFolders,
    notebookSources,
  });
  const m11 = w22.wireM11({
    sql,
    owner,
    threads,
    handoverSvc,
    memory: config.memory,
    index: memoryIndex,
    packFirstTurn: cc5.firstTurnFromPack,
    // RX1: one retrieval planner across memory, sources, other threads, skills and what has been learned.
    cross: w22.wireRx1({
      sql,
      workspaceId: owner.workspaceId,
      kn,
      index: memoryIndex,
      memory: config.memory ?? DEFAULT_MEMORY_CONFIG,
      vectors: memoryIndexSink.vectorStore(),
      notebooks: notebookLookup({ workspaceId: owner.workspaceId, notebooks, scopes: scopeStore }),
      threads,
      signals: signalLayer,
      registry,
      gateway: gateway.as('knowledge'),
      promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
      scopes,
    }),
  });
  const claudeLive: ClaudeCodeLive = new ClaudeCodeLive({
    // A4: a folder's own Claude Code settings load only once the person has trusted the folder.
    folderTrust: new ClaudeCodeFolderTrust({ settings }),
    // C2: wait or ask before a turn starts, pause at a step when the disk is full.
    guard: hostGuard.guard,
    // TS3: Claude Code's Bash commands show in the run's read-only agent tab.
    terminalTab: (a) => terminalsRef.current?.agentTab(a) ?? null,
    images,
    taskFiles: undo.claudeFiles(new ToolFileMirror(taskRecorder)),
    handoff: cc5.claudeHandoff,
    limits: planLimits,
    workspaceId: owner.workspaceId,
    userId: owner.userId,
    bridge: claudeCode.bridge,
    service: claudeCode.service,
    sessionInfo: (id) => claudeCode.bridge.sessionInfo(id),
    threads,
    store: claudeCodeStore,
    runs: runStore,
    events: runEvents,
    worker: { kick: () => worker.kick() },
    bus: events,
    // A new thread started without a folder uses the notebook's project folder (WS3).
    projectFolder: async (notebookId) => (await projectFolders.requireProjectFolder({ notebookId })).path,
    idleCloseMs: env.ANCILE_CC_LIVE_IDLE_MS,
    permissions,
    gateFor: folderGate,
    tools,
    billing: (id) => registry.billingFor(id),
    creditKey: async () => (await secrets.get(DEFAULT_SECRET.anthropic ?? 'ANTHROPIC_API_KEY')) ?? null,
    onCreditExhausted: () => void creditLedger.markExhausted().catch(() => undefined),
    passes: claudePasses,
    mcp: {
      url: `http://${ccHost.includes(':') ? `[${ccHost}]` : ccHost}:${env.ANCILE_PORT}/mcp/claude`,
      secret: claudeSecret,
    },
    notebook: async (id) => {
      const nb = await notebooks.get(id);
      return nb && nb.workspace_id === owner.workspaceId
        ? { title: nb.title, grounded: !!nb.grounded }
        : null;
    },
    afterAnswer: async (a) => {
      await startFactcheck(
        { repo: threads, runs: runStore, store: factchecks, worker, familyOf, webFor, notebookFlags },
        a.messageId,
        { workspaceId: a.workspaceId, notebookId: a.notebookId },
      );
    },
    approvalTtlMs: env.ANCILE_APPROVAL_TTL_S * 1000,
    folderExists: async (cwd) => existsSync(cwd),
    holders: claudeCode.holders,
    noFilesDir: claudeCode.noFilesDir,
    engines: claudeHooks({
      threads,
      branches: branchStore,
      store: engineStore,
      modelName: (id) => (id ? (registry.get(id)?.display_name ?? null) : null),
      memory: new ClaudeMemoryMirror({
        memory,
        notebook: async (id) => {
          const n = await notebooks.get(id);
          return n ? { id: n.id, slug: n.slug, title: n.title } : null;
        },
      }),
      allow: (thread, model) => engines.allowClaude(thread, model),
      scopeOf: (notebookId) => scopeFromDb(sql)({ id: '', notebook_id: notebookId }),
      sources: notebookSources,
    }),
    foreignHandle: (h) => modeAHandles.has(h),
    keepAlive: () => modeAHandles.size > 0,
  });
  const lb46 = w22.wireLb46({ mirror, threads, runStore, runEvents, claudeLive, owner, repos });
  // AZ1: in the Auto tier the lab's Plan mode declines an edit instead of asking.
  mirror?.useAutoTier(autoTierOfThread(inAutoTierOf, threads));
  lb46.composer({ gate, tools, workspace, repos, settings, dataDir });
  const turnQueue = w22.wireTurnQueue({
    threads,
    workspaceId: owner.workspaceId,
    live: claudeLive,
    handoff: cc5.service,
    log,
  }); // CC6, RP2c: wiring/rp2c.ts
  // EH1a: engines over the Agent Client Protocol. The registry knows what is installed and what the maker's terms say;
  // the live layer runs a thread's turn on one and serves everything it asks of Ancile through the gate.
  // EH1f: an engine SDK's runtime is fetched here, never shipped with the installer; the card offers it.
  const engineRuntimes = new EngineRuntimes({
    dir: resolve(env.ANCILE_DATA_DIR, 'engines'),
    // C2: an engine download waits while disk space or memory is short.
    guardWait: (engine) => hostGuard.guard.hold('download', `Downloading the ${engine} runtime`),
    // A fetched runtime ends the card's "running over ACP" line; a removed one brings it back on the next turn.
    changed: (engine) => {
      void engineRuntimes
        .path(engine)
        .then((p) => {
          if (p) engineRegistry.noteFallback(engine, null);
        })
        .catch(() => undefined);
    },
  });
  const engineRegistry = new EngineRegistry({
    state: new PgEngineState(sql, owner.workspaceId),
    keys: engineKeySource(secrets),
    dir: resolve(env.ANCILE_DATA_DIR, 'engines'),
    runtime: (id) => engineRuntimes.describe(id),
    ...(env.ANCILE_ENGINES === 'off' && {
      off: 'Engines are switched off in this run (ANCILE_ENGINES=off).',
    }),
    // DR1: safe mode starts without engines.
    ...(safeMode &&
      env.ANCILE_ENGINES !== 'off' && { off: 'Engines are off while NVX Ancile is in safe mode.' }),
    // EH1b: the card's usage line, NVX Ancile's own count of each engine's turns from the run ledger.
    usage: async () => {
      const rows = await sql<{ engine: string; h5: string; d7: string }[]>`
        select checkpoint->>'engineId' as engine,
               count(*) filter (where created_at > now() - interval '5 hours') as h5,
               count(*) as d7
        from core.runs
        where kind = 'engine' and created_at > now() - interval '7 days'
        group by 1`;
      return Object.fromEntries(
        rows
          .filter((r) => r.engine)
          .map((r) => [r.engine, { turns_5h: Number(r.h5), turns_7d: Number(r.d7) }] as const),
      );
    },
    // EH1c: the plan's allowance as the engine's maker reports it (Codex's app-server), from PV2a's plan reports.
    allowance: (id) => {
      try {
        const p = planOfEngine(planGateDeps, id);
        return p ? allowanceOf(planReports.get(p.id, Date.now()), Date.now()) : null;
      } catch {
        // Asked before the plan book below is built (start-up): nothing reported yet.
        return null;
      }
    },
  });
  // WS2: the terminal manager is built below (it needs the project folders); an engine's commands reach it through this.
  const terminalsRef: { current: TerminalManager | null } = { current: null };
  // PV2a: the verdict list in force (built in, or a newer one nvx.sh signed), your confirmations, and the
  // makers' own allowance reports. nvx.sh is asked only once its public key is set (verdicts.ts).
  const planBook = new PlanBook({
    settings,
    ...(env.ANCILE_ENGINES !== 'off' && { fetchToken: fetchVerdicts() }),
    notify: (n) =>
      events.publish({
        type: 'notification',
        id: n.id,
        level: 'info',
        title: n.title,
        body: n.body,
        action: { label: 'Open plans', href: '/settings/models' },
        category: 'health',
      }),
  });
  await planBook
    .load()
    .catch((err: unknown) => log.warn({ err }, 'the plans list was not read; the built-in one applies'));
  const planReports = new PlanReports();
  const planGateDeps: PlanGateDeps = {
    book: planBook,
    billingOf: (id) => {
      try {
        return engineRegistry.definition(id).billing;
      } catch {
        return null;
      }
    },
    planOfModel: (id) => {
      const m = registry.get(id);
      return m && fabric ? (fabric.source(fabric.sourceOf(m))?.plan ?? null) : null;
    },
  };
  // EH1c: the makers' own tools asked for their plans' allowance when the plan cards refresh (at most once a
  // minute, only for a plan you confirmed): Codex's app-server and MiniMax's `mmx quota`.
  const engineScratch = async () => {
    const dir = resolve(env.ANCILE_DATA_DIR, 'engines', 'work', '_signin');
    await mkdir(dir, { recursive: true });
    return dir;
  };
  const enginesOn = env.ANCILE_ENGINES !== 'off';
  const planReporters = new PlanReporters({
    reports: planReports,
    confirmed: (id) => planBook.confirmed(id),
    makerOf: (id) => planBook.entry(id)?.maker ?? 'The maker',
    changed: () => void fabric?.refresh(true).catch(() => undefined),
    reporters: [
      codexReporter({
        start: async () => {
          if (!enginesOn) return null;
          const u = await engineRegistry.usable('codex');
          return CodexClient.start(
            { cmd: u.cmd, args: u.args, env: u.env, cwd: await engineScratch() },
            denyHost,
            u.def.capabilities,
            u.def.name,
            { pin: u.def.pin },
          );
        },
      }),
      mmxReporter({ locate: () => (enginesOn ? locateOnPath('mmx', process.env, existsSync) : null) }),
    ],
  });
  // EH1e: MCP servers found in Codex, Copilot and Cursor, and "Use in NVX Ancile" for them. Codex is asked first
  // (a short-lived app-server, like the plan reporter's), its config files second.
  const mcpImportHolder: { current: McpImport | null } = { current: null };
  const mcpDetector = new McpDetector({
    home: osHomedir(),
    folders: async () => (await claudeCode.service.projects()).map((p) => p.cwd),
    imported: async () => (await mcpImportHolder.current?.importedSet()) ?? new Set<string>(),
    codexStatus: async () => {
      if (!enginesOn) return null;
      const u = await engineRegistry.usable('codex').catch(() => null);
      if (!u) return null;
      const client = await CodexClient.start(
        { cmd: u.cmd, args: u.args, env: u.env, cwd: await engineScratch() },
        denyHost,
        u.def.capabilities,
        u.def.name,
        { pin: u.def.pin },
      );
      try {
        return { codexHome: client.codexHome, list: await client.mcpStatus() };
      } finally {
        client.close();
      }
    },
  });
  const mcpImporter = new McpImport({ detector: mcpDetector, servers: mcpServers, settings });
  mcpImportHolder.current = mcpImporter;
  const acpLive = new AcpLive({
    undo: undo.engine,
    // C2: wait or ask before a turn starts, pause at a step when the disk is full.
    guard: hostGuard.guard,
    // EH1e: what a session is offered from the shared MCP pool: the proxy, with every other server switched off.
    mcpOffer: (engineId, threadId, caps) => mcpOffers.offerFor(engineId, threadId, caps),
    mcpUnasked: (engineId, threadId, title) => mcpOffers.unaskedVerdict(engineId, threadId, title),
    // EH1f: the offer is forgotten when a thread's engine session ends, so the card's left-on list does not grow.
    mcpForget: (engineId, threadId) => mcpOffers.forget(engineId, threadId),
    runtimes: engineRuntimes,
    // EH1c: Codex's own rate-limit reports and account changes, as a live session sends them.
    nativeOptions: (id) =>
      id === 'codex'
        ? {
            onRateLimits: (snaps) => {
              const p = planOfEngine(planGateDeps, id);
              if (p) planReporters.reported(p.id, codexReadings(snaps, Date.now()));
            },
            onAccount: (signedIn) => engineRegistry.noteSignIn(id, signedIn ? 'signed_in' : 'signed_out'),
          }
        : id === 'copilot'
          ? {
              // EH1d: Copilot's own report of the plan's premium requests, through its maker's SDK.
              onQuota: (readings) => {
                const p = planOfEngine(planGateDeps, id);
                if (p) planReporters.reported(p.id, readings);
              },
            }
          : {},
    // PV2a: a plan's terms first, and its limit on requests at once (the queue the model client shares).
    planGate: planGate(planGateDeps),
    // The engine said its plan is used up: its card says Out, and the fabric reads it again.
    onPlanOut: (id) => {
      const p = planOfEngine(planGateDeps, id);
      if (!p) return;
      planReports.set(p.id, [refusalReading(Date.now())], Date.now());
      void fabric?.refresh(true).catch(() => undefined);
    },
    slots: { slotFor: (id) => fabric?.slotForEngine(id) ?? null, queue: fabricQueue },
    agentTab: (a) => terminalsRef.current?.agentTab(a) ?? null,
    // EH1b: what an engine that takes over a thread is handed (sources by title, the HO1 summary), and the seam.
    sourcesFor: (notebookId) => notebookSources(notebookId),
    // CC5: an engine that takes over a thread starts from a handoff pack when one can be written (wiring/cc5.ts).
    summaryFor: cc5.engineSummary(async (threadId, headId) => {
      const s = await summaryFor(threadId, headId, null, 0);
      return s ? { level: s.level, text: s.text } : null;
    }),
    markHandover: cc5.markHandover,
    workspaceId: owner.workspaceId,
    userId: owner.userId,
    registry: engineRegistry,
    threads,
    runs: runStore,
    events: runEvents,
    worker: { kick: () => worker.kick() },
    bus: events,
    permissions,
    gateFor: folderGate,
    // The notebook's project folder when it has a usable one; otherwise an empty folder of Ancile's own.
    folderFor: async (t) => {
      if (t.notebook_id) {
        const f = await projectFolders.requireProjectFolder({ notebookId: t.notebook_id }).catch(() => null);
        if (f) return f.path;
      }
      const dir = resolve(env.ANCILE_DATA_DIR, 'engines', 'work', t.id);
      await mkdir(dir, { recursive: true });
      return dir;
    },
    approvalTtlMs: env.ANCILE_APPROVAL_TTL_S * 1000,
  });
  // FB1 + PS1: every way to pay, in one place. registry.chain() asks it on every pick, so routing
  // tiers, decision models, automations, Beam, flows and Keystone's estimator all choose from it.
  fabric = new Fabric({
    registry,
    settings,
    queue: fabricQueue,
    spend: routeSpend,
    budget,
    free: freeRoute.source,
    // Claude Code's own report only (the Agent SDK's events and usage report); never asked fresh from here.
    claudeLimits: () => planLimits.get({ refresh: false }),
    credit: () => creditLedger.status(),
    // The engines' cards, read as they are (EH1 owns them); how each is paid for comes from its definition.
    // PV2a: with NVX Ancile's own count of each engine's turns, for a plan whose maker reports nothing.
    engines: async () =>
      (await engineRegistry.cards(false, { usage: true })).map((card) => ({
        card,
        billing: engineRegistry.definition(card.id).billing,
      })),
    allowances: async () => {
      if (!(await secrets.names()).includes(DECISION_SECRETS.cloudflareToken)) return [];
      const def = freeAllowances.def(CLOUDFLARE_ALLOWANCE);
      if (!def) return [];
      return [
        {
          id: def.id,
          source: 'key.cloudflare',
          label: def.label,
          unit: def.unit,
          used: await freeAllowances.used(def.id),
          limit: def.limit,
          resets_at: freeAllowances.resetsAt(def.id),
          // BG1: where Ancile moves on, so the source is left before its free edge.
          ceiling: freeAllowances.ceiling(def.id),
        },
      ];
    },
    notify: (n) =>
      events.publish({
        type: 'notification',
        id: n.id,
        level: 'info',
        title: n.title,
        body: n.body,
        action: { label: 'Open payment sources', href: '/settings/models' },
        category: 'health',
      }),
    tz: () => creditLedger.current()?.tz,
    // PV2a: plans in the verdict list, and their allowance and sign-out on the bus through IB1b's outbox.
    plans: {
      byEngine: (id) => planBook.byEngine(id),
      confirmed: (id) => planBook.confirmed(id),
      reports: (id, now) => planReports.get(id, now),
    },
    publishPlan: async (e) => {
      if (e.topic === 'plan.allowance.changed') await outbox.enqueue(sql, e.topic, e.payload);
      else await outbox.enqueue(sql, e.topic, e.payload);
    },
  });
  registry.setSourcePolicy(fabric);
  // PV2a: ask ancile.nvx.sh for a newer signed verdict list on start and then daily (nothing is fetched until its key is set).
  const checkVerdicts = () =>
    void planBook
      .check()
      .then((o) => (o === 'applied' ? fabric?.refresh(true) : undefined))
      .catch(() => undefined);
  checkVerdicts();
  setInterval(checkVerdicts, VERDICTS_EVERY_MS).unref();
  await fabric.refresh(true).catch((err: unknown) => log.warn({ err }, 'the model fabric was not read'));
  setInterval(() => void fabric?.refresh(true).catch(() => undefined), 60_000).unref();
  events.subscribe(Number.MAX_SAFE_INTEGER, (e) => {
    // Spend and models move the meters: read again (a build is reused for a few seconds).
    if ((e.type === 'run.updated' && e.status === 'succeeded') || e.type === 'models.changed')
      void fabric?.refresh().catch(() => undefined);
  });
  /** An answered approval goes to whoever is waiting on it: the lab, or a live Claude Code turn. */
  const relayAnswer = async (
    a: Parameters<ClaudeCodeLive['resolved']>[0],
    status: 'approved' | 'denied' | 'expired',
    reason: string | null,
    updatedArgs?: unknown,
  ) => {
    // SC6: a yes to a private address or a file that runs later holds for the rest of the run.
    if (status === 'approved')
      outbound.approved({
        runId: a.run_id,
        action: a.action,
        resource: a.resource,
        args: updatedArgs ?? a.args,
      });
    if (await claudeLive.resolved(a, status, reason, updatedArgs)) return true;
    if (await acpLive.resolved(a, status, reason)) return true;
    return mirror ? mirror.resolved(a, status, reason) : false;
  };
  const factchecks = new PgFactcheckStore(sql);
  // ---- Flows (Phase 5b): graphs that decide how a message is answered ----
  const flowStore = new PgFlowStore(sql, owner.workspaceId);
  // EX1: export everything (or one notebook) to open formats, and read it back in.
  const portabilityNotebooks = notebookLookup({
    workspaceId: owner.workspaceId,
    notebooks,
    scopes: scopeStore,
  });
  const notebookIdsHere = async () => (await notebooks.list(owner.workspaceId)).map((n) => n.id);
  const portability = new PortabilityService({
    workspaceId: owner.workspaceId,
    notebooks,
    threads,
    branches: branchStore,
    images: imageStore,
    sources: knowledgeSources({ kn, workspaceId: owner.workspaceId, notebookIds: notebookIdsHere, dataDir }),
    memory: gitMemory({
      provider: memoryProvider,
      transfer: memoryTransfer,
      notebooks: async () =>
        (await portabilityNotebooks()).map((n) => ({ id: n.id, slug: n.slug, private: n.private })),
      // QF15f: a thread or task note is exported with its notebook, so a private one stays out.
      // QF15h: a thread in the Trash is found too; one that cannot be found at all counts as private.
      scope: {
        runThread: async (id) => (await runStore.get(id))?.threadId ?? null,
        stateOf: async (id) => (await threads.statesOf(owner.workspaceId, [id]))[0] ?? null,
      },
    }),
    settings: pgSettings(sql, settings),
    flows: flowsPort({ flows: flowStore, notebookIds: notebookIdsHere }),
    automations: pgAutomations(sql),
    isPrivate: (id) => scopeStore.isPrivate(id),
    // A private notebook comes back private: this only ever tightens.
    makePrivate: async (id) => void (await sql`update core.notebooks set private = true where id = ${id}`),
    exportsDir: join(dataDir, 'exports'),
  });
  // Recently deleted (docs/notebooks.md, Restoring): notebooks, notes, sources and threads wait 30 days.
  // One daily pass removes what is past its time (never during a run), then applies the storage limits.
  const proTrashed = async (e: ProTrashEvent) => {
    await proHooks?.trashed?.(e);
  };
  const storageProbe = new PgStorageProbe(sql, async () =>
    (await listBackups(dataDir)).reduce((n, b) => n + b.bytes, 0),
  );
  const historyMarks = new HistoryMarks(settings);
  const recentlyDeleted = new RecentlyDeleted({
    workspaceId: owner.workspaceId,
    notebooks,
    threads,
    kn,
    tombstones,
    scopes: scopeStore,
    settings,
    runs: runStore,
    flowStore,
    claudeCode: claudeCode.service,
    automations: { resumeFor: async (t) => (await automations.resumeFor(t)) ?? 0 },
    bus: events,
    pro: {
      removed: proRemoved,
      restored: async (e) => {
        await proHooks?.restored?.(e);
      },
      retentionDays: async (e) => (await proHooks?.trashRetentionDays?.(e)) ?? null,
    },
    afterThreadPurge: async (id) => {
      await flowStore.orphan('thread', id);
      await imageStore.deleteThread(id);
    },
    sizes: storageProbe,
    isKept: async (kind, id) => (await historyMarks.keeps()).has(`deleted|all|${kind}:${id}`),
  });
  const storagePolicy = new StoragePolicy({
    workspaceId: owner.workspaceId,
    settings,
    kn,
    trash: recentlyDeleted,
    probe: storageProbe,
    retentionDays: 30,
  });
  const flows = new FlowsService({
    store: flowStore,
    repo: threads,
    registry,
    gateway,
    promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
    retriever: knowledgeRetriever(kn, retrievalLimits),
    kn,
    memory: memoryText((q) => memory.pack(q)),
    decideRoute: (q) =>
      decideRoute(
        decisions,
        { text: q.text, routes: q.routes, instructions: q.instructions, multi: q.multi, context: q.context },
        { notebookId: q.notebookId, threadId: q.threadId ?? null },
      ),
    monthSpendUsd: async () => {
      const now = new Date();
      // Billed model usage (not Claude Code: your Claude plan covers it), plus what GPU
      // nodes have cost this month (when the Controller answers).
      const models = await spendUsd(sql, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
      const gpu = await compute
        .get<{ total_to_date: number }>('/costs')
        .then((c) => Number(c.total_to_date) || 0)
        .catch(() => 0);
      return models + gpu;
    },
    // A rule's "node is awake": the Controller's own view of the node.
    nodeAwake: async (nodeId) =>
      compute
        .get<{ items: { id: string; observed_state: string }[] }>('/nodes')
        .then((r) => r.items.some((n) => n.id === nodeId && n.observed_state === 'running'))
        .catch(() => false),
  });
  // ---- end Flows ----
  // One name per family (Claude Code's `claude` is the Anthropic API's `anthropic`), so a judge is told apart from the writer's family whatever the spelling.
  const familyOf = (id: string | null) =>
    id ? (canonicalFamily(registry.get(id)?.family) ?? familyFromModelId(id)) : null;
  // Every fact-check shares these: at most "fact-check judges at once" Claude Code sessions (Settings â†’ Claude Code).
  const factcheckJudges = new JudgeSlots(async () => (await claudeCode.service.settings()).factcheck_judges);
  // Fact-checks on the web (FC4): the notebook's setting, this check's allow, and the scope's keep-local rules.
  // SearXNG when SEARXNG_URL is set; else a small web search through a key you already have, within a daily cap.
  const webRecorder = new WebRecorder(dataDir);
  // WB2a: the model routes keep their daily cap; SearXNG (SEARXNG_URL, or Settings) is the search layer's now.
  const modelWebSearch = webSearchChain({
    recorder: webRecorder,
    models: () => registry.readyChat(),
    secret: (name) => secrets.get(name),
    settings,
    capUsd: () => config.factcheck?.web_daily_cap_usd ?? 0.25,
    ledger: callLedger,
    searxng: null,
    // SK1: the model route the person chose to try first for web lookups.
    pinned: () => jobModels.route('web'),
  });
  // WB2a: Ancile's own search layer (search/layer.ts), one for fact check, chat, flows, MCP and the Cockpit.
  const searchSettings = new SearchSettingsStore(settings, env.SEARXNG_URL);
  await searchSettings.load();
  const searchLayer = new SearchLayer({
    version: VERSION,
    settings: searchSettings,
    keyOf: (id) => secrets.get(CREDENTIALS[id].secret),
    // A private notebook never searches, except a fact-check lookup Settings â€º Private notebooks allowed
    // (the gate's own leaveOk rule, decided before the layer is asked); a scope can refuse web.search too.
    privacy: async ({ notebookId, threadId }, leaveOk) => {
      if (!notebookId && !threadId) return { private: false, allowed: true };
      const scope = await scopes.effective({ threadId, notebookId }).catch(() => null);
      if (!scope)
        return {
          private: true,
          allowed: false,
          reason: 'Its notebook could not be read, so the web was not searched.',
        };
      if (scope.private) {
        const ok = leaveOk === true && (await privacy.allows('factcheck_web', { notebookId, threadId }));
        return { private: true, allowed: ok };
      }
      if (keepsLocal(scope)) return { private: true, allowed: false };
      const check = checkToolCall(scope, { action: 'web.search', resource: 'web:search/query' });
      return check.ok
        ? { private: false, allowed: true }
        : { private: false, allowed: false, reason: `The web was not searched: ${check.reason}.` };
    },
    health: new EngineHealth({
      settings,
      publish: (topic, p) => void events.publishMessage(topic, p as never).catch(() => undefined),
    }),
    reliability: new Reliability(new PgReliabilityStore(sql), {
      publish: (p) => void events.publishMessage('search.reliability.changed', p).catch(() => undefined),
    }),
    quotas: new Quotas(freeCounters, settings),
    ...searchFreeDeps(kn, settings), // WB3: free web search (DDGS in Knowledge) and the rotation's memory
    // The rotation's second step: a model's own web search, within fact check's daily web cap.
    modelSearch: async (query, signal) => {
      const hits = await modelWebSearch.search(query, signal).catch(() => null);
      const via = hits?.[0]?.via;
      if (!hits?.length) return null;
      return {
        results: hits.map((h) => ({ url: h.url, title: h.title, snippet: h.snippet, type: 'page' as const })),
        costUsd: via?.cost_usd ?? 0,
        label: `Searched with ${via?.label ?? 'a model'}`,
      };
    },
    // A paid engine's query, in Usage as `web` with its cost (a model's search is recorded by its route).
    spent: (engine, usd) =>
      void callLedger
        .record({
          purpose: 'web',
          engine: 'gateway',
          modelId: `search:${engine}`,
          provider: engine,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: usd,
          at: new Date(),
        })
        .catch(() => undefined),
  });
  for (const t of searchTools(searchLayer)) tools.register(t, overrideFor(config.tools?.tools, t.action));
  // FW3: the tools the new flow nodes call (http_request, notify_send, memory_propose, memory_search, notebook_search, sql_query).
  for (const t of flowTools(
    flowToolDeps({
      userAgent: () => searchLayer.userAgent(),
      proxy: () => searchSettings.now().proxy_url,
      publish: (e) => events.publish(e),
      effectiveScope: (s) =>
        s?.notebookId || s?.threadId
          ? scopes.effective({ notebookId: s?.notebookId ?? null, threadId: s?.threadId ?? null })
          : Promise.resolve(null),
      keepsLocal,
      consider: (c, o) => memory.consider(c, o),
      notebook: async (id) => {
        const n = await notebooks.get(id);
        return n ? { id: n.id, slug: n.slug, title: n.title } : null;
      },
      searchMemory: async (q, limit) => (await memory.search(q, limit)).items,
      passages: (q) => flows.retrievePassages({ ...q, strict: true }),
      secret: (name) => secrets.get(name),
    }),
  ))
    tools.register(t, overrideFor(config.tools?.tools, t.action));
  const factcheckWeb = layerFactcheckWeb({ layer: searchLayer, models: modelWebSearch });
  const webFor: NonNullable<Parameters<typeof startFactcheck>[0]['webFor']> = async (a) =>
    webPolicy({
      ...(await webAvailability(factcheckWeb)),
      scope: await scopes.effective({ threadId: a.threadId }).catch(() => null),
      // On unless the notebook switched it off (config/factcheck.yaml web_search is the default).
      notebookWeb: a.notebookId
        ? ((await notebooks.get(a.notebookId))?.check_on_web ?? true)
        : config.factcheck?.web_search !== false,
      requested: a.requested,
      strict: presetNow === 'careful',
      privateWeb: await privacy.allows('factcheck_web', { notebookId: a.notebookId, threadId: a.threadId }),
    });
  // The decision layer sorts claims into obvious, ordinary and careful; a miss is `rules`, so the rules decide and nothing blocks.
  setTriageProvider(
    fromDecisions((ctx) =>
      decisionTriage(decisions, {
        tiers: DECISION_TRIAGE_TIERS,
        fallbackTier: 'rules',
        ctx: { notebookId: ctx.notebookId ?? null, threadId: ctx.threadId ?? null },
      }),
    ),
  );
  // Mission-critical and verdict sharing are notebook settings (TR3, SI1).
  const verdictCache = new VerdictCache(new PgVerdictCacheStore(sql), privacy);
  const notebookFlags = async (id: string | null) => {
    const nb = id ? await notebooks.get(id) : undefined;
    return { critical: nb?.critical === true, sharing: nb?.share_checks === true };
  };
  // Engines (docs/engines.md): a turn in any thread with any model, its scope checked first.
  // CH6 (Pro): a token estimate on each chip; read at each attachment, so a lapse stops it at once.
  const attachments = new AttachmentService({
    knowledge: kn,
    estimate: (f) =>
      proHooks?.attachmentTokens && hasProFeature('attachment_pages')
        ? proHooks.attachmentTokens(f)
        : undefined,
  });
  // CH7 (Pro): notes added while a model works reach it at the next step. Pro's route offers them.
  const steerBus = new SteerBus();
  const engines: Engines = new Engines({
    images,
    attachments,
    // CH6 (Pro): only the relevant pages when the message is over the model's budget.
    trimAttachments: (q) =>
      proHooks?.trimAttachments && hasProFeature('attachment_pages')
        ? proHooks.trimAttachments(q)
        : Promise.resolve(null),
    registry,
    gateway: new GatewayEngine({
      repo: threads,
      runs: runStore,
      worker: { kick: () => worker.kick() },
      registry,
      branches: branchStore,
    }),
    claudeCode: new ClaudeCodeEngine({
      live: () => claudeLive,
      installed: async () => {
        const st = await claudeCode.service.status();
        if (st.off_reason) return { available: false, reason: st.off_reason };
        if (!st.installed)
          return { available: false, reason: 'Claude Code is not installed on this computer' };
        if (st.verification.state === 'failed')
          return { available: false, reason: 'This Claude Code install could not be verified' };
        return { available: true, reason: null };
      },
    }),
    acp: new AcpEngine({ live: () => acpLive, registry: engineRegistry }),
    scopeOf: scopeFromDb(sql),
  });

  // SB16: the resume check before Core puts a run back by itself. The check is built later (it needs the task
  // state); until it is, a sweep leaves the run for its next beat rather than guessing.
  let requeueCheck: ((run: { id: string; threadId: string | null }) => Promise<number>) | null = null;
  // The reconciler resumes runs through the worker it belongs to (called only after start()).
  const worker: RunWorker = new RunWorker({
    beforeRequeue: async (run) => {
      if (!requeueCheck) throw new Error('the resume check is not ready yet');
      return requeueCheck(run);
    },
    concurrency: env.ANCILE_RUN_CONCURRENCY,
    store: runStore,
    events: runEvents,
    bus: events,
    // The agent board and the run record read the run's own log; this only says that it moved.
    onState: (run, seq) => events.publishMessage('run.state.changed', { run, seq }),
    // RL1a: rows left open for a run that ended or vanished are settled on the sweeper's beat.
    reconcileLedger: (o) => runLedger.reconcile(o),
    reconcile: () =>
      reconcileApprovals({
        permissions,
        runs: runStore,
        events: runEvents,
        bus: events,
        worker: w22.unlessHeld(worker, heldRuns),
        userId: owner.userId,
        traceId: newTraceId,
        onResolved: (a, status, reason) => relayAnswer(a, status, reason),
      }),
    onSettled: async (run) => {
      await withdrawApprovals({ permissions, bus: events }, run.id);
      // HO2c: the models the run used are known now.
      await envCapture.capture(run.id, { again: true });
      // HO2a: bring the run's task state up to date with who answered which approval (a cancelled one becomes an open item).
      const records = await permissions.approvalRecords({ runId: run.id, limit: 200 }).catch(() => []);
      await taskRecorder.syncApprovals(
        run.id,
        records.map((r) => ({
          approvalId: r.approval_id,
          decision: r.decision,
          what: `${r.tool} ${r.resource}`,
        })),
      );
    },
    steps: {
      starting: async (runId, seq, key, kind) => {
        await envCapture.capture(runId);
        return taskRecorder.mirrorStepStarting(runId, seq, key, kind);
      },
      settled: (runId, seq, key, outcome) => taskRecorder.mirrorStepSettled(runId, seq, key, outcome),
    },
    handlers: {
      chat_turn: chatTurnHandler({
        repo: threads,
        registry,
        gateway,
        tools,
        toolResults,
        saverBackoff,
        // TX1: Settings â†’ Models â†’ Saver; the thread's own choice wins, then its notebook's, then the workspace's.
        saverMode: async ({ threadId, notebookId }): Promise<SaverMode> => {
          const read = async (scope: string): Promise<SaverMode | undefined> => {
            const v = await preferences.get(scope).then(
              (d) => d.values['advanced.saver'],
              () => undefined,
            );
            return isSaverMode(v) ? v : undefined;
          };
          return (
            (await read(`thread:${threadId}`)) ??
            (notebookId ? await read(`notebook:${notebookId}`) : undefined) ??
            (await read('everywhere')) ??
            'off'
          );
        },
        // Settings â†’ Models â†’ Largest tool result sent whole (thousands of characters; 0 sends everything whole).
        toolResultLimit: async () => {
          const kb = (await preferences.get('everywhere')).values['advanced.toolResultKb'];
          return typeof kb === 'number' && kb >= 0 ? kb * 1000 : DEFAULT_OFFLOAD_CHARS;
        },
        gate,
        permissions,
        bus: events,
        userId: owner.userId,
        promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
        approvalTtlMs: env.ANCILE_APPROVAL_TTL_S * 1000,
        automationApprovalTtlMs: env.ANCILE_APPROVAL_TTL_AUTOMATION_S * 1000,
        // AZ1: in the Auto tier a flow's Human node is answered with the safe choice, not waited for.
        inAutoTier: inAutoTierOf,
        retriever: notesKit.retriever(knowledgeRetriever(kn, retrievalLimits)),
        retrievalLimits,
        context: m11.compiler,
        scopes,
        // Only a notebook in this workspace lends its title (an @-mentioned id is user input).
        notebookTitle: async (id) => {
          const nb = await notebooks.get(id);
          return nb && nb.workspace_id === owner.workspaceId ? nb.title : null;
        },
        hasRepos: () => repos.hasAny(),
        notebookSourceCount: async (id) => {
          const s = await kn.get<{ sources: number }>(`/notebooks/${encodeURIComponent(id)}/stats`);
          return typeof s.sources === 'number' ? s.sources : null;
        },
        branches: branchStore,
        flows,
        memory,
        engineContext: gatewayContextHook({ threads, store: engineStore }),
        links: contextLinks,
        sourcesMode: async (id) => (await notebooks.get(id))?.sources_mode ?? null,
        hasSources: async ({ notebookId, threadId }) =>
          anyReadableSource(await sourceAccessFor({ notebookId, threadId }), (id) =>
            notebookSourceList(kn, id),
          ),
        // QF15b: file tools and the terminal work in the notebook's project folder when it has a usable one.
        projectFolder: w22.worktrees.agentFinder(projectFolderFor(() => projectFolders)), // RP2a
        // S2: the notebook's marked sources, within what the thread's scope lets it read.
        alwaysInclude: async ({ notebookId, threadId }) => {
          const scope = await scopes.effective({ notebookId, threadId }).catch(() => undefined);
          const allow = scope ? allowedSources(scope, undefined) : undefined;
          if (scope?.scope.sources && !allow?.length) return '';
          return (await alwaysInclude({ ...alwaysDeps, ...(allow && { allow }) }, notebookId)).text;
        },
        // EN1 (Pro): a notebook's effort default, or auto effort. Read at each turn, so a lapse stops it.
        localModelFor: (q) =>
          proHooks?.localModelFor && hasProFeature('flow_lab')
            ? proHooks.localModelFor(q)
            : Promise.resolve(null),
        effortFor: (q) =>
          proHooks?.effortFor && hasProFeature('flow_lab') ? proHooks.effortFor(q) : Promise.resolve(null),
        modelDefaults: () => modelDefaults.get(),
        switches: builtinSettings,
        steer: steerBus,
        epochs: new PgEpochStore(sql),
        toolDemand,
        // RF1a: the stuck check on every settled tool result; lean context when a thread starts and ends a turn.
        efficiency: {
          stuck: stuckCheck,
          lean: leanContext,
          // RF1b: planned compaction (its own switch) and project facts from the commands a turn ran.
          historyRecall: async () =>
            (await preferences.get('everywhere')).values['advanced.historyRecall'] !== false,
          plannedCompaction: async () =>
            (await preferences.get('everywhere')).values['advanced.plannedCompaction'] !== false,
          ...(factLedger && { facts: { command: (q) => (factLedger as FactLedger).command(q) } }),
        },
        // HO2b: the thread's task state in the end-of-request block, and the refresh a compaction makes.
        taskState: async (q) =>
          (
            await taskService.renderFor(q.threadId, q.headId, {
              runId: q.runId,
              local: q.local,
              cloudOk: q.cloudOk,
            })
          )?.text ?? null,
        // The plan, decisions, next step and files fill in as the work happens, with no model call.
        taskWork: taskWorkHooks(turnWork),
        compactionState: taskService.refreshHook(),
        handoverHold: (q) => handoverSvc.holdsTools(q.threadId, q.headId, q.runId),
        sourcesUsed: async (runId, sources) => {
          for (const s of sources) await taskRecorder.mirrorSource(runId, s.id, s.version);
        },
        endContext: async (family) =>
          endContextOn(
            await settings.get<EndContextSwitch>(SETTING.endContext).catch(() => undefined),
            family,
          ),
        // Grounded mode (DESIGN.md Â§10.7): every answer in the notebook is fact-checked.
        afterAnswer: async (a) => {
          // Pro (Flow lab): a shadow flow answers the same question off the record. Never awaited.
          if (proHooks?.afterAnswer)
            void proHooks
              .afterAnswer(a)
              .catch((err: unknown) => log.warn({ err }, 'a Pro after-answer step failed'));
          if (!a.notebookId || !(await notebooks.get(a.notebookId))?.grounded) return;
          await startFactcheck(
            { repo: threads, runs: runStore, store: factchecks, worker, familyOf, webFor, notebookFlags },
            a.messageId,
            { workspaceId: a.workspaceId, notebookId: a.notebookId },
          );
        },
      }),
      flow_try: flowTryHandler(flows),
      claude_code: claudeLive.handler(),
      engine: acpLive.handler(),
      factcheck: factcheckHandler({
        gateway,
        registry,
        promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
        kn,
        // Each Claude Code judge is a session on your Claude plan: Settings â†’ Claude Code caps them.
        judges: factcheckJudges,
        repo: threads,
        store: factchecks,
        cache: verdictCache,
        config: config.factcheck ?? undefined,
        scopeOf: (ref) => scopes.effective(ref),
        web: factcheckWeb,
        gate,
        userId: owner.userId,
        // WB2a: which web sources held up teaches the search layer's reliability counts.
        webOutcomes: (claims) => {
          for (const o of outcomesOf(
            claims.map((c) => ({ claim: c.text, verdict: c.verdict, evidence: c.evidence })),
          ))
            void searchLayer.outcome(o).catch(() => undefined);
        },
        // IL1a: the answer's writer passed or failed the check (one signal per check).
        onChecked: withFactFailed(signalChecked(signalLayer)),
      }),
      ...(engine &&
        mirror && {
          agent: labHandler({
            engine,
            mirror,
            repo: threads,
            workspaceDir: workspace.dir,
            workspaceRoot: workspace.root,
            undo: undo.lab,
            files: labFiles,
            ...(labPrivacy && { privacy: labPrivacy }),
            deadlineMs: env.ANCILE_LAB_TIMEOUT_S * 1000,
            // LB2: only a repository the owner registered and linked is theirs to take instructions from.
            projectRoot: async (threadId) => {
              const t = await threads.getThread(threadId);
              const linked = await repos.linkedFor({ threadId, notebookId: t?.notebook_id ?? null });
              return linked ? { root: await repos.root(linked.id), name: linked.name } : null;
            },
            formatOnEdit: () => readLabFormat(settings),
            codeErrors: (dir, files) => codeIntel.labErrors(dir, files),
            // LB3: the formatter is a command like any other, so the gate decides it, on the real command.
            allowFormat: async (line, who) =>
              (
                await gate.check({
                  userId: owner.userId,
                  principal: LAB_PRINCIPAL,
                  action: 'shell.exec',
                  resource: `shell:${line}`,
                  toolTier: 'gated',
                  destructive: false,
                  scope: { threadId: who.threadId, notebookId: null, workspaceId: who.workspaceId },
                  runId: who.runId,
                  traceId: who.traceId,
                })
              ).outcome === 'allow',
          }),
        }),
    },
  });
  // NW1: the Web search rule and the model's own search bind before any run starts (the settings service comes later).
  const webPrefs = lateReader();
  w22.webReady({ gateway, scopeStore, owner, preferences: webPrefs.reader }, (id) => notebookKeepsLocal(id));
  await worker.start();
  // DR1: an answer that was streaming when a run was cut off keeps what had arrived and is marked Interrupted.
  // The sweeper reclaims a dead lease on its own beat, so this runs again every minute, not only at start.
  const settle = () =>
    void settleInterrupted(sql).catch((err: unknown) => log.warn({ err }, 'interrupted answers not settled'));
  settle();
  setInterval(settle, 60_000).unref();

  const probes = coreProbes({
    sql,
    knowledgeUrl: env.KNOWLEDGE_URL,
    controllerUrl: env.CONTROLLER_URL,
    agent:
      env.AGENT_ENGINE_URL && env.AGENT_ENGINE_TOKEN
        ? { url: env.AGENT_ENGINE_URL, token: env.AGENT_ENGINE_TOKEN }
        : undefined,
    dataDir: resolve(env.ANCILE_DATA_DIR),
    desktop: env.ANCILE_RUNTIME === 'desktop',
  });
  // The dev runner (`pnpm start`) can restart the other services; it passes its address.
  const control =
    process.env.ANCILE_CONTROL_URL && process.env.ANCILE_CONTROL_TOKEN
      ? { url: process.env.ANCILE_CONTROL_URL, token: process.env.ANCILE_CONTROL_TOKEN }
      : null;
  probes.push(busProbe({ sql, relay, kn }));
  const supervisor = startSupervisor(probes, {
    intervalMs: env.ANCILE_HEALTH_INTERVAL_S * 1000,
    policy: { ...DEFAULT_SUPERVISOR, restartAfter: env.ANCILE_RESTART_AFTER_FAILURES },
    restart: restartAdapterFor(env.ANCILE_RESTART_ADAPTER, control),
    hooks: supervisorHooks(events, sql),
  });

  // ---- Phase 5: diagnostics, automations, MCP server, licence ----
  const diagnostics = new DiagnosticRunner(
    () =>
      buildChecks({
        sql,
        probes,
        registry,
        memoryCheck: () => memoryProvider.check(),
        box: new SecretBox(env.ANCILE_SECRET_KEY),
        dataDir: env.ANCILE_DATA_DIR,
        serviceToken: env.ANCILE_SERVICE_TOKEN,
        sourceDir: existsSync(resolve('vitest.config.ts')) ? resolve('.') : null,
        bindHost: env.ANCILE_HOST,
      }),
    new PgDiagnosticStore(sql),
  );
  const memoryRemote = process.env.ANCILE_MEMORY_REMOTE || config.memory?.remote?.url || undefined;
  // A remote saved in Settings â†’ API keys, kept to hand for the "Not set up" check (read again each minute).
  let savedRemote: string | undefined;
  const readSavedRemote = async () => {
    savedRemote = (await secrets.get(MEMORY_REMOTE_SECRET).catch(() => undefined)) ?? undefined;
  };
  await readSavedRemote();
  setInterval(() => void readSavedRemote(), 60_000).unref();
  const retention = {
    logsDays: env.ANCILE_LOG_RETENTION_DAYS,
    spansDays: env.ANCILE_SPAN_RETENTION_DAYS,
    runEventsDays: env.ANCILE_RUN_EVENT_RETENTION_DAYS,
  };
  const notebookInWorkspace = async (id: string) =>
    (await notebooks.get(id))?.workspace_id === owner.workspaceId;
  const flowExists = async (id: string) => !!(await flowStore.get(id));
  let desktopHost: DesktopHost | null = null;
  // Tidy storage (MT1): Admin's button and the built-in automation share these.
  const tidyDeps: TidyDeps = {
    sql,
    dataDir,
    kn,
    // Queued or running. A run that waits for an approval or a GPU reads and writes nothing meanwhile.
    activeRuns: async () =>
      Number(
        (
          await sql<{ n: string }[]>`
            select count(*) as n from core.runs where status in ('queued', 'running')`
        )[0]?.n ?? 0,
      ),
    lastRunActivity: async () => {
      const [r] = await sql<{ t: Date | null }[]>`select max(updated_at) as t from core.runs`;
      return r?.t ? new Date(r.t) : null;
    },
    backup: () =>
      takeBackup({
        url: env.DATABASE_URL,
        sql,
        dataDir,
        reason: 'before-tidy',
        appVersion: VERSION,
        coreSchema: schemaNow().current,
        knowledgeRevision: null,
      }),
  };
  // SC3b: harm_intent, on automation goals (at save and at run) and on outward bulk sends (the gate).
  const automationHarm: AutomationHarmDeps = {
    harm: harmIntent,
    settings,
    isPrivate: async (nb) => (nb ? scopeStore.isPrivate(nb) : false),
  };
  const automations = new AutomationRunner(
    config.automations?.jobs ?? {},
    scheduledJobs({
      sql,
      obs: obsStore,
      kn,
      memoryDir: resolve(env.ANCILE_DATA_DIR, 'memory'),
      // Read when the backup runs: the env or config value, else the one saved in Settings â†’ API keys.
      memoryRemote: async () => memoryRemote ?? (await secrets.get(MEMORY_REMOTE_SECRET)),
      // A private notebook's memory file stays out of what is pushed.
      memoryShareable: () => memory.shareableFiles(),
      retention,
      cacheLedger,
      runLedger,
      tidy: (o) => tidyStorage(tidyDeps, o),
    }),
    automationStore,
    undefined,
    {
      // The window is hidden to the tray and Pro's background mode is off: your own schedules wait (DK1).
      hold: () => desktopHost?.holdsSchedules() ?? false,
      // RL1b: Stop everything holds your own automations until Resume, across a restart.
      heldStore: {
        read: async () => (await settings.get<boolean>('automations.held_by_stop')) === true,
        write: (held) => settings.set('automations.held_by_stop', held ? true : null),
      },
      // C2: a job that can wait stays due while this computer is short of memory or disk.
      wait: (job) => !hostGuard.guard.admit(job.kind, job.title).ok,
      // RF1c: your scheduled automations marked to wait run in a provider's published off-peak hours.
      offPeak: offPeakHook({
        enabled: async () => (await preferences.get('everywhere')).values['advanced.offPeak'] !== false,
        providers: () => [
          ...new Set(
            registry
              .all()
              .filter((m) => registry.status(m) === 'ready')
              .map((m) => m.provider),
          ),
        ],
      }),
      // RL1c: each firing of your own automations is a parent run in the ledger.
      firings: runLedger,
      setup: jobSetup({ memoryRemote: () => memoryRemote ?? savedRemote }),
      options: builtinOptions(retention),
      // "Learn from corrections" is memory capture's own mode (Admin â†’ Memory).
      linked: { memory_capture: memoryCaptureLink({ memory, settings }) },
      // A switch or a setting changed here reaches the features (and the knowledge service) at once.
      onChange: () => builtinSettings.refresh(),
      // The Admin list asks again when an automation starts, finishes or is edited.
      announce: (id, what) =>
        void events.publish({ type: 'automation.changed', automation_id: id, what }).catch(() => undefined),
      // What an automation worked on was deleted: it is paused, and you are told once.
      onPaused: (a, reason) =>
        events.publish({
          type: 'notification',
          id: `ntf_${a.id}_paused`,
          level: 'warn',
          title: `${a.title} was paused`,
          body: reason,
          action: { label: 'Open automations', href: '/settings/extensions#automations' },
        }),
      // SC3b: each of your own automations is checked for harm_intent before it runs (as at save).
      userHandlers: guardAutomations(
        automationHarm,
        userJobs({
          turn: {
            repo: threads,
            runs: runStore,
            worker,
            registry,
            branches: branchStore,
            switches: builtinSettings,
          },
          workspaceId: owner.workspaceId,
          kn,
          bus: events,
          flowExists,
          actions: automationActions({ gate, owner, notebooks, portability, events }),
          // PV2a: the run refuses an interactive-only plan too (a verdict can tighten after a save).
          interactiveOnly: (m) => {
            const p = interactiveOnlyPlanOf(planGateDeps, m);
            return p ? planRefusalWords(p) : null;
          },
          notebookTitle: async (id) => {
            const nb = await notebooks.get(id);
            return nb && nb.workspace_id === owner.workspaceId ? nb.title : null;
          },
          // AU1: wait for an answer to compare it or file it, and put it in a notebook as a note.
          finish: awaitAnswer({ repo: threads, runs: runStore }),
          addNote: async (n) =>
            notebooks.createNote({
              id: `not_${ulid()}`,
              notebook_id: n.notebook_id,
              kind: 'ai',
              title: n.title,
              content_md: n.content_md,
            }),
        }),
      ),
    },
  );
  startEventTriggers({ automations, events, kn, threads, sql, safeMode, notebooks, owner });
  notesKit.bind({ tools, threads, runs: runStore, worker, registry, memory, move: !safeMode });
  // DR1: safe mode starts without automations.
  if (!safeMode)
    await automations.start().catch((err: unknown) => log.error({ err }, 'automations did not start'));
  // C2: idle engine sessions can be closed early; skipped jobs try again when the level ends (never in safe mode).
  hostGuard.guard.registerSessions(() => acpLive.idleSessions());
  hostGuard.guard.registerSessions(() => claudeLive.idleSessions());
  if (!safeMode) hostGuard.guard.onResume(() => void automations.tick().catch(() => undefined));
  hostGuard.start();
  // Now every built-in has its row: read them, keep reading, and tell the knowledge service its own.
  await builtinSettings.refresh().catch((err: unknown) => log.warn({ err }, 'automation settings not read'));
  builtinSettings.start();
  const knowledgeSync = new KnowledgeSync(builtinSettings, kn);
  knowledgeSync.start();
  // CD1a: code intelligence for every agent (language servers, the code_* tools, errors after an edit).
  const codeIntel = await w22.wireCodeIntel({
    tools,
    config,
    workspace,
    dataDir,
    owner,
    folders: () => projectFolders,
    decide: { policy: policyRef, grants: permissions },
    guard: hostGuard.guard,
  });
  const mcpClients = new PgMcpClientStore(sql);
  const mcpServe = mcpEndpoint({
    clients: mcpClients,
    gate,
    permissions,
    userId: owner.userId,
    workspaceId: owner.workspaceId,
    version: VERSION,
    search: async ({ query, notebookId, k }) => {
      const res = await kn.post<SearchResponse>('/search', {
        workspace_id: owner.workspaceId,
        ...(notebookId && { notebook_id: notebookId }),
        query,
        k: fetchK(k, retrievalLimits.perSource),
        mode: 'hybrid',
        rerank: true,
      });
      return { ...res, hits: capPerSource(res.hits, k, retrievalLimits.perSource) };
    },
    notebooks: async () =>
      (await notebooks.list(owner.workspaceId)).map((n) => ({
        id: n.id,
        title: n.title,
        description: n.description,
      })),
    memorySearch: async (q, limit) => (await memory.search(q, limit)).items,
    notes: notesKit.mcp,
    // WB2a: the search layer, read-only, with the app's grant.
    webSearch: (query) => searchLayer.query({ query, max_results: 8 }),
    code: codeIntel.mcp,
  });
  // Open core (DESIGN.md Â§9): Pro from pro/ when this checkout has it, the free build otherwise.
  // A release build trusts only the keys built in, and its edition is what
  // was bundled: NVX_LICENSE_KEYS and NVX_TIER are for development and tests.
  if (RELEASE_BUILD && (env.NVX_LICENSE_KEYS || env.NVX_TIER))
    log.warn({}, 'NVX_LICENSE_KEYS and NVX_TIER are ignored in a release build');
  // The licence tokens are credentials: the OS keychain in the desktop app, the secret store otherwise (PF1).
  const licenceTokens: TokenBackend =
    env.ANCILE_RUNTIME === 'desktop' ? handedTokens : new SecretBackend(secrets);
  const licenceSettings = withLicenceTokens(settings, licenceTokens);
  if (licenceTokens instanceof HostBackend)
    licenceTokens.onLegacySaved(async (keys) => {
      for (const k of keys) await settings.set(k, null);
    });
  await migrateLicenceTokens(settings, licenceTokens).catch((err: unknown) =>
    log.warn({ err }, 'the licence token could not be moved out of settings'),
  );
  // This computer's licence key (LD1): one per install, shared code, kept where the tokens are. Made on the
  // first start that has none (the desktop shell then saves it in the keychain).
  const deviceKey = (await DeviceKey.load(licenceTokens)).key;
  const licenceClock = new LicenceClock(settings);
  await licenceClock.load().catch((err: unknown) => log.warn({ err }, 'the licence clock could not be read'));
  const pro = await loadPro({
    tier: chosenTier(env.NVX_TIER),
    clock: licenceClock,
    host: {
      settings: licenceSettings,
      secrets,
      keys: trustedKeys(
        OFFICIAL_LICENSE_KEYS,
        env.NVX_LICENSE_KEYS ? parseKeyMap(env.NVX_LICENSE_KEYS) : null,
      ),
      licenseUrl: env.NVX_LICENSE_URL,
      device: deviceKey,
      version: VERSION,
      // Where the Cockpit is opened, and the origins that may make changes (Teams' links).
      publicUrl: env.ANCILE_PUBLIC_URL,
      allowedOrigins: origins,
    },
  });
  const licence = pro.license;
  // The update the desktop host offers in its tray (Pro arrives and leaves by update).
  const updateOffer = new UpdateOfferBox(
    () => pro.build === 'pro',
    undefined,
    () => void events.publish({ type: 'desktop.changed', what: 'offer' }).catch(() => undefined),
  );
  await licence.start().catch((err: unknown) => log.warn({ err }, 'the licence could not be read'));
  // Pro's features read the licence each time they run, so a lapse locks them at once.
  const hasProFeature = (f: Parameters<typeof hasFeature>[1]) => hasFeature(licence.status(), f);
  // Meaning search (SR4): which embedding model, what changing it takes; Knowledge is told at start and on change.
  const embedding = new EmbeddingService({
    settings,
    // IB1b: a change of model reaches Knowledge by the outbox, in the same transaction as the choice.
    outbox: {
      transaction: (fn) => sql.begin((tx) => fn(tx as unknown as typeof sql)) as never,
      saveSetting: (tx, key, value) => settings.setIn(tx, key, value),
      enqueue: (tx, topic, payload, opts) => outbox.enqueue(tx, topic, payload, opts),
    },
    registry,
    kn,
    hasFeature: hasProFeature,
    nodeHourlyUsd: async (m) => {
      const { items } = await compute.get<{
        items: { served_models: string[]; hourly_rate: number | null }[];
      }>('/nodes');
      const name = m.provider_model.replace(/^node\//, '');
      const n = items.find((x) => x.served_models.includes(name));
      return typeof n?.hourly_rate === 'number' ? n.hourly_rate : null;
    },
  });
  embedding.start();
  const proFeatures = pro.build === 'pro' ? pro : null;
  // Pro's notification buttons answer through Core's own approval route, bound once it exists.
  let decideApprovalOnce:
    | ((id: string, decision: 'approve' | 'deny', reason?: string) => Promise<string>)
    | null = null;
  if (proFeatures?.start)
    await proFeatures
      .start(
        proServices({
          sql,
          approvals: {
            get: async (id) => {
              const a = await permissions.getApproval(id);
              return a
                ? {
                    id: a.id,
                    status: a.status,
                    tier: a.tier,
                    tool: a.tool,
                    resource: a.resource,
                    thread_id: a.thread_id,
                  }
                : null;
            },
            decideOnce: async (id, decision, reason) => {
              if (!decideApprovalOnce) throw new Error('approvals are not ready yet');
              return { status: await decideApprovalOnce(id, decision, reason) };
            },
          },
          controller: compute,
          events,
          hasFeature: hasProFeature,
          owner: { userId: owner.userId, workspaceId: owner.workspaceId },
          sync: sqlSyncSource(sql, { userId: owner.userId, workspaceId: owner.workspaceId }),
          packs: proPackHost({
            workspaceId: owner.workspaceId,
            kn,
            scopes,
            threads,
            notebooks,
            engines: engineStore,
            summaryOf,
            // By id (path#key); an entry that was moved is followed by its key (M6).
            memoryEntries: (ids) => memoryIndexSink.byIds(ids),
          }),
          localModels: { loaded: () => loadedModels.view() },
          steer: steerBus,
          exports: proExportSource({
            workspaceId: owner.workspaceId,
            repo: threads,
            scopes,
            images,
            imageThread: async (id) => (await imageStore.rows.get(id))?.thread_id ?? null,
            kn,
          }),
          answers: proAnswers({
            workspaceId: owner.workspaceId,
            repo: threads,
            runs: runStore,
            worker,
            registry,
            gateway,
            branches: branchStore,
            flows,
            flowStore,
            notebooks,
            memory,
            // Claude Code as a model inside Beam and the Flow lab is Pro (docs/engines.md).
            allowModel: (id) => !isClaudeCodeModel(id) || hasProFeature('beam') || hasProFeature('flow_lab'),
          }),
        }),
      )
      .catch((err: unknown) =>
        log.warn({ err }, "Pro's features could not start: the free product carries on"),
      );
  // Where Pro takes part in answering: read when each answer runs, so a lapse stops it at once.
  proHooks = proFeatures?.hooks;
  // A replaced source (Knowledge publishes it when the new version is ready): Pro writes its "what changed" note.
  events.subscribe(Number.MAX_SAFE_INTEGER, (e) => {
    if (e.type !== 'source.version.replaced') return;
    void proHooks
      ?.sourceVersioned?.({
        source_id: e.source_id,
        from_version: e.from_version,
        to_version: e.to_version,
        added_words: e.added_words ?? null,
        removed_words: e.removed_words ?? null,
      })
      ?.catch((err: unknown) => log.warn({ err }, 'Pro could not note a replaced source'));
  });
  if (proHooks?.turnContext) {
    const packsFor = proHooks.turnContext.bind(proHooks);
    proTurnContext = (q) => (hasProFeature('context_packs') ? packsFor(q) : Promise.resolve([]));
  }
  if (proHooks?.routeHint) {
    const hint = proHooks.routeHint.bind(proHooks);
    flows.deps.routeHint = (q) => (hasProFeature('flow_lab') ? hint(q) : Promise.resolve(null));
  }
  const soleOwner = ownerIdentity({ userId: owner.userId, workspaceId: owner.workspaceId });
  tierNow = () => licence.status().tier;
  telemetry.setUsage(() =>
    usageOf({
      notebooks: async () => (await notebooks.list(owner.workspaceId)).length,
      threads: async () =>
        Number(
          (await sql<{ n: string }[]>`select count(*) as n from core.threads where archived_at is null`)[0]
            ?.n ?? 0,
        ),
      sourceKinds: async () =>
        (await kn.get<{ kind: string }[]>(`/sources?workspace_id=${owner.workspaceId}`)).map((s) => s.kind),
      memoryFiles: async () => (await memory.files()).items.length,
      flows: async () =>
        sql<{ active: boolean }[]>`select active from core.flows where deleted_at is null`.then((r) => [
          ...r,
        ]),
      gpuNodes: async () => (await compute.get<{ items: unknown[] }>('/nodes')).items.length,
      mcpServers: async () => mcp.status().length,
      automations: async () =>
        Number((await sql<{ n: string }[]>`select count(*) as n from core.automations`)[0]?.n ?? 0),
      readyModels: async () => registry.all().filter((m) => registry.status(m) === 'ready'),
      activeDays: async () => {
        const [r] = await sql<{ d7: string; d28: string }[]>`
          select count(distinct date(created_at)) filter (where created_at > now() - interval '7 days') as d7,
                 count(distinct date(created_at)) as d28
          from core.messages where role = 'user' and created_at > now() - interval '28 days'`;
        return { d7: Number(r?.d7 ?? 0), d28: Number(r?.d28 ?? 0) };
      },
      preset: () => settings.get<string>(SETTING.preset),
      memoryMode: () => settings.get<string>(SETTING.memoryCapture),
    }),
  );
  await telemetry.start();
  // ---- end Phase 5 services ----

  const cockpitDist = resolve(env.ANCILE_COCKPIT_DIST ?? '../../apps/cockpit/dist');
  const startupDeps = {
    sql,
    url: env.DATABASE_URL,
    dataDir,
    version: VERSION,
    schema: schemaNow,
    managed: env.ANCILE_RUNTIME === 'desktop',
  };
  // DR1: a backup is proved by restoring it. Weekly, into a scratch database; the result is in Settings.
  const restoreTester = new RestoreTester({
    url: env.DATABASE_URL,
    sql,
    dataDir,
    appVersion: VERSION,
    coreSchema: () => schemaNow().current,
    tools: findPgTools(),
    onPassed: (b) => setLastTested({ name: b.name, createdAt: b.created_at }),
    // C2: the weekly backup and its test wait while this computer's guard holds backups back.
    guard: () => {
      const d = hostGuard.guard.decide('backup');
      return d.ok ? null : d.reason;
    },
  });
  // After a restart the last passed test still names the backup a damaged page would offer.
  void (async () => {
    const last = await readLastTest(dataDir);
    const b =
      last?.state === 'passed' ? (await listBackups(dataDir)).find((x) => x.name === last.backup) : null;
    if (b) setLastTested({ name: b.name, createdAt: b.created_at });
  })().catch(() => undefined);
  setTimeout(() => {
    void restoreTester.tick();
    setInterval(() => void restoreTester.tick(), 60 * 60_000).unref();
  }, 5 * 60_000).unref();
  // What is running (docs/activity.md): runs, Claude Code sessions elsewhere, subagents, shells.
  const activity = createActivity({
    sql,
    workspaceId: owner.workspaceId,
    runs: runStore,
    threads,
    bus: events,
    claude: {
      service: claudeCode.service,
      store: claudeCodeStore,
      holders: claudeCode.holders,
      ownWriteAt: (id) => claudeLive.ownWriteAt(id),
    },
  });
  // What the desktop shell needs of Core: notifications, commands, counts (docs/desktop.md).
  const stateStore = new PgStateStore(sql, owner.userId);
  // One project folder per notebook (WS3). Every consumer asks this at the moment it needs it.
  const projectFolders = w22.wireProjectFolders({
    sql,
    owner,
    scopeStore,
    notebooks,
    stateStore,
    events,
    dataDir,
    claudeCode,
    claudeCodeStore,
    repos,
  });
  const reach = w22.wireReach({ sql, projectFolders, undo, autonomy, scopeStore, taintLedger });
  const desktop = new DesktopHost({
    settings,
    bus: events,
    approvals: permissions,
    runningRuns: async () =>
      (await activity.list()).items.filter(
        (i) => i.kind === 'run' && (i.state === 'running' || i.state === 'waiting'),
      ).length,
    threads,
    scopes,
    prefs: () => stateStore.getUi('prefs'),
    pro: () => (hasProFeature('desktop') ? (proFeatures?.desktop ?? null) : null),
    recentThreads: async (limit) =>
      (await threads.listThreads(owner.workspaceId, { limit, archived: false })).map((t) => ({
        id: t.id,
        title: t.title,
      })),
  });
  desktopHost = desktop;
  // A licence token the shell has not put in the keychain yet: it is told to fetch it.
  if (licenceTokens instanceof HostBackend) {
    licenceTokens.onChange(() => desktop.command('licence.sync'));
    if (licenceTokens.pending) desktop.command('licence.sync');
  }
  // The channel updates follow, and its Beta check, are one function for the route and for undo.
  const canBeta = () => hasProFeature('desktop');
  const onChannel = () =>
    void events.publish({ type: 'desktop.changed', what: 'channel' }).catch(() => undefined);
  // Held settings (ST1b): values Core keeps in its own stores. Each adapter calls the method its route calls,
  // so putting an old value back runs the same checks and side effects as changing it did.
  const held = new HeldSettings(
    heldAdapters({
      memory,
      claude: () => claudeCode.service,
      watch: modelWatch,
      credit: creditLedger,
      decisions,
      ocr: {
        get: () => kn.get<OcrView>('/maintenance/ocr'),
        put: (s: OcrSettings) => kn.put<OcrView>('/maintenance/ocr', s),
      },
      preset: presetStore,
      privacy,
      telemetry,
      labFormat: {
        get: () => readLabFormat(settings),
        set: (on) => writeLabFormat(settings, on),
      },
      desktop,
      updates: {
        get: () => readUpdateChannel(settings, canBeta),
        set: (channel) => setUpdateChannel(settings, channel, { canBeta, onChannel }),
      },
      defaults: modelDefaults,
      jobs: { value: (id) => jobModels.value(id), set: (id, value) => jobModels.set(id, value) },
    }),
  );
  // One document of settings per scope, every change kept with its author and undoable (ST1: Settings).
  const preferences = new SettingsService({
    settings,
    state: stateStore,
    history: new GitSettingsHistory(join(dataDir, 'settings')),
    publish: (e) => events.publish(e),
    held,
  });
  webPrefs.bind(preferences); // the reader bound before the worker started now has its service
  // HI1: one history, everywhere. The daily pass brings it under its one limit; a tidy-up that stopped halfway resumes.
  const history = createHistory({
    sql,
    workspaceId: owner.workspaceId,
    dataDir,
    settings,
    kn,
    memory,
    flowStore,
    preferences,
    branches: branchStore,
    trash: recentlyDeleted,
    storagePolicy,
    marks: historyMarks,
    bus: events,
  });
  void history.storage.resume().catch(() => undefined);
  scheduleDailyPass({ trash: recentlyDeleted, storage: w22.worktrees.tidy(history.storage) }); // RP2a tidies too
  // WS2: the terminal. Your shell is a real pseudo terminal in your own shell; each agent run gets a read-only tab.
  const terminals = new TerminalManager({
    helper: new ProcessHelper(() =>
      findHelperBinary({ repoRoot: resolve(import.meta.dirname ?? '.', '../../..') }),
    ),
    gateFor: (root) => folderGate(root ?? dataDir),
    folderFor: async (notebookId) => {
      const f = await projectFolders.resolveProjectFolder({ notebookId }).catch(() => null);
      return f ? { path: f.path, state: f.state } : null;
    },
    dataDir,
    tabs: new TabStore(tabsPath(dataDir)),
    identity: { userId: owner.userId, workspaceId: owner.workspaceId },
    isDir: (p) => {
      try {
        return statSync(p).isDirectory();
      } catch {
        return false;
      }
    },
    hasOnPath: (name) =>
      (process.env.PATH ?? '')
        .split(process.platform === 'win32' ? ';' : ':')
        .some((d) => d !== '' && existsSync(join(d, name))),
  });
  terminalsRef.current = terminals;
  // TS3: tabs come back after a restart (a fresh shell in the same folder; nothing is run again).
  void terminals
    .restore()
    .catch((e) => log.warn({ reason: String(e).slice(0, 120) }, 'terminal tabs were not restored'));
  // TS3: tools on the terminal. Every call is decided by permissions/decide on its real arguments by the conductor.
  // terminal_send is critical and is registered without an override: nothing in config may lower its tier.
  {
    const commandOutput = new OutputStore();
    const runner = new CommandRunner({
      store: commandOutput,
      tab: (a) => terminals.agentTab({ runId: a.runId, title: a.title, cwd: a.cwd, stop: a.stop }),
      askWaiting: utilityWaiting({ gateway, registry, promptsDir: env.ANCILE_PROMPTS_DIR }),
    });
    for (const t of terminalTools({
      manager: terminals,
      store: commandOutput,
      runner,
      baseDir: (scope) => scope?.project?.dir ?? workspace.dir,
    }))
      tools.register(t, t.name === 'terminal_send' ? undefined : overrideFor(config.tools?.tools, t.action));
  }
  // RL1b: Stop everything across every runner. GPU nodes are listed and never stopped.
  const stopAll = new StopAll({
    runs: runStore as Required<Pick<PgRunStore, 'allActive' | 'get'>>,
    worker,
    ledger: runLedger,
    claude: claudeLive,
    engines: acpLive,
    terminals,
    imports: {
      active: async () => chatImports.active() + portability.active(),
      stopAll: async () => chatImports.stopAll() + portability.stopAll(),
    },
    embedding: { running: () => embedding.reembedding(), cancel: () => embedding.cancel() },
    automations,
    nodes: async () => {
      if (!compute.configured) return [];
      const { items } = await compute.get<{ items: { id: string; name: string; observed_state: string }[] }>(
        '/nodes',
      );
      return items
        .filter((n) => n.observed_state === 'running' || n.observed_state === 'starting')
        .map((n) => ({ id: n.id, name: n.name, state: n.observed_state }));
    },
    publish: (m) => events.publishMessage('runs.stopped_all', m),
  });

  // HO2c: the resume check. Reality wins: it reads the folder, the engine, the files, the notes and the models as
  // they are now, and puts every step that would run again back through the gate on its real arguments.
  const resumeSvc = new ResumeService({
    log: taskStates,
    run: async (id) => {
      const r = await runStore.get(id);
      return r
        ? { id: r.id, status: r.status, kind: r.kind, threadId: r.threadId, traceId: r.traceId }
        : undefined;
    },
    context: taskContext,
    otherLiveRuns: async (threadId, except) =>
      (await runStore.activeForThread(threadId)).filter((r) => r.id !== except).length,
    openApprovals: async (runId) =>
      (await permissions.approvalsForRun(runId)).filter((a) => a.status === 'pending').length,
    folderNow: async (threadId) => {
      const f = await projectFolders.resolveProjectFolder({ threadId });
      return f ? { path: f.path, ready: f.state === 'ready', git_root: null } : null;
    },
    notebookOf: async (threadId) => (await threads.getThread(threadId))?.notebook_id ?? null,
    engineVersion: async (engine) =>
      engine === 'claude_code' ? ((await claudeCode.service.status()).version ?? null) : undefined,
    roots: taskRoots,
    readFile: readCapped,
    noteHead: async (noteId) => (await memoryProvider.history(noteId, 1).catch(() => []))[0]?.version ?? null,
    modelsMissing: async (models) =>
      models.filter((m) => {
        const c = registry.get(m);
        return !c || !registry.enabled(c);
      }),
    modelsOf: async (runId) => (await runLedger.get(runId).catch(() => null))?.models ?? [],
    steps: async (runId) => {
      const rows = await sql<{ seq: number; kind: string; status: string; input: unknown }[]>`
        select seq, kind, status, input from core.run_steps where run_id = ${runId} order by seq`;
      return rows.map((r) => ({ seq: r.seq, kind: r.kind, status: r.status, input: r.input }));
    },
    regate: makeStepRegater({
      gate,
      tool: (name) => tools.get(name),
      userId: owner.userId,
      // The principal tool calls of a chat turn are made as (conductor/pipeline.ts).
      principal: 'agent:default',
      scopeOf: async (run) => {
        const t = run.threadId ? await threads.getThread(run.threadId) : undefined;
        return { threadId: run.threadId, notebookId: t?.notebook_id ?? null, workspaceId: owner.workspaceId };
      },
    }),
    retry: (id) => worker.retry(id),
  });
  // R1 (GR14): whether a cut-off run goes back by itself depends on its thread's tier (permissions/retries.ts).
  requeueCheck = async (run) => {
    const t = run.threadId ? await threads.getThread(run.threadId).catch(() => undefined) : undefined;
    const refs = { threadId: run.threadId, notebookId: t?.notebook_id ?? null };
    const scope = await scopes.effective(refs).catch(() => null);
    const tier = autonomy.for({ ...refs, private: scope?.private ?? false }).tier;
    const found = await resumeSvc.precheck(run.id);
    // Manual: a thread's run waits for the person; Core's own jobs (no thread) go back as before.
    if (tier === 'manual') return run.threadId ? Math.max(1, found) : found;
    if (tier === 'balanced' || found === 0) return found;
    return heldForTier(tier, await resumeSvc.check(run.id, { asInterrupted: true }));
  };
  // IL1a: what the API observer needs to know about a message it saw asked again, edited or routed again.
  const signalObserver = signalApi(signalLayer, async (id, side) => {
    const m = await threads.getMessage(id);
    if (!m) return null;
    const t = await threads.getThread(m.thread_id);
    let answer: { id: string; model_id: string | null; trace_id: string } | undefined =
      side === 'answer' ? m : undefined;
    if (side === 'question')
      answer = (await threads.messages(m.thread_id)).find(
        (x) => x.parent_id === m.id && x.role === 'assistant',
      );
    const check = answer ? await factchecks.latestFor(answer.id).catch(() => undefined) : undefined;
    const counts = check?.status === 'done' ? countVerdicts(check.claims) : null;
    return {
      role: m.role,
      model_id: m.model_id,
      notebook_id: t?.notebook_id ?? null,
      trace_id: m.trace_id,
      answer_model_id: answer?.model_id ?? null,
      answer_trace_id: answer?.trace_id ?? null,
      check: counts
        ? {
            verifier: check?.verifier_model_id ?? null,
            sealed: isSealed(counts),
            contradicted: counts.contradicted,
          }
        : null,
    };
  });
  const app = createApp({
    version: VERSION,
    localAuth,
    hosts,
    serviceToken: env.ANCILE_SERVICE_TOKEN,
    gatewayToken: env.AGENT_GATEWAY_TOKEN,
    // The lab's key buys a model call only for a lab run the mirror follows (lab/callers.ts).
    labCallers: labCallers({
      follows: mirror ? (id, parent) => mirror.knowsSession(id, parent) : null,
      ledger: hostGuard.ledger,
      bus: events,
    }),
    events,
    runEvents,
    health: supervisor.snapshot,
    checkHealthNow: supervisor.checkNow,
    license: () => licence.status(),
    identity: () => proFeatures?.identity ?? soleOwner,
    nonces: new PgNonceStore(sql),
    heldSettings: recordHeldChanges({ held, settings: preferences }),
    observe: observeApi(telemetry, (o) => {
      // IL1a: asked again, edited or routed again: the answer (and its picks and judge) did not hold up.
      signalObserver(o);
      // A flow published or turned on: report its shape, never its words.
      const m = /^\/flows\/([^/]+)\/(publish|activate)$/.exec(o.path);
      if (!m?.[1]) return;
      const on = m[2] as 'publish' | 'activate';
      void flows.deps.store.getLive(m[1]).then((f) => {
        if (f) telemetry.flowShape(flowShape(f, f.scope, on));
      });
    }),
    systemHealth: () =>
      systemHealthOf(supervisor, {
        intervalS: env.ANCILE_HEALTH_INTERVAL_S,
        restartAfter: env.ANCILE_RESTART_AFTER_FAILURES,
      }),
    mcp: mcpServe,
    ...(labMcp && { labMcp: labMcp.handle }),
    claudeMcp: claudeMcp.handle,
    engineMcp: engineMcp.handle,
    internalRoutes: [
      logIngestRoutes({ pipeline: obs }),
      // IB1b: Knowledge subscribes to Core's outbox here, from its own cursor. After a gap it is sent the config again.
      busStreamRoutes({
        sql,
        relay,
        onConnect: (consumer, info) => {
          if (consumer === 'knowledge' && info.gap) void embedding.push();
        },
      }),
      // The desktop host asks here before checking nvx.sh for updates.
      updateInternalRoutes({
        settings: licenceSettings,
        offer: updateOffer,
        canBeta,
        proof: {
          device: deviceKey,
          deviceId: async () => (await settings.get<string>(DEVICE_ID_KEY)) ?? '',
        },
        ...(licenceTokens instanceof HostBackend && { tokens: licenceTokens }),
      }),
      // â€¦and every few seconds for notifications, commands and what is running (docs/desktop.md).
      desktopInternalRoutes(desktop),
      // â€¦and for a backup before it installs an older build.
      startupInternalRoutes(startupDeps),
    ],
    ready: async () => {
      const db = await database.sql`select 1`.then(() => true).catch(() => false);
      return { ok: db, checks: { database: db } };
    },
    internal: {
      registry,
      gateway: gateway.as('knowledge'),
      keepsLocal: (id) => notebookKeepsLocal(id),
      ...(labPrivacy && { labPrivacy }),
      hasFeature: hasProFeature,
      // The chunk context job runs only when nothing else does: no run active, none started or finished in 60 s.
      admitBackground: async () => {
        if ((await tidyDeps.activeRuns()) > 0) return { ok: false, retryAfterS: 30 };
        const last = await tidyDeps.lastRunActivity();
        return last && Date.now() - last.getTime() < 60_000 ? { ok: false, retryAfterS: 30 } : { ok: true };
      },
    },
    runs: runStore,
    allowedOrigins: origins,
    routes: [
      // First: GET /runs/stop-all must not be read as the run called "stop-all".
      stopAllRoutes({ stopAll }),
      // WB2a: the search layer's routes (search/routes.ts).
      searchRoutes({ layer: searchLayer, settings: searchSettings }),
      terminalRoutes({ terminals }),
      // Before the general /models/:id routes, which would take PUT /models/lines/... (MD4, MD5).
      modelWatchRoutes(modelWatch),
      // Also before them: PUT /models/defaults would otherwise be read as a model called "defaults".
      modelDefaultsRoutes(modelDefaults),
      updateRoutes({ settings, offer: updateOffer, canBeta, onChannel }),
      desktopRoutes(desktop, { dataDir, desktop: env.ANCILE_RUNTIME === 'desktop' }),
      // Start-up status and database backups (docs/desktop.md, Updates and your data).
      startupRoutes(startupDeps),
      // DR1: what was recovered, safe mode, the weekly test restore, the durability check.
      recoveryRoutes({
        sql,
        dataDir,
        session: recoverySession,
        managed: env.ANCILE_RUNTIME === 'desktop',
        tester: restoreTester,
      }),
      // Tidy storage: dedupe chunks and old versions, vacuum, with a backup first (MT1).
      tidyRoutes(tidyDeps),
      // Phase 5: operations
      logRoutes({ pipeline: obs }),
      traceRoutes({
        store: obsStore,
        runs: runStore,
        runEvents,
        turn: {
          repo: threads,
          runs: runStore,
          worker,
          registry,
          branches: branchStore,
          switches: builtinSettings,
        },
      }),
      healthRoutes({ supervisor: () => supervisor }),
      busSystemRoutes({ sql, relay, bus: events, kn }),
      diagnosticRoutes({ runner: diagnostics }),
      webRecordRoutes({ recorder: webRecorder }),
      clientErrorRoutes(),
      themeRoutes(dataDir),
      // SD1: what runs in the next 24 hours, from every scheduler.
      scheduleRoutes({ runner: automations, controller: compute }),
      automationRoutes({
        runner: automations,
        harm: automationHarm,
        notebookExists: notebookInWorkspace,
        testRun: {
          flowExists,
          // QF15b: Test run asks permissions/decide the question the real run will ask, read only (no grant
          // is used, nothing is recorded, nobody is asked).
          preview: testRunPreview(owner.workspaceId, {
            policy: policyRef,
            grants: permissions,
            workspaceRoot: workspace.root,
            fs: workspace.probe(),
          }),
          notebookTitle: async (id) => {
            const nb = await notebooks.get(id);
            return nb && nb.workspace_id === owner.workspaceId ? nb.title : null;
          },
          interactiveOnly: (m) => {
            const p = interactiveOnlyPlanOf(planGateDeps, m);
            return p ? planRefusalWords(p) : null;
          },
        },
        flowExists,
        threadExists: async (id) => !!(await threads.getThread(id)),
        registry,
        // PV2a: an automation never uses a plan whose terms allow only interactive use.
        interactiveOnly: (m) => {
          const p = interactiveOnlyPlanOf(planGateDeps, m);
          return p ? interactiveOnly(p) : null;
        },
        tests: {
          // Test push: the remote typed in the dialog, else the one in use. Nothing is changed there.
          memory_backup: async (req) => {
            const typed = typeof req.remote === 'string' ? req.remote.trim() : '';
            if (typed && !GIT_REMOTE.test(typed))
              return { ok: false, detail: "That doesn't look like a git remote." };
            const remote = typed || memoryRemote || (await secrets.get(MEMORY_REMOTE_SECRET));
            if (!remote) return { ok: false, detail: 'No remote is set yet. Type one to test it.' };
            return testMemoryPush(resolve(env.ANCILE_DATA_DIR, 'memory'), remote);
          },
        },
      }),
      mcpClientRoutes({
        clients: mcpClients,
        permissions,
        userId: owner.userId,
        publicUrl: env.ANCILE_PUBLIC_URL,
      }),
      licenseRoutes({
        license: licence,
        onChange: (what) => void events.publish({ type: 'license.changed', what }).catch(() => undefined),
      }),
      // Pro's data stays readable and exportable when the licence lapses or the build goes free.
      proDataRoutes({ sql, edition: () => pro.build }),
      telemetryRoutes({ telemetry }),
      flowRoutes({
        workspaceId: owner.workspaceId,
        flows,
        repo: threads,
        runs: runStore,
        worker,
        tools,
        turn: {
          repo: threads,
          runs: runStore,
          worker,
          registry,
          branches: branchStore,
          switches: builtinSettings,
        },
      }),
      taskStateRoutes({ workspaceId: owner.workspaceId, repo: threads, service: taskService }),
      safetyRoutes({
        purposes: runPurposes,
        log: needToKnowLog,
        runExists: async (id) => !!(await runStore.get(id)),
        taint: taintLedger,
      }),
      handoverRoutes({
        resume: resumeSvc,
        handover: handoverSvc,
        ask: {
          service: taskService,
          log: taskStates,
          summaryFor,
          createThread: (a) =>
            threads.createThread({
              id: `thr_${ulid()}`,
              workspace_id: owner.workspaceId,
              title: a.title,
              notebook_id: a.notebookId,
            }),
          // The thread opens with one message that carries the run's record; its state lives under a run of its own.
          seedMessage: async (a) => {
            const id = `msg_${ulid()}`;
            await threads.insertMessage({
              id,
              thread_id: a.threadId,
              parent_id: null,
              role: 'user',
              parts: [{ type: 'text', text: a.text }],
              status: 'complete',
              model_id: null,
              trace_id: newTraceId(),
            });
            await threads.updateMessage(id, {
              provenance: { merge: { state_run: a.stateRun, ask_agent: { run_id: a.fromRunId } } },
            });
            await threads.patchThread(a.threadId, { active_head_id: id, root_message_id: id });
            return id;
          },
          newRunId: () => `ask_${ulid()}`,
          titleOf: async (threadId) => (await threads.getThread(threadId))?.title ?? 'a thread',
          // SC3b: what the run read from outside goes with its record into the new thread.
          carry: async (from, to) => {
            await taintLedger.carry(from, to);
          },
        },
        runThread: async (id) => {
          const r = await runStore.get(id);
          return r ? { threadId: r.threadId } : null;
        },
        threadOk: async (id) => (await threads.getThread(id))?.workspace_id === owner.workspaceId,
        cloudOk: threadCloudOk,
      }),
      tagRoutes({
        workspaceId: owner.workspaceId,
        repo: threads,
        bookmarks: new PgBookmarkStore(sql),
        tags: pgTagIndex(sql),
      }),
      storedInRoutes(
        () =>
          new StoredInService({
            workspaceId: owner.workspaceId,
            dataDir: resolve(env.ANCILE_DATA_DIR),
            threads,
            sessions: () => claudeCodeStore.sessions(owner.workspaceId),
            forgetSession: (id) => claudeCodeStore.removeSession(owner.workspaceId, id),
            claudeDir: () => claudeConfigDir(),
            projectsDir: () => claudeCode.service.projectsDir(),
            excluded: (cwd) => claudeCode.service.folderExcluded(cwd),
            busy: async (threadId, sessionId, cwd) =>
              (await runStore.activeForThread(threadId)).length > 0 ||
              !!(await claudeCode.holders.holder({ sessionId, cwd, modifiedMs: null }).catch(() => null)),
            notebookPrivate: async (id) =>
              (await sql<{ private: boolean }[]>`select private from core.notebooks where id = ${id}`)[0]
                ?.private === true,
          }),
      ),
      threadRoutes({
        afterDelete: async (id) => {
          await imageStore.deleteThread(id);
          await proRemoved({ kind: 'thread', id }).catch(() => undefined);
        },
        repo: threads,
        runs: runStore,
        worker,
        resumeRun: (id, o) => resumeSvc.resume(id, o),
        registry,
        workspaceId: owner.workspaceId,
        notebookExists: async (id) => (await notebooks.get(id))?.workspace_id === owner.workspaceId,
        notebookPrivate: async (id) =>
          (await sql<{ private: boolean }[]>`select private from core.notebooks where id = ${id}`)[0]
            ?.private === true,
        flowStore,
        branches: branchStore,
        sendLocks,
        switches: builtinSettings,
        afterSend: (() => {
          const suggest = branchSuggester({
            gateway,
            registry,
            scopes,
            promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
            repo: threads,
            bus: events,
            switches: builtinSettings,
          });
          // SK1: a model writes the title only when the person gave the Thread titles job one.
          const name = threadNamer({
            gateway,
            registry,
            scopes,
            promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
            repo: threads,
            jobs: jobModels,
            switches: builtinSettings,
          });
          return async (thread, userMessageId) => {
            await Promise.all([suggest(thread, userMessageId), name(thread, userMessageId)]);
          };
        })(),
      }),
      branchRoutes({
        workspaceId: owner.workspaceId,
        repo: threads,
        runs: runStore,
        branches: branchStore,
        gateway,
        registry,
        scopes,
        promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
        switches: builtinSettings,
        taskState: taskService.refreshHook(),
        taskMerge: {
          seed: async (a) => {
            // M5: what held for the merged thread holds for the new one.
            await memory.mergeThreadScope(a.fromThreadId, a.toThreadId).catch(() => 0);
            return taskService.seedMerged(a);
          },
        },
        // HO1: the fit check counts the system text, the tools block and the pinned memory as a turn does.
        overhead: async ({ model, notebookId }) =>
          requestOverhead({
            promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
            model,
            specs: declaredTools(tools.list(), {
              notebookId,
              hasRepos: repos.hasAny(),
              demand: await toolDemand.config(),
            }),
            memory: model
              ? await memory
                  .pack({
                    notebookId,
                    modelId: model.id,
                    contextWindow: model.context_window,
                    query: '',
                    part: 'pinned',
                  })
                  .then((p) => p.tokens)
                  .catch(() => 0)
              : 0,
          }),
      }),
      // Room on the disk before a source is added (system/disk.ts).
      sourceDiskGuard({ dataDir, guard: hostGuard.guard }),
      hostGuard.routes(),
      folderRoutes({ folders: projectFolders, notebooks }),
      notebookRoutes({
        workspaceId: owner.workspaceId,
        notebooks,
        threads,
        kn,
        flowStore,
        tombstones,
        merge: notebookMerge,
        verdictCache,
        runs: runStore,
        claudeCode: claudeCode.service,
        gone: proRemoved,
        embedding,
        storage: () => knowledgeStorage(kn, sql),
        trashed: proTrashed,
        bus: events,
        alwaysState: async (id) => (await alwaysInclude(alwaysDeps, id)).state,
      }),
      notesKit.routes,
      trashRoutes({ trash: recentlyDeleted, storage: storagePolicy }),
      historyRoutes({ history: history.service, storage: history.storage }),
      linkRoutes(contextLinks),
      privacyRoutes(privacy, {
        mcp: privateMcp,
        servers: () => mcp.status().map((h) => h.server),
        specOf: (n) => mcp.specOf(n),
        notebookExists: notebookInWorkspace,
      }),
      decisionRoutes(decisions),
      // SK1: the model each background job uses, and what Automatic is picking now.
      jobRoutes({
        store: jobModels,
        registry,
        evidence: (i) => signalLayer.evidence(i),
        decisions,
        web: modelWebSearch,
      }),
      // RF1a: the value map, and a notebook's lean context (answers from the paired browser only).
      efficiencyRoutes({
        lean: leanContext,
        retro,
        presets,
        answers: () =>
          answerRows({
            sql,
            workspaceId: owner.workspaceId,
            privateOf: async (ids) => {
              const out = new Set<string>();
              for (const id of ids) if (await scopeStore.isPrivate(id).catch(() => true)) out.add(id);
              return out;
            },
          }),
        nameOf: (id) => registry.get(id)?.display_name ?? null,
        notebookExists: async (id) => (await notebooks.get(id))?.workspace_id === owner.workspaceId,
      }),
      // IL1a: what NVX Ancile has learned, the Why line, and Reset (the paired browser only).
      signalRoutes({
        signals: signalLayer,
        privateShared: () => privacy.allows('signals_shared', { private: true }),
      }),
      scopeRoutes({
        store: scopeStore,
        labels,
        // Other windows refresh, and the bus forgets what it knew about the notebook's privacy.
        onChange: (ref) => {
          if (ref.notebookId)
            void events
              .publish({
                type: 'notebook.changed',
                notebook_id: ref.notebookId,
                what: ref.privacy ? 'privacy' : 'scope',
              })
              .catch(() => undefined);
        },
        onPrivate: async (id) => {
          await verdictCache.setShared(id, false);
          await notebooks.patch(id, { share_checks: false });
        },
        history: new SharedHistory({
          store: new PgSharedHistoryStore(sql),
          classify: classifier((id) => {
            const m = registry.get(id);
            return m ? { provider: m.provider, local: isLocalModel(m) } : undefined;
          }),
        }),
      }),
      autoRoutes({
        plans: autoPlans,
        events: runEvents,
        reviewer: () => gateAuto.review.reviewerStatus(),
        check: new ReviewerCheck({
          reviewers: () => coreReviewers({ decisions, gateway: gateway.as('permission'), registry }),
        }),
      }),
      memoryRoutes({ service: memory, threads, registry, transfer: memoryTransfer }),
      localModelRoutes({ models: localModels, loaded: loadedModels }),
      portabilityRoutes({
        portability,
        notebookExists: async (id) => {
          const n = await notebooks.get(id);
          return !!n && n.workspace_id === owner.workspaceId && !n.archived_at;
        },
      }),
      chatImportRoutes({
        imports: chatImports,
        notebookExists: async (id) => {
          const n = await notebooks.get(id);
          return !!n && n.workspace_id === owner.workspaceId && !n.archived_at;
        },
      }),
      trustRoutes({
        workspaceId: owner.workspaceId,
        repo: threads,
        runs: runStore,
        store: factchecks,
        worker,
        permissions,
        familyOf,
        modelName: (id) => (id ? (registry.get(id)?.display_name ?? null) : null),
        actionOf: (tool) => tools.get(tool)?.action,
        scopeOf: (ref) => scopes.effective(ref),
        memoryEntry: (path, key, answeredAt) => memory.entryUsed(path, key, answeredAt),
        // IL1a: the Why line from the model's record (wiring/m11.ts; moved out of here unchanged).
        evidence: w22.whyEvidence(signalLayer, threads),
        free: freeRoute.answers.of, // FR1b: "a free offer" and its terms, as read when it answered
        integrity: notesKit.integrity(integrity),
        webFor,
        webStatus: () => factcheckWeb.describe(),
        notebookFlags,
        registry,
        cache: verdictCache,
        notebooks,
        preflight: (a) => preflightJudge({ registry, scopeOf: (ref) => scopes.effective(ref) }, a),
        correct: {
          run: (input, signal) =>
            correctClaim(
              {
                gateway,
                registry,
                repo: threads,
                familyOf,
                scopeOf: (ref) => scopes.effective(ref),
                integrity,
                latest: (id) => factchecks.latestFor(id),
              },
              { ...input, workspaceId: owner.workspaceId },
              signal,
            ),
        },
        selection: {
          run: (input, signal) =>
            checkSelection(
              {
                gateway,
                registry,
                promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
                kn,
                judges: factcheckJudges,
                repo: threads,
                familyOf,
                scopeOf: (ref) => scopes.effective(ref),
                notebookWeb: async (id) => (await notebooks.get(id))?.check_on_web ?? true,
                strictWeb: () => presetNow === 'careful',
                privateWeb: (id, threadId) =>
                  privacy.allows('factcheck_web', { notebookId: id, threadId: threadId ?? null }),
                web: factcheckWeb,
                gate,
                userId: owner.userId,
                codeTier: tools.get('python_run')?.tier,
                runPython: (a, sig) =>
                  interpreter.run({ threadId: a.threadId, callId: null, code: a.code, files: [] }, sig),
              },
              input,
              signal,
            ).then((r) => ({ check: r.check, cached: r.cached })),
        },
      }),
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
      permissionRoutes({
        onReady: (api) => {
          decideApprovalOnce = api.decideOnce;
        },
        store: permissions,
        autoSummary,
        // SC3a: through the route, the preset moves only for an OwnerAction (http/owner.ts). Undoing a change
        // to it goes through the held-settings path, which has its own browser-session check.
        preset: {
          get: presetStore.get,
          set: (next, who) => {
            requireOwnerAction(who, 'The permission preset can only be changed by you.');
            return presetStore.set(next);
          },
        },
        events: runEvents,
        bus: events,
        worker,
        userId: owner.userId,
        onResolved: (a, status, reason, updatedArgs) => relayAnswer(a, status, reason, updatedArgs),
        editable: (a) => claudeLive.editable(a) || acpLive.editable(a),
        recheck: (a, args) => (acpLive.editable(a) ? acpLive.recheck(a, args) : claudeLive.recheck(a, args)),
        // A saved answer settles the other waiting requests it covers: each is decided again here.
        decideAgain: async (a) => {
          if (claudeLive.editable(a)) return claudeLive.recheck(a, a.args);
          if (acpLive.editable(a)) return acpLive.recheck(a, a.args);
          const t = a.thread_id ? await threads.getThread(a.thread_id) : undefined;
          const spec = tools.get(a.tool);
          return gate.check({
            userId: owner.userId,
            principal: a.principal,
            action: a.action,
            resource: a.resource,
            toolTier: spec?.tier ?? a.tier,
            destructive: spec?.destructive ?? false,
            scope: {
              threadId: a.thread_id,
              notebookId: t?.notebook_id ?? null,
              workspaceId: owner.workspaceId,
            },
            runId: a.run_id,
            traceId: newTraceId(),
            tool: a.tool,
            args: a.args,
            ...(a.call_id && { callId: a.call_id }),
          });
        },
        scopeRefs: async (a) => {
          const t = a.thread_id ? await threads.getThread(a.thread_id) : undefined;
          return {
            threadId: a.thread_id,
            notebookId: t?.notebook_id ?? null,
            workspaceId: owner.workspaceId,
          };
        },
        // R1: the call's tier (the narrowest setting wins) and what "Allow similar" offers for it.
        autonomyOf: async (a) => {
          const t = a.thread_id ? await threads.getThread(a.thread_id) : undefined;
          const refs = { threadId: a.thread_id, notebookId: t?.notebook_id ?? null };
          const scope = await scopes.effective(refs).catch(() => null);
          const tier = autonomy.for({ ...refs, private: scope?.private ?? false });
          const tainted =
            (await taintLedger.state({ runId: a.run_id, threadId: a.thread_id }).catch(() => null)) !== null;
          return {
            tier,
            similar: similarFor(
              {
                tool: a.tool,
                action: a.action,
                resource: a.resource,
                args: a.args,
                tier: a.tier,
                suggestions: a.suggestions,
              },
              { tier, tainted, refs },
            ),
          };
        },
      }),
      setupRoutes({
        registry,
        secrets,
        settings,
        ollamaUrl: env.OLLAMA_BASE_URL,
        tester: liveTester((m, keys) => languageModelFor(m, keys, endpoints)),
        onPreset: applyPreset,
        onKeySaved: (provider) => modelWatch.keySaved(provider),
      }),
      stateRoutes(stateStore),
      settingsRoutes(preferences),
      notificationRoutes(notifications),
      computeRoutes({
        client: compute,
        secrets,
        hasFeature: hasProFeature,
        sync: syncProvider,
        privateThread: async (id) => keepsLocal(await scopes.effective({ threadId: id })),
        effects: runLedger,
      }),
      creditRoutes({ ledger: creditLedger, registry }),
      fabricRoutes({ fabric }),
      budgetRoutes({
        budget,
        allowances: freeAllowances,
        decisionCaps: async () =>
          (await decisions.settings()).caps.map((c) => ({
            scope: c.scope,
            key: c.key,
            usd_per_day: c.usd_per_day,
          })),
        refresh: async () => {
          await fabric?.refresh(true);
        },
      }),
      planRoutes({
        book: planBook,
        fabric,
        engines: () => engineRegistry.cards(false, { usage: true }),
        acceptEngineTerms: (id) => engineRegistry.acceptTerms(id),
        refreshReports: () => planReporters.refresh(),
        reportNote: (id) => planReporters.note(id),
      }),
      credentialRoutes({
        secrets,
        env: envSecrets,
        registry,
        planCredit: () => creditLedger.current(),
        tester: liveTester((m, keys) => languageModelFor(m, keys, endpoints)),
        ...(compute.configured && {
          runpod: {
            connect: (key: string, owner) => connectRunPod(compute, savedSecrets, key, owner),
            disconnect: (owner) => disconnectRunPod(compute, savedSecrets, owner),
          },
        }),
        onChange: async (id) => {
          // A provider's key saved: read its model list now rather than at the next daily check (F3a).
          if (CREDENTIALS[id].check === 'provider') modelWatch.keySaved(id);
          if (id === 'github') github.forget?.();
          // The backup's "Not set up" follows a remote saved or removed here at once.
          if (id === 'memory_remote') await readSavedRemote();
        },
      }),
      proRoutes({ routes: proFeatures?.routes ?? [], hasFeature: hasProFeature }),
      // A Pro feature with no route here (the free build) answers 402, so the Cockpit shows it as Pro.
      lockedProRoutes(),
      toolRoutes({
        tools,
        servers: mcpServers,
        guard: mcpGuard,
        presets: mcpPresets,
        demand: toolDemand,
        detector: mcpDetector,
        importer: mcpImporter,
        offers: mcpOffers,
      }),
      repoRoutes({ repos, github, secrets, mcp: mcpServers }),
      // The code editor: read and save files, through the same gate as fs.read and fs.write.
      fileRoutes({
        files: new FileService({
          roots: rootSource({
            workspace: { dir: workspace.dir, root: workspace.root },
            repos: () => repos.list(),
            claudeProjects: () => claudeCodeStore.projects(owner.workspaceId),
            projectFolders: () => projectFolders.readyRoots(),
          }),
          workspace: { dir: workspace.dir, root: workspace.root },
          gate,
          gateFor: (root) =>
            gateFor(gateChecks, GATE.editor, {
              workspaceRoot: root,
              fs: filesProbe(),
              projectFolder: projectAt(() => projectFolders, root),
            }),
          store: permissions,
          userId: owner.userId,
          workspaceId: owner.workspaceId,
          notebookOf: async (id) => (await threads.getThread(id))?.notebook_id ?? null,
        }),
      }),
      claudeCodeRoutes({
        queue: () => turnQueue,
        service: () => claudeCode.service,
        live: () => claudeLive,
        sendLocks,
        sameRepo: () => sameRepo,
        mcpList: () => claudeMcpList,
        mcpManage: () => claudeMcpManage,
      }),
      activityRoutes({ activity }),
      acpEngineRoutes({
        registry: () => engineRegistry,
        scratchDir: async () => {
          const dir = resolve(env.ANCILE_DATA_DIR, 'engines', 'work', '_signin');
          await mkdir(dir, { recursive: true });
          return dir;
        },
        // EH1b: a sign-in runs in a tab of WS2's terminal.
        terminal: () => terminalsRef.current,
        runtimes: engineRuntimes,
      }),
      engineRoutes({
        engines: () => engines,
        threads,
        store: engineStore,
        workspaceId: owner.workspaceId,
        sendLocks,
      }),
      openRouterRoutes({
        service: openRouter,
        candidates: async () => {
          const ready = registry
            .info()
            .filter((m) => m.status === 'ready')
            .map(fromInfo);
          const local = (await localModels.view().catch(() => null))?.items ?? [];
          for (const l of local)
            if (l.kind === 'chat' && !l.model_id)
              ready.push({
                id: `ollama/${l.source}`,
                name: l.name,
                provider: 'ollama',
                via: 'direct',
                context: l.context_window,
                capabilities: l.capabilities,
                input: 0,
                output: 0,
                suggestion: true,
              });
          return ready;
        },
      }),
      runLedgerRoutes({ ledger: runLedger }),
      usageRoutes({
        workspaceId: owner.workspaceId,
        source: usageSource,
        cache: cacheLedger.store,
        limits: () => planLimits,
        credit: () => creditLedger.status(),
      }),
      labRoutes({
        engine,
        repo: threads,
        runs: runStore,
        worker,
        workspaceId: owner.workspaceId,
        workspaceDir: workspace.dir,
        workspaceRoot: workspace.root,
        undo,
        settings,
        repos,
        ...(labPrivacy && { privacy: labPrivacy }),
      }),
      ...w22.answerRoutes({ sql, threads, tools, scopes, owner, overrides: config.tools?.tools }),
      ...w22.wireDi3(sql, tools, scopes, owner, autonomy, permissions, worker, taintLedger, heldRuns, config),
      w22.worktrees.routes(), // RP2a
      ...mail.wire(
        { tools, compiler: m11.compiler, overrides: config.tools?.tools },
        { repo: threads, runs: runStore, worker, registry, branches: branchStore },
      ), // AM1: agent mail (wiring/am1.ts)
      w22.wireAb1({ sql, owner, permissions, scopes, events, desktop }), // AB1: the agents board
      interpreterRoutes({ runtime: pyodide, service: interpreter, figures: interpreterFigures }),
      imageRoutes({ images, threads, workspaceId: owner.workspaceId }),
      attachmentRoutes({ attachments, threads, workspaceId: owner.workspaceId }),
      freeRoutes({ catalogue: freeCatalogue, keepsLocal: (id) => notebookKeepsLocal(id) }),
      ...m11.routes,
      ...m11.searchTest({ kn, notebooks, registry, limits: retrievalLimits }),
      codeIntel.routes,
      ...lb46.routes,
      w22.keystoneRoutesFor(
        { owner, registry, gateway, threads, notebooks, kn, scopeStore, preferences, tools, searchLayer },
        notebookKeepsLocal,
      ),
      w22.wirePrompts({ sql, owner, registry, threads, scopeStore, kn, events, safeMode }).routes, // W3
      ...cc5.routes,
      w22.wireSkills(
        { sql, owner, runStore, runEvents, threads, scopeStore },
        { registry, gateway, signals: signalLayer, tools, overrides: config.tools?.tools },
      ), // M13a: learned skills (wiring/m13a.ts)
      reach.routes, // RP2b: the folders a notebook can reach (wiring/rp2b.ts)
    ],
    ...(env.NODE_ENV === 'production' && existsSync(cockpitDist) && { cockpitDist }),
  });
  const server = serve({ fetch: app.fetch, hostname: env.ANCILE_HOST, port: env.ANCILE_PORT }, (info) => {
    log.info(
      {
        host: env.ANCILE_HOST,
        port: info.port,
        version: VERSION,
        cockpit: hosts.cockpitOrigins([info.port])[0],
      },
      `NVX Ancile Core ready on ${env.ANCILE_PUBLIC_URL}`,
    );
  });
  // Claude Code sessions come in by themselves (Auto-import, on by default), shortly after start, when installed.
  claudeCode.service.startAuto();
  activity.start();
  desktop.start();
  // ---- Engines (docs/engines.md): the front door, and Claude Code as a model ----
  routingClient.register(
    CLAUDE_CODE_PROVIDER,
    new ClaudeCodeModelClient({
      bridge: claudeCode.bridge,
      cli: () => claudeCode.service.cliPath(),
      env: () => claudeCode.service.cliEnv(),
      creditKey: async () => (await secrets.get(DEFAULT_SECRET.anthropic ?? 'ANTHROPIC_API_KEY')) ?? null,
      onCreditExhausted: () => void creditLedger.markExhausted().catch(() => undefined),
      cwd: resolve(env.ANCILE_DATA_DIR, 'claude-model'),
      mcp: {
        url: `http://${ccHost.includes(':') ? `[${ccHost}]` : ccHost}:${env.ANCILE_PORT}/mcp/claude`,
        secret: claudeSecret,
      },
      gate: (root) => gateFor(gateChecks, GATE.model, { workspaceRoot: root, fs: nativeProbe() }),
      userId: owner.userId,
      workspaceId: owner.workspaceId,
      handles: modeAHandles,
      observe: (m) => planLimits.observe(m),
      // HO1: the conversation's images go to Claude as image input.
      images: async (id) => {
        const got = await imageStore.get(id);
        return got ? { bytes: got.bytes, mime: got.record.mime } : null;
      },
    }),
  );
  // Claude Code as a model: offered while Claude Code is installed and verified.
  const offerClaudeModels = () =>
    claudeCode.service
      .status()
      .then((st) => syncClaudeCodeModels(registry, st))
      .catch((err: unknown) => log.warn({ err }, "Claude Code's models could not be offered"));
  void offerClaudeModels();
  // Signing in or out, installing, or any read of the status keeps the models and their billing current.
  claudeCode.service.onStatus((st) => syncClaudeCodeModels(registry, st));
  events.subscribe(Number.MAX_SAFE_INTEGER, (e) => {
    if (e.type === 'claude_code.changed' && (e.what === 'install' || e.what === 'auth'))
      void offerClaudeModels();
  });
  // Claude Code's "/" list for the latest folders, read once Core has settled,
  // so the first "/" in a Claude Code thread is already complete.
  const warmCommands = setTimeout(() => {
    if (claudeOff) return;
    void claudeLive
      .warmCommands()
      .catch((err: unknown) =>
        log.warn({ err: (err as Error).message }, "Claude Code's command lists were not read ahead"),
      );
  }, 45_000);
  warmCommands.unref();
  // Laptop sleep (system/wake.ts): on wake, runs, the Claude bridge and the health view pick up again.
  const wake = new WakeWatch();
  wake.onWake(async () => {
    void modelWatch.onWake();
    await worker.wake();
    await claudeCode.bridge
      .wake()
      .catch((err: unknown) =>
        log.warn({ err: (err as Error).message }, 'the Claude bridge did not come back after sleep'),
      );
    await supervisor.checkNow();
  });
  wake.start();
  modelWatch.start();

  const shutdown = async (signal: string) => {
    log.info({ signal }, 'shutting down');
    wake.stop();
    modelWatch.stop();
    signalLayer.stop();
    await signalLayer.flush().catch(() => undefined);
    supervisor.stop();
    await relay.stop();
    automations.stop();
    builtinSettings.stop();
    knowledgeSync.stop();
    licence.stop();
    await licenceClock.flush();
    proFeatures?.stop?.();
    telemetry.stop();
    await obs.stop();
    stopCompute();
    worker.stop();
    mirror?.stop();
    await labMcp?.close();
    repos.stop();
    cc5.stop();
    activity.stop();
    desktop.stop();
    turnQueue.stop();
    claudeLive.stop();
    acpLive.stop();
    hostGuard.stop();
    terminals.shutdown();
    localModels.stop();
    loadedModels.stop();
    chatImports.stop();
    claudeCode.stop();
    await mcp.stop();
    server.close();
    await database.close();
    await stopTracing();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  log.fatal({ err }, 'Core failed to start');
  process.exit(1);
});
