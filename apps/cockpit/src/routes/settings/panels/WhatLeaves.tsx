/**
 * ------------------------------------------------------------------
 *  Title    |  What leaves this computer
 *  Ref      |  ST1 §5.7 (spec ST1) · docs/privacy.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A read-only, live summary of every route that sends
 *           |  data off this machine right now, each linking to its
 *           |  control. It is the settings form of the daily privacy
 *           |  receipt: it holds no control and changes nothing.
 *  How      |  It gathers what the Cockpit already reads (models,
 *           |  Claude Code, helper models, meaning search, fact-check
 *           |  search, tool servers, sync, memory backup, usage stats,
 *           |  the price list, updates, compute and the private
 *           |  notebook policy) with the query keys those screens use,
 *           |  so nothing is fetched twice, and hands the facts to the
 *           |  pure model in contracts (settings-leaves.ts). A read
 *           |  that has not arrived is left out and the panel says
 *           |  "Reading what is connected" once; one that failed is
 *           |  listed with Try again. In the sample workspace it makes
 *           |  no call. While a private notebook was the last one open,
 *           |  a route it stops says "Off in private notebooks" and why.
 *  Note     |  QU1: each row is one sentence (the state, then what
 *           |  goes out). What the route is sits behind the row (its
 *           |  hover title and a screen reader); the private-notebook
 *           |  note shows only while a private notebook is in play.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass } from '@nvx/aperture';
import type { DecisionStatus, FactcheckWebStatus, PrivacySettings } from '@nvx/contracts';
import {
  isOffMachineAddress,
  type LeaveFacts,
  type LiveRoute,
  liveRoutes,
  quietWords,
} from '@nvx/contracts/settings-leaves';
import { addressOf, entryById } from '@nvx/contracts/settings-registry';
import { type UseQueryResult, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { useClaudeCodeStatus } from '../../../claudecode/api';
import { useComputeStatus, useNodes } from '../../../compute/data';
import { useCredentials } from '../../../credentials/ApiKeys';
import { useUpdateChannel } from '../../../desktop/api';
import { useFree } from '../../../free/api';
import { api, OfflineError } from '../../../lib/api';
import { useModels } from '../../../lib/data';
import { PROVIDER_NAME } from '../../../lib/mappers';
import { isDesktop } from '../../../lib/runtime';
import { settingsAt } from '../../../lib/settingsAt';
import { useModelWatch } from '../../../models/watch';
import { useAutomations } from '../../../ops/builtins';
import { fetchMcpServers, MCP_SERVERS_KEY } from '../../../ops/mcp';
import { usePrivateMcp } from '../../../scopes/PrivateToolServers';
import { usePrivateOpen } from '../../../settings/privateOpen';
import { optionForKey, useEmbedConfig } from '../../../sources/embedder';
import { Icon } from '../../../ui/Icon';
import '../../../styles/leaves.css';
import { DemoOr } from './DemoOr';

/* ---- one read, as the panel needs it ------------------------------------------------------- */

type Outcome<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'waiting' }
  | { kind: 'failed'; what: string; error: unknown; retry: () => void };

const ok = <T,>(value: T): Outcome<T> => ({ kind: 'ok', value });

/** What a query has said so far. Data on screen counts even when a later refresh failed. */
function outcome<T, V>(
  q: Pick<UseQueryResult<T>, 'data' | 'isError' | 'error' | 'refetch'>,
  what: string,
  make: (data: T) => V,
): Outcome<V> {
  if (q.data !== undefined) return ok(make(q.data));
  if (q.isError) return { kind: 'failed', what, error: q.error, retry: () => void q.refetch() };
  return { kind: 'waiting' };
}

type Failed = Extract<Outcome<never>, { kind: 'failed' }>;

/** Two reads one route needs. If either failed, Try again asks for each that did. */
function both<A, B, V>(a: Outcome<A>, b: Outcome<B>, make: (a: A, b: B) => V): Outcome<V> {
  if (a.kind === 'ok' && b.kind === 'ok') return ok(make(a.value, b.value));
  const failed = [a, b].filter((o): o is Failed => o.kind === 'failed');
  const [first] = failed;
  if (!first) return { kind: 'waiting' };
  return {
    ...first,
    retry: () => {
      for (const f of failed) f.retry();
    },
  };
}

/** Providers that have a route of their own, so the cloud-models route leaves them out. */
const OWN_ROUTE = new Set<string>([PROVIDER_NAME.claude_code ?? '', PROVIDER_NAME.node ?? '']);

