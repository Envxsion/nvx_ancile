/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the sources that ask Core
 *  Ref      |  K2a · K2a §1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Words inside messages, bookmarks, tagged threads,
 *           |  passages in sources (Knowledge, with where each came
 *           |  from), notes, memory, runs, activity, approvals waiting
 *           |  and answered, automations, engines, flows, tags, and
 *           |  today's cost: each a provider with its own deadline and
 *           |  budget, so one slow answer never holds the bar up.
 *  How      |  Lists Core already serves are fetched through the query
 *           |  cache (30 s), so typing does not ask again, and matched
 *           |  here with Keystone's matcher before the budget cuts
 *           |  them. Searches Core does itself (messages, memory,
 *           |  passages) are asked once per query. Nothing here calls
 *           |  a model. In a private notebook the passage search names
 *           |  that notebook, so Core keeps it on this computer, and
 *           |  the web is never asked.
 *  Note     |  Deadlines: PROVIDER_LIST in the spec and the report.
 *           |  The web asks WB2's layer with its free engines only,
 *           |  so typing in the bar never starts a paid search.
 * ------------------------------------------------------------------
 */

import type {
  ActivityResponse,
  ApprovalAuditRecord,
  EngineInfo,
  Note,
  RunLedgerRow,
  SearchResponse,
  ThreadSearchHit,
  UsageReport,
  WebSearchReply,
  ThreadSummary as WireThreadSummary,
} from '@nvx/contracts';
import { openActivity } from '../activity/api';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { settingsAt } from '../lib/settingsAt';
import { useUi } from '../state/ui';
import { learnedProvider } from './learned';
import { match } from './match';
import { noteActionsProvider, noteFindProvider } from './noteActions';
import type { KItem, Provider, ProviderCtx } from './types';

/** How long a list fetched from Core is reused while typing. */
const LIST_STALE_MS = 30_000;

const cached = <T>(key: readonly unknown[], fn: () => Promise<T>): Promise<T> =>
  queryClient.fetchQuery({ queryKey: ['keystone', ...key], queryFn: fn, staleTime: LIST_STALE_MS });

