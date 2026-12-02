/**
 * ------------------------------------------------------------------
 *  Title    |  The window stream
 *  Ref      |  DESIGN.md §4.1 (/events) · docs/events.md · IB1 (part a)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One live stream per window for everything that is not
 *           |  a single run: approvals waiting anywhere, threads that
 *           |  started or finished answering, health, the background
 *           |  re-embed, automations, compute, the desktop app, the
 *           |  licence, and notifications from any service. Nothing
 *           |  here asks Core on a timer: a message says that
 *           |  something changed and the screen that shows it asks
 *           |  again.
 *  How      |  BINDINGS is the table: for each topic on the bus, the
 *           |  query keys its message makes stale, and anything else it
 *           |  does (a toast, a chime, a store). A topic missing from
 *           |  the table does not compile. The window asks Core for the
 *           |  topics that have a binding, tells it when the window is
 *           |  hidden (Core then sends the latest state per key and
 *           |  nothing ephemeral) and, while a screen is open that
 *           |  needs a topic of its own (useStreamTopics), asks for that
 *           |  one too. Core opens the stream with a hello frame that
 *           |  carries its boot id: after a restart, or a stretch Core
 *           |  no longer holds, the window re-runs what it shows.
 *  Note     |  Topics whose messages are not replayed (ephemeral ones)
 *           |  name the queries to re-run on every reconnect (resync).
 *           |  The last seq survives reconnects (lib/sse.ts).
 * ------------------------------------------------------------------
 */

import {
  BusEnvelope,
  type GlobalKind,
  type PayloadOf,
  type TopicName,
  WindowHello,
  WindowLagged,
} from '@nvx/contracts/bus';
import { GlobalEvent } from '@nvx/contracts/events';
import { PAIR_ASK_NOTICE_PREFIX } from '@nvx/contracts/session';
import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { onActivityChanged } from '../activity/api';
import { artifactKeys } from '../artifacts/store';
import { onReviewerStatus } from '../auto/store';
import { onClaudeCodeChanged } from '../claudecode/api';
import { computeKeys } from '../compute/data';
import { desktopKeys } from '../desktop/api';
import { webNotifyEvent } from '../desktop/webNotify';
import { FABRIC_KEY } from '../fabric/api';
import { fleetKeys } from '../fleet/api';
import { onInterpreterRequested } from '../interpreter/host';
import { mailKeys } from '../mail/api';
import { onMemoryNote, onMemoryProposal, onMemoryUnchanged, refreshMemory } from '../memory/api';
import { refreshModels } from '../models/watch';
import { decisionChime } from '../notify/chime';
import { AUTOMATIONS_KEY } from '../ops/builtins';
import { onMcpServerChanged, onMcpToolsChanged } from '../ops/mcp';
import { pairingKeys } from '../pairing/api';
import { feedFromCore } from '../runtime/signalFeed';
import { COMING_UP_KEY } from '../schedule/keys';
import { SCOPE_KEYS } from '../scopes/api';
import { addChangeNote } from '../settings/changeNotes';
import { onSettingChanged } from '../settings/sync';
import { onEmbedEvent } from '../sources/embedder';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { useBusyStore } from '../thread/busy-store';
import { useMemoryTray } from '../thread/MemoryTray';
import { USAGE_KEYS } from '../usage/api';
import { api } from './api';
import { branchKeys, useSuggestions } from './branching';
import { useConnection } from './connection';
import { keys } from './data';
import { refreshHistory } from './historyRefresh';
import { onProjectFolderChanged } from './projectFolder';
import { queryClient } from './query';
import {
  CREDIT_KEY,
  OPS_HEALTH_KEY,
  OPS_LICENCE_KEY,
  OPS_TRACES_KEY,
  PRO_DATA_KEY,
  UPDATE_OFFER_KEY,
} from './screenKeys';
import { openStream } from './sse';
import { refreshRecentlyDeleted } from './trash';
import type { SourceView } from './types';
import { announceReplaced, refreshVersions } from './versions';