/* ---- the reads ------------------------------------------------------------------------------ */

/** Providers of models that are ready and send prompts off this computer. Claude Code and rented nodes have their own routes. */
function useCloudProviders(): Outcome<string[]> {
  return outcome(useModels({ all: true }), 'models', (models) => [
    ...new Set(
      models
        .filter((m) => m.status === 'ready' && m.local === false && !m.offline && !OWN_ROUTE.has(m.provider))
        .map((m) => m.provider),
    ),
  ]);
}

/** Claude Code installed and signed in, and whether its own telemetry switch is on. */
function useClaude(): Outcome<{ signedIn: boolean; telemetry: boolean }> {
  return outcome(useClaudeCodeStatus(), 'Claude Code', (s) => {
    const signedIn = s.installed && s.signed_in && !s.off_reason;
    return { signedIn, telemetry: signedIn && s.settings.claude_telemetry };
  });
}

/** The provider of each rented machine that is running. A machine on your network, and the sample node, are not rented. */
function useRentedNodes(): Outcome<string[]> {
  const status = useComputeStatus();
  const reachable = !!status.data?.configured && !!status.data.reachable;
  const nodes = useNodes(reachable);
  const s = outcome(status, 'compute nodes', (d) => d);
  if (s.kind !== 'ok') return s;
  if (!reachable) return ok([]);
  return outcome(nodes, 'compute nodes', (list) =>
    list
      .filter((n) => n.observed_state === 'running' && n.provider !== 'local' && n.provider !== 'fake')
      .map((n) => n.provider),
  );
}

function useHostedHelpers(): Outcome<string[]> {
  const q = useQuery({
    queryKey: ['decisions', 'status'],
    queryFn: () => api.get<DecisionStatus>('/decisions'),
    staleTime: 15_000,
  });
  return outcome(q, 'helper models', (d) =>
    d.routes.filter((r) => r.state === 'ready' && !r.runs_on_this_machine).map((r) => r.label),
  );
}

/** The meaning-search model, when it is not on this computer or your network. */
function useRemoteEmbedder(): Outcome<string | null> {
  return outcome(useEmbedConfig(), 'meaning search', (c) => {
    const option = optionForKey(c.model_id, c.options);
    return option && !option.local ? c.name : null;
  });
}

/** The web search a fact-check would use first, when one is ready. */
function useWebSearch(): Outcome<string | null> {
  const q = useQuery({
    queryKey: ['factcheck', 'web'],
    queryFn: () => api.get<FactcheckWebStatus>('/factcheck/web'),
    staleTime: 30_000,
  });
  return outcome(q, 'web search for fact-checks', (w) =>
    w.ready ? (w.routes.find((r) => r.id === w.via)?.label ?? w.via ?? 'On') : null,
  );
}

/** Enabled tool servers that are working and away from this computer and your network. */
function useRemoteMcp(): Outcome<string[]> {
  const q = useQuery({ queryKey: MCP_SERVERS_KEY, queryFn: fetchMcpServers, staleTime: 30_000 });
  return outcome(q, 'tool servers', (servers) =>
    servers
      .filter(
        (s) =>
          s.enabled &&
          s.transport !== 'stdio' &&
          s.status !== 'error' &&
          s.status !== 'disabled' &&
          isOffMachineAddress(s.url),
      )
      .map((s) => s.name),
  );
}

interface Licence {
  features?: { id: string; unlocked: boolean }[];
}
interface SyncStatus {
  enabled: boolean;
  read_only: boolean;
  needs_licence: boolean;
}

/** Sync is uploading: Pro unlocks it, it is set up, and the licence has not lapsed. Read only where Pro has it. */
function useSyncOn(): Outcome<boolean> {
  const licence = useQuery({
    queryKey: ['license', 'details'],
    queryFn: () => api.get<Licence>('/license/details'),
    staleTime: 30_000,
  });
  const unlocked = licence.data?.features?.some((f) => f.id === 'sync' && f.unlocked) ?? false;
  const status = useQuery({
    queryKey: ['pro', 'sync', 'status'],
    enabled: unlocked,
    queryFn: () => api.get<SyncStatus>('/pro/sync/status'),
    staleTime: 15_000,
  });
  const l = outcome(licence, 'sync', (d) => d);
  if (l.kind !== 'ok') return l;
  // A build or licence without sync has nothing to read, and is not syncing.
  if (!unlocked) return ok(false);
  return outcome(status, 'sync', (s) => s.enabled && !s.read_only && !s.needs_licence);
}