/** The items that match, best first. */
export function matching(query: string, items: readonly KItem[]): KItem[] {
  return items
    .map((item) => ({ item, s: match(query, { title: item.title, words: item.words }).score }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.item);
}

const enc = encodeURIComponent;
const ALL = ['all'] as const;

/* ---- searches Core runs ------------------------------------------------------ */

export const messagesProvider: Provider = {
  id: 'messages',
  label: 'Messages',
  section: 'messages',
  scopes: ALL,
  quietMs: 180,
  deadlineMs: 1500,
  budget: 8,
  minChars: 3,
  core: true,
  search: async (q, ctx) => {
    const r = await api.get<{ items: ThreadSearchHit[] }>(
      `/threads/search?q=${enc(q.trim())}&limit=24${ctx.messageFilter ?? ''}`,
    );
    return r.items.map((h, i) => ({
      key: `message ${h.message_id} ${h.thread_id}`,
      section: 'messages',
      title: h.title,
      snippet: h.snippet,
      icon: 'quote',
      group: h.thread_id,
      learn: `thread:${h.thread_id}`,
      go: { to: '/t/$threadId', params: { threadId: h.thread_id }, hash: h.message_id },
      score: 1 - i / Math.max(1, r.items.length),
    }));
  },
};

export const bookmarksProvider: Provider = {
  id: 'bookmarks',
  label: 'Bookmarks',
  section: 'bookmarks',
  scopes: ALL,
  deadlineMs: 1200,
  budget: 6,
  core: true,
  search: async (q) => {
    const r = await api.get<{
      items: {
        id: string;
        thread_id: string;
        message_id: string;
        title: string;
        note: string | null;
        excerpt: string;
      }[];
    }>(`/bookmarks?q=${enc(q.trim())}`);
    return r.items.map((b, i) => ({
      key: `bookmark ${b.id}`,
      section: 'bookmarks',
      title: b.note ?? b.title,
      snippet: `${b.note ? `${b.title}. ` : ''}${b.excerpt}`,
      icon: 'bookmark',
      learn: `thread:${b.thread_id}`,
      go: { to: '/t/$threadId', params: { threadId: b.thread_id }, hash: b.message_id },
      score: 1 - i / Math.max(1, r.items.length),
    }));
  },
};

/** "#drift": every thread with that tag, past the loaded page (W2's `tag:` search). */
export const taggedProvider: Provider = {
  id: 'tagged',
  label: 'Tagged threads',
  section: 'threads',
  scopes: ['tags'],
  deadlineMs: 1200,
  budget: 30,
  minChars: 1,
  core: true,
  search: async (q) => {
    const tag = q.trim().replace(/^#/, '');
    if (!tag) return [];
    const r = await api.get<{ items: WireThreadSummary[] }>(`/threads?tag=${enc(tag)}&limit=30`);
    return r.items.map((t) => ({
      key: `thread ${t.id} tagged`,
      section: 'threads',
      title: t.title,
      meta: (t.tags ?? []).map((x) => `#${x}`).join(' '),
      icon: 'tag',
      learn: `thread:${t.id}`,
      notebookId: t.notebook_id ?? null,
      go: { to: '/t/$threadId', params: { threadId: t.id } },
      fixed: true,
    }));
  },
};

/** Every tag there is, with how many threads carry it. */
export const tagsProvider: Provider = {
  id: 'tags',
  label: 'Tags',
  section: 'tags',
  scopes: ['all', 'tags'],
  deadlineMs: 1000,
  budget: 8,
  minChars: 1,
  // `#` alone lists every tag.
  listsIn: ['tags'],
  core: true,
  search: async (q) => {
    const r = await cached(['tags'], () => api.get<{ items: { tag: string; count: number }[] }>('/tags'));
    const items: KItem[] = r.items.map((t) => ({
      key: `tag ${t.tag}`,
      section: 'tags',
      title: `#${t.tag}`,
      words: t.tag,
      meta: `${t.count} ${t.count === 1 ? 'thread' : 'threads'}`,
      icon: 'tag',
      run: () => useUi.getState().openPalette('all', `#${t.tag}`),
      stays: true,
    }));
    const term = q.trim().replace(/^#/, '');
    return term ? matching(term, items) : items;
  },
};

/** Passages in sources, from Knowledge, each with where it came from. */
export const passagesProvider: Provider = {
  id: 'passages',
  label: 'Sources',
  section: 'sources',
  scopes: ['all', 'files'],
  quietMs: 250,
  deadlineMs: 2000,
  budget: 6,
  minChars: 3,
  core: true,
  search: async (q, ctx) => {
    // Meaning search only when asked for files; the plain box searches words, which never leave.
    const r = await api.post<SearchResponse>('/search', {
      query: q.trim(),
      k: 8,
      mode: ctx.scope === 'files' ? 'hybrid' : 'text',
      rerank: false,
      ...(ctx.privateNotebook && ctx.notebookId ? { notebook_id: ctx.notebookId } : {}),
    });
    return r.hits.map((h, i) => ({
      key: `passage ${h.chunk_id}`,
      section: 'sources',
      title: h.source_title,
      snippet: h.text.length > 220 ? `${h.text.slice(0, 220)}…` : h.text,
      meta: [h.heading_path.join(' › '), h.page !== null ? `page ${h.page}` : ''].filter(Boolean).join(' · '),
      icon: 'sources',
      learn: `source:${h.source_id}`,
      run: () =>
        useUi.getState().openViewer({
          sourceId: h.source_id,
          start: h.char_start,
          end: h.char_end,
          ...(h.version !== null && h.version !== undefined ? { version: h.version } : {}),
        }),
      score: 1 - i / Math.max(1, r.hits.length),
    }));
  },
};

export const memoryProvider: Provider = {
  id: 'memory',
  label: 'Memory',
  section: 'memory',
  scopes: ['all'],
  quietMs: 180,
  deadlineMs: 1200,
  budget: 5,
  minChars: 3,
  core: true,
  search: async (q) => {
    const r = await api.get<{ items: { path: string; key: string; text: string; score: number }[] }>(
      `/memory/search?q=${enc(q.trim())}`,
    );
    return r.items.map((e, i) => ({
      key: `memory ${e.path}#${e.key}`,
      section: 'memory',
      title: e.text.length > 90 ? `${e.text.slice(0, 90)}…` : e.text,
      meta: e.path,
      icon: 'memory',
      learn: `memory:${e.path}`,
      go: settingsAt('knowledge', 'memory'),
      score: 1 - i / Math.max(1, r.items.length),
    }));
  },
};

/* ---- lists Core serves, matched here ------------------------------------------ */

/** The notebooks to look in: the one in view first, then the rest, at most `n`. */
const notebooksToRead = (ctx: ProviderCtx, n: number): string[] => {
  const ids = ctx.notebooks.map((x) => x.id);
  const first = ctx.notebookId && ids.includes(ctx.notebookId) ? [ctx.notebookId] : [];
  return [...first, ...ids.filter((id) => id !== ctx.notebookId)].slice(0, n);
};

export const notesProvider: Provider = {
  id: 'notes',
  label: 'Notes',
  section: 'notes',
  scopes: ['all', 'files'],
  deadlineMs: 1500,
  budget: 6,
  core: true,
  search: async (q, ctx) => {
    const lists = await Promise.all(
      notebooksToRead(ctx, 6).map((nb) =>
        cached(['notes', nb], () =>
          api.get<{ items: Note[] }>(`/notebooks/${enc(nb)}/notes`).then((r) => r.items),
        ).catch(() => [] as Note[]),
      ),
    );
    const title = (id: string) => ctx.notebooks.find((n) => n.id === id)?.title ?? '';
    return matching(
      q,
      lists.flat().map((n) => ({
        key: `note ${n.id}`,
        section: 'notes',
        title: n.title || 'Untitled note',
        words: n.content_md.slice(0, 400),
        meta: title(n.notebook_id),
        icon: 'note',
        notebookId: n.notebook_id,
        at: n.updated_at,
        learn: `note:${n.id}`,
        go: { to: '/n/$notebookId', params: { notebookId: n.notebook_id } },
        run: () => useUi.getState().openNote(n.id),
      })),
    );
  },
};

export const sourcesListProvider: Provider = {
  id: 'source-list',
  label: 'Sources',
  section: 'sources',
  scopes: ['all', 'files'],
  deadlineMs: 1500,
  budget: 6,
  core: true,
  search: async (q, ctx) => {
    const lists = await Promise.all(
      notebooksToRead(ctx, 6).map((nb) =>
        cached(['sources', nb], () =>
          api
            .get<{
              items: { id: string; title: string; kind: string; notebook_id: string; url?: string | null }[];
            }>(`/notebooks/${enc(nb)}/sources`)
            .then((r) => r.items),
        ).catch(() => []),
      ),
    );
    const title = (id: string) => ctx.notebooks.find((n) => n.id === id)?.title ?? '';
    return matching(
      q,
      lists.flat().map((s) => ({
        key: `source ${s.id}`,
        section: 'sources',
        title: s.title,
        words: `${s.kind} file source ${s.url ?? ''}`,
        meta: title(s.notebook_id),
        icon: s.kind === 'url' ? 'link' : 'file',
        notebookId: s.notebook_id,
        learn: `source:${s.id}`,
        run: () => useUi.getState().openViewer({ sourceId: s.id }),
      })),
    );
  },
};

const RUN_WORDS: Record<string, string> = {
  running: 'Running',
  queued: 'Queued',
  waiting: 'Waiting for you',
  interrupted: 'Interrupted',
  succeeded: 'Done',
  completed: 'Done',
  failed: 'Failed',
  cancelled: 'Stopped',
};

export const runsProvider: Provider = {
  id: 'runs',
  label: 'Runs',
  section: 'runs',
  scopes: ['all'],
  deadlineMs: 1500,
  budget: 5,
  minChars: 3,
  core: true,
  search: async (q, ctx) => {
    const rows = await cached(['runs'], () =>
      api.get<{ rows: RunLedgerRow[] }>('/runs?limit=60').then((r) => r.rows),
    );
    const nb = (id: string | null) => (id ? (ctx.notebooks.find((n) => n.id === id)?.title ?? '') : '');
    return matching(
      q,
      rows.map((r) => ({
        key: `run ${r.run_id}`,
        section: 'runs',
        title: `${r.kind.replace(/_/g, ' ')} run${r.models[0] ? ` on ${r.models[0]}` : ''}`,
        words: `run task ${r.status} ${RUN_WORDS[r.status] ?? ''} ${nb(r.notebook_id)} ${r.models.join(' ')}`,
        meta: [RUN_WORDS[r.status] ?? r.status, nb(r.notebook_id)].filter(Boolean).join(' · '),
        icon: 'pulse',
        notebookId: r.notebook_id,
        at: r.ended_at ?? r.started_at ?? r.queued_at,
        ...(r.thread_id
          ? { go: { to: '/t/$threadId', params: { threadId: r.thread_id } } }
          : { run: openActivity }),
      })),
    );
  },
};

export const activityProvider: Provider = {
  id: 'activity',
  label: 'Activity',
  section: 'activity',
  scopes: ['all'],
  deadlineMs: 1200,
  budget: 5,
  minChars: 3,
  core: true,
  search: async (q) => {
    const r = await cached(['activity'], () => api.get<ActivityResponse>('/activity'));
    return matching(
      q,
      r.items.map((a) => ({
        key: `activity ${a.id}`,
        section: 'activity',
        title: a.title,
        words: `${a.kind} ${a.state} ${a.thread_title ?? ''} ${a.detail ?? ''}`,
        meta: [a.state, a.thread_title ?? ''].filter(Boolean).join(' · '),
        icon: 'pulse',
        at: a.updated_at,
        ...(a.thread_id
          ? { go: { to: '/t/$threadId', params: { threadId: a.thread_id } } }
          : { run: openActivity }),
      })),
    );
  },
};

const DECISION_WORDS: Record<ApprovalAuditRecord['decision'], string> = {
  approved: 'Approved',
  denied: 'Declined',
  expired: 'Expired',
  cancelled: 'Withdrawn',
};

export const approvalsProvider: Provider = {
  id: 'approvals',
  label: 'Approvals',
  section: 'approvals',
  scopes: ['all'],
  deadlineMs: 1500,
  budget: 5,
  minChars: 3,
  core: true,
  search: async (q) => {
    const [waiting, records] = await Promise.all([
      cached(['approvals'], () =>
        api
          .get<{
            items: {
              id: string;
              tool: string;
              action: string;
              resource: string;
              thread_id?: string | null;
            }[];
          }>('/approvals')
          .then((r) => r.items),
      ),
      cached(['approval-records'], () =>
        api.get<{ items: ApprovalAuditRecord[] }>('/approvals/records?limit=100').then((r) => r.items),
      ).catch(() => [] as ApprovalAuditRecord[]),
    ]);
    const open: KItem[] = waiting.map((a) => ({
      key: `approval ${a.id}`,
      section: 'approvals',
      title: `${a.tool}: ${a.action}`,
      words: `approval waiting permission ${a.resource}`,
      meta: 'Waiting for you',
      icon: 'gate',
      run: () => useUi.getState().setApproval(true, a.id),
    }));
    const past: KItem[] = records.map((r) => ({
      key: `approval-record ${r.id}`,
      section: 'approvals',
      title: `${r.tool}: ${r.action}`,
      words: `approval permission history ${r.resource} ${DECISION_WORDS[r.decision]}`,
      meta: DECISION_WORDS[r.decision],
      icon: 'gate',
      go: settingsAt('health', 'approvalsLog', { tab: 'approvals' }),
    }));
    return matching(q, [...open, ...past]);
  },
};

export const automationsProvider: Provider = {
  id: 'automations',
  label: 'Automations',
  section: 'automations',
  scopes: ['all'],
  deadlineMs: 1200,
  budget: 5,
  core: true,
  search: async (q) => {
    const items = await cached(['automations'], () =>
      api
        .get<{
          items: {
            id: string;
            title: string;
            description: string;
            enabled: boolean;
            schedule_words: string | null;
          }[];
        }>('/automations')
        .then((r) => r.items),
    );
    return matching(
      q,
      items.map((a) => ({
        key: `automation ${a.id}`,
        section: 'automations',
        title: a.title,
        words: `automation schedule ${a.description}`,
        meta: [a.enabled ? '' : 'Off', a.schedule_words ?? ''].filter(Boolean).join(' · '),
        icon: 'routine',
        go: settingsAt('extensions', 'automations'),
      })),
    );
  },
};

export const enginesProvider: Provider = {
  id: 'engines',
  label: 'Engines',
  section: 'engines',
  scopes: ['all', 'agents', 'models'],
  deadlineMs: 1200,
  budget: 4,
  minChars: 1,
  core: true,
  search: async (q) => {
    const items = await cached(['engines'], () =>
      api.get<{ items: EngineInfo[] }>('/engines').then((r) => r.items),
    );
    const list = items.map<KItem>((e) => ({
      key: `engine ${e.id}`,
      section: 'engines',
      title: e.display_name,
      words: 'engine agent coding',
      meta: e.available ? 'Ready' : (e.reason ?? 'Not ready'),
      icon: 'terminal',
      go: settingsAt('models', 'engines'),
    }));
    return q.trim() ? matching(q, list) : list;
  },
};

export const flowsProvider: Provider = {
  id: 'flows',
  label: 'Flows',
  section: 'flows',
  scopes: ['all'],
  deadlineMs: 1200,
  budget: 5,
  core: true,
  search: async (q) => {
    const flows = await cached(['flows'], () =>
      api
        .get<{ items: { id: string; name: string; description?: string | null }[] }>('/flows')
        .then((r) => r.items),
    );
    return matching(
      q,
      flows.map((f) => ({
        key: `flow ${f.id}`,
        section: 'flows',
        title: f.name,
        words: `flow routing ${f.description ?? ''}`,
        icon: 'flow',
        learn: `flow:${f.id}`,
        go: { to: '/flows/$flowId', params: { flowId: f.id } },
      })),
    );
  },
};

/* ---- the web: WB2's search layer ------------------------------------------------- */

/** The search layer's routes (packages/contracts/src/search.ts). */
export const WEB_ROUTE = '/search/query';
export const WEB_STATUS_ROUTE = '/search/engines';

let webState: 'unknown' | 'yes' | 'no' = 'unknown';

/** Ask once whether the search layer answers. Nothing typed is sent. */
export async function probeWeb(): Promise<boolean> {
  if (webState !== 'unknown') return webState === 'yes';
  try {
    await api.get(WEB_STATUS_ROUTE);
    webState = 'yes';
  } catch {
    webState = 'no';
  }
  return webState === 'yes';
}

export const webReady = (): boolean => webState === 'yes';
/** Tests and the gallery. */
export const setWebState = (s: 'unknown' | 'yes' | 'no') => {
  webState = s;
};

export const webProvider: Provider = {
  id: 'web',
  label: 'The web',
  section: 'web',
  scopes: ['web'],
  quietMs: 400,
  deadlineMs: 6500,
  budget: 8,
  minChars: 3,
  core: true,
  search: async (q, ctx) => {
    // A private notebook never searches the web. Free engines only (no model search, no paid engine), no pages read.
    if (ctx.privateNotebook || !webReady()) return [];
    const r = await api.post<WebSearchReply>(WEB_ROUTE, {
      query: q.trim(),
      max_results: 8,
      deadline_ms: 6000,
      fallback: false,
      notebook_id: ctx.notebookId,
    });
    const hits = r.results ?? [];
    return hits.map((h, i) => ({
      key: `web ${h.url}`,
      section: 'web',
      title: h.title,
      ...(h.snippet ? { snippet: h.snippet } : {}),
      meta: h.site || new URL(h.url).hostname,
      icon: 'globe',
      run: () => window.open(h.url, '_blank', 'noopener,noreferrer'),
      score: 1 - i / Math.max(1, hits.length),
    }));
  },
};

/* ---- cost and usage ($) ---------------------------------------------------------- */

const money = (usd: number) => (usd > 0 && usd < 0.01 ? 'under $0.01' : `$${usd.toFixed(2)}`);
const RANGE_WORDS = { day: 'Today', week: 'This week', month: 'This month' } as const;

/** "$": what was spent today, this week and this month, and by which model this month. Recorded figures only. */
export const usageProvider: Provider = {
  id: 'usage',
  label: 'Usage',
  section: 'usage',
  scopes: ['cost'],
  deadlineMs: 1500,
  budget: 10,
  // `$` alone shows today, this week and this month.
  listsIn: ['cost'],
  core: true,
  search: async (q) => {
    const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    const ranges = (['day', 'week', 'month'] as const).map((range) =>
      cached(['usage', range], () => api.get<UsageReport>(`/usage?range=${range}&tz=${zone}`)).then((r) => ({
        range,
        r,
      })),
    );
    const all = await Promise.all(ranges);
    const open = settingsAt('models', 'planLimits');
    const totals: KItem[] = all.map(({ range, r }) => ({
      key: `usage ${range}`,
      section: 'usage',
      title: `${RANGE_WORDS[range]}: ${money(r.totals.cost_usd)}`,
      words: `spend cost usage ${range} ${RANGE_WORDS[range]} total`,
      meta: `${r.totals.answers} ${r.totals.answers === 1 ? 'answer' : 'answers'} · ${(r.totals.input_tokens + r.totals.output_tokens).toLocaleString('en-GB')} tokens`,
      icon: 'value',
      go: open,
      fixed: !q.trim(),
    }));
    const month = all.find((x) => x.range === 'month')?.r;
    const byModel: KItem[] = (month?.by_model ?? [])
      .filter((m) => m.model_id)
      .map((m) => ({
        key: `usage model ${m.model_id}`,
        section: 'usage',
        title: `${m.model_id}: ${money(m.cost_usd)} this month`,
        words: `${m.model_id} model spend cost`,
        meta: `${m.answers} ${m.answers === 1 ? 'answer' : 'answers'}`,
        icon: 'model',
        go: open,
      }));
    return q.trim() ? matching(q, [...totals, ...byModel]) : totals;
  },
};

/** Every provider that asks Core, in the order they are started. */
export const CORE_PROVIDERS: readonly Provider[] = [
  usageProvider,
  messagesProvider,
  taggedProvider,
  tagsProvider,
  bookmarksProvider,
  passagesProvider,
  sourcesListProvider,
  notesProvider,
  memoryProvider,
  runsProvider,
  activityProvider,
  approvalsProvider,
  automationsProvider,
  enginesProvider,
  flowsProvider,
  webProvider,
  // IL1a: which model is best at this, for me (the signal layer's records).
  learnedProvider,
  // NK2b: capture, add to a note, and words inside notes (keystone/noteActions.ts).
  noteActionsProvider,
  noteFindProvider,
];