/* ---- the table ---------------------------------------------------------------- */

/** What a binding is handed: the flat event for a GlobalEvent topic (as screens have always had it), else the payload. */
type Arg<N extends TopicName> = N extends GlobalKind ? Extract<GlobalEvent, { type: N }> : PayloadOf<N>;
type Keys = readonly (readonly unknown[])[];

export interface StreamContext {
  navigate: (to: string) => void;
}

interface Binding<N extends TopicName> {
  /** The queries this message makes stale: each is invalidated, and refetched if a screen is showing it. */
  stale?: (e: Arg<N>) => Keys;
  /** Anything else it does: a toast, a chime, a store. */
  run?: (e: Arg<N>, ctx: StreamContext) => void;
  /** Queries to re-run when the stream reconnects, for a topic whose messages Core does not replay. */
  resync?: Keys;
  /** Asked for only while a screen needs it (useStreamTopics); every other topic is asked for from the start. */
  onDemand?: true;
}

/** Terminal run states: the moment usage, credit and traces have something new. */
const SETTLED = new Set(['succeeded', 'failed', 'cancelled']);

const onSourceReplaced = (e: Extract<GlobalEvent, { type: 'source.version.replaced' }>) => {
  // SR2: answers read the new version now. Refresh the lists, the versions and the cited passages.
  const title = queryClient
    .getQueriesData<SourceView[]>({ queryKey: ['sources'] })
    .flatMap(([, list]) => list ?? [])
    .find((s) => s.id === e.source_id)?.title;
  announceReplaced(title ?? 'The source', e);
  refreshVersions(e.source_id);
  void queryClient.invalidateQueries({ queryKey: keys.sourceContent(e.source_id) });
  void queryClient.invalidateQueries({ queryKey: ['source-diff', e.source_id] });
  void queryClient.invalidateQueries({ queryKey: ['citations'] });
};

const onSourceProgress = (e: Extract<GlobalEvent, { type: 'source.progress' }>) => {
  // Move the bar now; refetch the lists when a source settles.
  const settled = e.status === 'ready' || e.status === 'failed';
  // SR2: a replacement being read says "is now version N" when it is done, not "is ready".
  const wasReplacing = queryClient
    .getQueriesData<SourceView[]>({ queryKey: ['sources'] })
    .some(([, list]) => list?.some((s) => s.id === e.source_id && s.replacing));
  for (const [key, list] of queryClient.getQueriesData<SourceView[]>({ queryKey: ['sources'] })) {
    if (!list?.some((s) => s.id === e.source_id)) continue;
    queryClient.setQueryData<SourceView[]>(
      key,
      list.map((s) =>
        s.id === e.source_id
          ? {
              ...s,
              status: e.status as SourceView['status'],
              detail: e.message || s.detail,
              progress: e.total ? Math.min(1, (e.done ?? 0) / e.total) : null,
            }
          : s,
      ),
    );
  }
  if (!settled) return;
  const title = queryClient
    .getQueriesData<SourceView[]>({ queryKey: ['sources'] })
    .flatMap(([, list]) => list ?? [])
    .find((s) => s.id === e.source_id)?.title;
  if (title && !(wasReplacing && e.status === 'ready'))
    notify({
      id: `src-${e.source_id}-${e.status}`,
      category: 'sources',
      level: e.status === 'ready' ? 'success' : 'error',
      title: e.status === 'ready' ? `${title} is ready` : `${title} could not be read`,
      ...(e.status === 'failed' && e.message && { body: e.message }),
    });
  void queryClient.invalidateQueries({ queryKey: ['sources'] });
  void queryClient.invalidateQueries({ queryKey: keys.notebooks });
  // A source read again may have changed under answers that cited it.
  void queryClient.invalidateQueries({ queryKey: ['citations'] });
  void queryClient.invalidateQueries({ queryKey: ['notebook-languages'] });
};

/**
 * Every topic on the bus, and what this window does with it. Adding a topic to the registry
 * (packages/contracts/src/bus.ts) fails to compile here until it has a line.
 */