/** A memory remote is saved and the backup that pushes to it is on. */
function useMemoryBackupOn(): Outcome<boolean> {
  const creds = outcome(useCredentials(), 'memory backup', (list) =>
    list.find((c) => c.id === 'memory_remote'),
  );
  const jobs = outcome(useAutomations(), 'memory backup', (list) =>
    list.find((a) => a.id === 'memory_backup'),
  );
  return both(creds, jobs, (remote, job) => !!remote?.set && job?.enabled === true && !job.setup);
}

function useUsageStatsOn(): Outcome<boolean> {
  const q = useQuery({
    queryKey: ['telemetry'],
    queryFn: () => api.get<{ consent: string; endpoint: boolean }>('/telemetry'),
    staleTime: 60_000,
  });
  return outcome(q, 'usage stats', (t) => t.consent === 'granted' && t.endpoint);
}

function usePriceWatchOn(): Outcome<boolean> {
  return outcome(useModelWatch(), 'the price list check', (w) => w.openrouter_prices);
}

/** FR1: the free catalogue's daily check reads two public lists. */
function useFreeCheckOn(): Outcome<boolean> {
  return outcome(useFree(), 'the free models check', (r) => r.settings.check);
}

/** The desktop app's update channel. A browser tab checks for nothing, and asks nothing. */
function useUpdates(): Outcome<'stable' | 'beta' | null> {
  const q = useUpdateChannel();
  const out = outcome(q, 'update checks', (u) => u.channel);
  return isDesktop() ? out : ok(null);
}

/** What the person allowed in private notebooks. Read only while a private notebook is in play. */
function usePrivateAllows(privateOpen: boolean): Outcome<LeaveFacts['privateAllows']> {
  const q = useQuery({
    queryKey: ['privacy', 'policy'],
    enabled: privateOpen,
    queryFn: () => api.get<PrivacySettings>('/privacy/policy'),
    staleTime: 30_000,
  });
  const out = outcome(q, 'private notebook settings', (s) => ({
    decisions_off_machine: s.policy.decisions_off_machine.allowed_in_private,
    factcheck_web: s.policy.factcheck_web.allowed_in_private,
  }));
  return privateOpen ? out : ok(undefined);
}

/* ---- the whole picture ----------------------------------------------------------------------- */

interface Picture {
  routes: LiveRoute[];
  quiet: string;
  waiting: boolean;
  failed: { what: string; error: unknown; retry: () => void }[];
}

function usePicture(): Picture {
  const privateOpen = usePrivateOpen((s) => s.open);
  const cloud = useCloudProviders();
  const claude = useClaude();
  const rented = useRentedNodes();
  const helpers = useHostedHelpers();
  const embedder = useRemoteEmbedder();
  const web = useWebSearch();
  const mcp = useRemoteMcp();
  const sync = useSyncOn();
  const backup = useMemoryBackupOn();
  const stats = useUsageStatsOn();
  const price = usePriceWatchOn();
  const freeCheck = useFreeCheckOn();
  const updates = useUpdates();
  const allows = usePrivateAllows(privateOpen);
  // The tool servers the open private notebook allows. A read that fails only leaves them out of the note.
  const notebookId = usePrivateOpen((s) => s.notebookId);
  const allowedMcp = usePrivateMcp(notebookId, privateOpen).data;

  const all: Outcome<unknown>[] = [
    cloud,
    claude,
    rented,
    helpers,
    embedder,
    web,
    mcp,
    sync,
    backup,
    stats,
    price,
    freeCheck,
    updates,
    allows,
  ];
  const failed = new Map<string, Picture['failed'][number]>();
  for (const o of all) if (o.kind === 'failed' && !failed.has(o.what)) failed.set(o.what, o);

  // A private notebook's note is only said once the person's own switches are known: claiming a helper
  // is off there before the policy has arrived could be wrong.
  const known = allows.kind === 'ok' ? allows.value : undefined;
  const say = privateOpen && allows.kind === 'ok';
  const facts: LeaveFacts = {
    ...(say && {
      privateOpen: true,
      privateAllows: known ?? {},
      privateMcpAllowed: (allowedMcp?.servers ?? []).filter((s) => s.allowed).map((s) => s.name),
    }),
    ...(cloud.kind === 'ok' && { cloudProviders: cloud.value }),
    ...(claude.kind === 'ok' && {
      claudeCodeSignedIn: claude.value.signedIn,
      claudeTelemetryOn: claude.value.telemetry,
    }),
    ...(rented.kind === 'ok' && { rentedNodes: rented.value }),
    ...(helpers.kind === 'ok' && { hostedHelpers: helpers.value }),
    ...(embedder.kind === 'ok' && { remoteEmbedder: embedder.value }),
    ...(web.kind === 'ok' && { webSearch: web.value }),
    ...(mcp.kind === 'ok' && { remoteMcp: mcp.value }),
    ...(sync.kind === 'ok' && { syncOn: sync.value }),
    ...(backup.kind === 'ok' && { memoryBackupOn: backup.value }),
    ...(stats.kind === 'ok' && { usageStatsOn: stats.value }),
    ...(price.kind === 'ok' && { priceWatchOn: price.value }),
    ...(freeCheck.kind === 'ok' && { freeCheckOn: freeCheck.value }),
    ...(updates.kind === 'ok' && { updateChannel: updates.value }),
  };
  return {
    routes: liveRoutes(facts),
    quiet: quietWords(facts),
    waiting: all.some((o) => o.kind === 'waiting'),
    failed: [...failed.values()],
  };
}