export const BINDINGS: { [N in TopicName]: Binding<N> } = {
  notification: {
    // A browser asked to be paired: the question a connected window asks reads the waiting list again now.
    stale: (e) => (e.id.startsWith(PAIR_ASK_NOTICE_PREFIX) ? [pairingKeys.asks] : []),
    run: (e, ctx) =>
      notify({
        id: e.id,
        level: e.level,
        title: e.title,
        ...(e.body !== undefined && { body: e.body }),
        ...(e.category && { category: e.category }),
        ...(e.action && {
          action: { label: e.action.label, run: () => ctx.navigate(e.action?.href ?? '/') },
        }),
      }),
  },
  'run.updated': {
    stale: (e) => [
      keys.threads,
      ...(e.thread_id
        ? [branchKeys.tree(e.thread_id), branchKeys.budget(e.thread_id), artifactKeys.thread(e.thread_id)]
        : []),
      // A run that ended has spent something and left a trace: the totals, the credit and the traces list.
      ...(SETTLED.has(e.status)
        ? [
            [...USAGE_KEYS.all, 'report'],
            [...USAGE_KEYS.all, 'cache'],
            CREDIT_KEY,
            OPS_TRACES_KEY,
            FABRIC_KEY,
            // PV2a: the plan cards' counts and queues (fabric/plans.ts PLANS_KEY, named here so this file stays small).
            ['plans'],
          ]
        : []),
    ],
    // A message waiting for another window's turn to end (thread/BusyNotice) sends when this thread's view says it has.
    run: (e) => {
      if (e.thread_id && useBusyStore.getState().byThread[e.thread_id]?.state === 'waiting')
        void queryClient.invalidateQueries({ queryKey: keys.thread(e.thread_id) });
    },
  },
  // The run's own log is its record; the agents board reads the ledger's move below, not this one.
  'run.state.changed': {},
  // Settings > Health > Activity > Runs asks again (RL1c), and so does the agents board (AB1): Needs you, Working and Done.
  'run.ledger.changed': { stale: () => [['runs'], fleetKeys.all] },
  // Stop everything was pressed: the status bar's popover asks again for what is left.
  'runs.stopped_all': { stale: () => [['stop-all']] },
  // HO2b: the thread's task state moved (a run wrote to it, a refresh landed, another window edited it).
  'task.state.changed': { stale: (e) => [['task-state', e.thread]] },
  // WB2a: a search source rested, came back, or its record moved: Settings › Search the web refreshes.
  'search.engine.rested': { stale: () => [['search', 'engines']] },
  'search.engine.back': { stale: () => [['search', 'engines']] },
  'search.reliability.changed': { stale: () => [['search', 'engines']] },
  // PV2a: a plan's allowance moved, or its engine signed out: the plan cards and the fabric's instrument read again.
  'plan.allowance.changed': { stale: () => [['plans'], FABRIC_KEY] },
  'plan.signed_out': { stale: () => [['plans'], FABRIC_KEY, ['engines', 'cards']] },
  // C2: a level on this computer moved: the status bar's guard segment and the Compute screen read again.
  'guard.changed': { stale: () => [['guard']] },
  // AB1b: an engine session went idle (its turn ended, the session stayed open) or closed: the board's Idle asks again.
  'fleet.session.changed': { stale: () => [fleetKeys.all] },
  // AM1: a message between threads was written, or was delivered or came back: the mail rows and counts ask again.
  'thread.mail.sent': { stale: () => [mailKeys.all] },
  'thread.mail.changed': { stale: () => [mailKeys.all] },
  'approval.requested': { stale: () => [keys.approvals, fleetKeys.all], run: () => decisionChime() },
  'approval.resolved': { stale: () => [keys.approvals, fleetKeys.all] },
  'source.progress': { run: onSourceProgress },
  'source.version.replaced': { run: onSourceReplaced },
  'embed.progress': {
    // Settings → Knowledge and memory → Meaning search is live from these; no polling.
    run: (e) => onEmbedEvent(e, queryClient),
    resync: [['embeddings']],
  },
  'embed.reindex.started': { run: (e) => onEmbedEvent(e, queryClient) },
  // IB1b: the meaning-search model was chosen (Core wrote it to the outbox); Settings asks again.
  'embed.config.changed': { stale: () => [['embeddings']] },
  'memory.proposal': {
    run: (e, ctx) => {
      onMemoryProposal(e, ctx.navigate);
      // Proposals (not auto-kept) wait under the flow answer that made them.
      if (!e.auto_applied && e.text)
        useMemoryTray.getState().add({
          id: e.proposal_id,
          text: e.text,
          target: e.target_path,
          at: Date.parse(e.at) || Date.now(),
          ...(e.run_id && { runId: e.run_id }),
        });
    },
  },
  // A person changed one entry (in this window or another): the files and entries move together.
  'memory.entry.edited': { run: () => void refreshMemory() },
  'memory.unchanged': { run: (e) => onMemoryUnchanged(e) },
  'memory.note': { run: (e) => onMemoryNote(e) },
  'node.operation': {},
  'health.changed': { stale: () => [['system-health'], OPS_HEALTH_KEY], resync: [['system-health']] },
  // One probe's answer: only the Health page asks for it, to draw its latency lines.
  'health.probed': { stale: () => [OPS_HEALTH_KEY], onDemand: true },
  'mcp.server_changed': { run: (e) => onMcpServerChanged(e, queryClient) },
  'mcp.tools_changed': { run: (e) => onMcpToolsChanged(e, queryClient) },
  'auto.reviewer': { run: (e) => onReviewerStatus(e, queryClient) },
  // FB1: the plan's report and the models both move the fabric's meters.
  'claude_code.changed': {
    run: (e) => {
      onClaudeCodeChanged(e, queryClient);
      void queryClient.invalidateQueries({ queryKey: FABRIC_KEY });
    },
  },
  'models.changed': {
    run: () => {
      refreshModels();
      void queryClient.invalidateQueries({ queryKey: FABRIC_KEY });
    },
  },
  // Something moved in or out of Recently deleted, here or in another window.
  'notebook.deleted': { run: () => refreshRecentlyDeleted() },
  'trash.restored': { run: () => refreshRecentlyDeleted() },
  'trash.purged': {
    run: (e) => {
      refreshRecentlyDeleted();
      // HI1: an object leaves with its history, and the changes list says so.
      const n = 'count' in e && typeof e.count === 'number' ? e.count : 0;
      const kind = 'kind' in e && typeof e.kind === 'string' ? e.kind : 'item';
      if (n > 0)
        addChangeNote(
          `purged-${kind}-${n}-${Math.floor(Date.now() / 60_000)}`,
          `${n} deleted ${kind}${n === 1 ? '' : 's'} removed for good, with ${n === 1 ? 'its' : 'their'} history.`,
        );
    },
  },
  'history.entry.added': { run: () => refreshHistory() },
  'history.purged': { run: () => refreshHistory() },
  // A notebook's project folder was set or removed, here or in another window.
  'project_folder.changed': { run: (e) => onProjectFolderChanged(e, queryClient) },
  'activity.changed': { run: (e) => onActivityChanged(e, queryClient), resync: [['activity']] },
  'repo.changed': {
    stale: (e) => [
      ['repos', e.repo_id],
      ['repos', 'linked'],
    ],
  },
  suggestion: {
    run: (e) => {
      if (e.kind === 'branch' && e.thread_id)
        useSuggestions.getState().offer({
          threadId: e.thread_id,
          messageId: e.ref,
          title: e.title ?? 'A new topic',
          message: e.message,
        });
    },
  },
  'interpreter.requested': { run: (e) => onInterpreterRequested(e) },
  // IB1: what these screens used to poll for.
  'automation.changed': { stale: () => [AUTOMATIONS_KEY, OPS_TRACES_KEY, COMING_UP_KEY] },
  'compute.changed': { stale: () => [computeKeys.all] },
  'desktop.changed': {
    stale: () => [desktopKeys.state, desktopKeys.offer, desktopKeys.channel, UPDATE_OFFER_KEY],
  },
  'license.changed': { stale: () => [['license'], OPS_LICENCE_KEY, PRO_DATA_KEY, UPDATE_OFFER_KEY] },
  'notebook.changed': { stale: () => [keys.notebooks, SCOPE_KEYS.all] },
  // ST1: a setting moved in another window, on another device, by an agent, or was undone.
  'setting.changed': { run: (e) => onSettingChanged(e) },
  // CA6a: the start of a request moved. Nothing live reads it (an empty binding is never asked for); Usage's
  // "Prompt cache" shows the count from the ledger. TODO(phase-5): a quiet line in the Why panel reads it.
  'cache.prefix_break': {},
};

/** Does a binding do anything? A topic with an empty one is not asked for. */
const listening = (b: Binding<TopicName>) => !!(b.stale || b.run || b.resync);

/** The topics every window asks for from the start. */
export const BASE_TOPICS: TopicName[] = (Object.keys(BINDINGS) as TopicName[]).filter(
  (t) => !BINDINGS[t].onDemand && listening(BINDINGS[t] as Binding<TopicName>),
);

/** The topics that are GlobalEvent kinds: the ones whose messages the screens take in their flat form. */
const FLAT_TOPICS = new Set<string>(
  GlobalEvent.options.map((o) => (o.shape.type as { value: string }).value),
);

/** The flat event a GlobalEvent topic's message stands for, checked against its schema; null for any other. */
function flatOf(m: Pick<BusEnvelope, 'topic' | 'seq' | 'at' | 'payload'>): GlobalEvent | null {
  const parsed = GlobalEvent.safeParse({
    ...(m.payload as Record<string, unknown>),
    type: m.topic,
    seq: m.seq,
    at: m.at,
  });
  return parsed.success ? parsed.data : null;
}

function apply<N extends TopicName>(name: N, arg: Arg<N>, ctx: StreamContext): void {
  const binding = BINDINGS[name] as Binding<N>;
  for (const key of binding.stale?.(arg) ?? []) void queryClient.invalidateQueries({ queryKey: key });
  binding.run?.(arg, ctx);
}