/* ---- drawing it ------------------------------------------------------------------------------ */

function Change({ route, describedBy }: { route: LiveRoute; describedBy: string }) {
  const entry = entryById(route.row);
  if (!entry) return null;
  return (
    <Link
      {...settingsAt(entry.group, addressOf(entry))}
      className={buttonClass({ size: 'sm' })}
      aria-label={`Change ${route.label}`}
      aria-describedby={describedBy}
    >
      Change
    </Link>
  );
}

function Row({ route }: { route: LiveRoute }) {
  const note = route.inPrivate;
  const lineId = useId();
  return (
    <li className="setting" data-route={route.id} data-private={note ? (note.off ? 'off' : 'on') : undefined}>
      <div className="setting__words">
        <div className="setting__label">
          <span title={route.line}>{route.label}</span>
        </div>
        <p className="setting__desc">{route.words}</p>
        <span id={lineId} className="sr-only">
          {route.line}
        </span>
        {note ? (
          <p className="setting__note">
            <Icon name="lock" size={12} />
            <span>
              {note.off ? 'Off in private notebooks.' : 'Still on in private notebooks.'} {note.reason}
            </span>
          </p>
        ) : null}
      </div>
      <div className="setting__control">
        <Change route={route} describedBy={lineId} />
      </div>
    </li>
  );
}

function Failed({ what, retry }: { what: string; retry: () => void }) {
  return (
    <li className="setting" data-failed>
      <div className="setting__words">
        <div className="setting__label">
          <span>Could not read {what}</span>
        </div>
      </div>
      <div className="setting__control">
        <Button type="button" size="sm" onClick={retry}>
          Try again
        </Button>
      </div>
    </li>
  );
}

function Sample() {
  return <p className="mute st-leaves__status">Sample workspace: nothing is connected.</p>;
}

function Live() {
  const { routes, quiet, waiting, failed } = usePicture();
  const away = failed.length > 0 && failed.every((f) => f.error instanceof OfflineError);
  const empty = routes.length === 0 && !waiting && failed.length === 0;
  return (
    <div className="st-leaves">
      {waiting ? (
        <p className="mute st-leaves__status" role="status">
          Reading what is connected
        </p>
      ) : null}
      {empty ? (
        <div className="st-leaves__none">
          <p className="st-leaves__head">Nothing leaves this computer right now.</p>
          <p className="setting__desc">
            {quiet} A web search or a link you ask for still goes out when you ask.
          </p>
        </div>
      ) : null}
      {routes.length > 0 || failed.length > 0 ? (
        <ul className="st-rows st-leaves__list" aria-label="What leaves this computer">
          {routes.map((r) => (
            <Row key={r.id} route={r} />
          ))}
          {away ? (
            <li className="setting" data-failed>
              <div className="setting__words">
                <div className="setting__label">
                  <span>Could not read what is connected</span>
                </div>
                <p className="setting__desc">Ancile’s core is not answering.</p>
              </div>
              <div className="setting__control">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    for (const f of failed) f.retry();
                  }}
                >
                  Try again
                </Button>
              </div>
            </li>
          ) : (
            failed.map((f) => <Failed key={f.what} what={f.what} retry={f.retry} />)
          )}
        </ul>
      ) : null}
    </div>
  );
}

/** In the sample workspace nothing is read: the real panel is never drawn, so it makes no call. */
export function WhatLeaves() {
  return <DemoOr sample={Sample} real={Live} />;
}