/** One message from Core: the table decides what it does. Exported so a test can feed the table directly. */
export function handleMessage(m: BusEnvelope, ctx: StreamContext): void {
  // The interface subscribes to what Core says (UR2): the matching UI signal, ids only.
  feedFromCore(m.topic, m.payload);
  if (!Object.hasOwn(BINDINGS, m.topic)) return;
  const name = m.topic as TopicName;
  const flat = flatOf(m);
  // A message of a kind the screens know that does not match its schema is skipped, as it always was.
  if (!flat && FLAT_TOPICS.has(name)) return;
  if (flat) webNotifyEvent(flat);
  apply(name, (flat ?? m.payload) as never, ctx);
}

/* ---- the connection ------------------------------------------------------------ */

interface Live {
  streamId: string | null;
  boot: string | null;
  /** How many times the stream has opened since this window started. */
  opened: number;
  hidden: boolean;
  /** Topics screens asked for on top of the base ones, with how many screens want each. */
  extra: Map<TopicName, number>;
}

const live: Live = { streamId: null, boot: null, opened: 0, hidden: false, extra: new Map() };

/** Reset between tests. */
export function resetWindowStream(): void {
  live.streamId = null;
  live.boot = null;
  live.opened = 0;
  live.hidden = false;
  live.extra.clear();
}

/** The topics this window wants now. */
export function wantedTopics(): TopicName[] {
  return [...new Set<TopicName>([...BASE_TOPICS, ...live.extra.keys()])];
}

const quietly = (p: Promise<unknown>) => p.catch(() => undefined);

/** Tell Core what this window wants; a stream that is not open yet picks it up when it opens. */
function sendTopics(): void {
  if (live.streamId)
    void quietly(api.post('/events/topics', { stream_id: live.streamId, topics: wantedTopics() }));
}

function sendVisibility(): void {
  if (live.streamId)
    void quietly(api.post('/events/visibility', { stream_id: live.streamId, hidden: live.hidden }));
}

/**
 * Ask for more topics while a screen needs them, and let them go when it does not. The stream is
 * told in flight; two screens asking for the same topic share it.
 */
export function useStreamTopics(topics: readonly TopicName[]): void {
  const wanted = topics.join(',');
  useEffect(() => {
    const mine = wanted ? (wanted.split(',') as TopicName[]) : [];
    for (const t of mine) live.extra.set(t, (live.extra.get(t) ?? 0) + 1);
    sendTopics();
    return () => {
      for (const t of mine) {
        const n = (live.extra.get(t) ?? 1) - 1;
        if (n <= 0) live.extra.delete(t);
        else live.extra.set(t, n);
      }
      sendTopics();
    };
  }, [wanted]);
}

function resync(): void {
  for (const name of wantedTopics())
    for (const key of (BINDINGS[name] as Binding<TopicName>).resync ?? [])
      void queryClient.invalidateQueries({ queryKey: key });
}

function onHello(hello: WindowHello): void {
  live.streamId = hello.stream_id;
  const again = live.opened > 0;
  live.opened += 1;
  live.boot = hello.boot;
  // Core restarted, or no longer holds what this window missed: ask again for everything on screen.
  if (hello.restart || hello.gap) void queryClient.invalidateQueries();
  else if (again) resync();
  // A screen may have asked for something, or the window been hidden, while the stream was opening.
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((t) => b.includes(t));
  if (!same(hello.topics, wantedTopics())) sendTopics();
  if (hello.hidden !== live.hidden) sendVisibility();
}

const isControl = (data: unknown) =>
  typeof data === 'object' && data !== null && typeof (data as { control?: unknown }).control === 'string';

/**
 * Open the window's stream. Returns the function that closes it. Used by useGlobalEvents; exported
 * for the tests, which give it a fake EventSource.
 */
export function startWindowStream(ctx: StreamContext): () => void {
  live.hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const onVisibility = () => {
    const hidden = document.visibilityState === 'hidden';
    if (hidden === live.hidden) return;
    live.hidden = hidden;
    sendVisibility();
    // Shown again: Core sends the latest state of what it held back, but nothing ephemeral was sent while
    // hidden, so the queries that follow those topics are asked again.
    if (!hidden) resync();
  };
  document.addEventListener('visibilitychange', onVisibility);

  const close = openStream({
    url: '/api/v1/events',
    schema: BusEnvelope,
    // Read afresh on every connection, so a reconnect carries the topics, the boot id and the hidden flag as they are now.
    query: () => ({
      topics: wantedTopics().join(','),
      ...(live.boot && { boot: live.boot }),
      ...(live.hidden && { hidden: '1' }),
    }),
    control: isControl,
    onControl: (data) => {
      const hello = WindowHello.safeParse(data);
      if (hello.success) return onHello(hello.data);
      if (WindowLagged.safeParse(data).success) void queryClient.invalidateQueries();
    },
    onState: (state, attempt) => {
      const connection = useConnection.getState();
      if (state === 'open') connection.ok();
      else if (state === 'retrying') {
        connection.fail();
        // The second failure in a row is when the banner says Core is not answering: the status dot says so too.
        if (attempt === 2) void queryClient.invalidateQueries({ queryKey: ['system-health'] });
      }
    },
    onEvent: (m) => handleMessage(m, ctx),
  });
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    close();
    live.streamId = null;
  };
}

export function useGlobalEvents(): void {
  const demo = useUi((s) => s.demo);
  const navigate = useNavigate();

  useEffect(() => {
    if (demo) return;
    return startWindowStream({ navigate: (to) => void navigate({ to }) });
  }, [demo, navigate]);
}
