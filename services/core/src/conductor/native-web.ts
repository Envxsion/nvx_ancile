/**
 * ------------------------------------------------------------------
 *  Title    |  Native web search for a thread: the decision, the record, the sources
 *  Ref      |  NW1 · design note: native web search · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Decide, once per turn, whether the model's own provider
 *           |  may search the web for it (gateway/native-search.ts),
 *           |  show everything it searched (each search and page read
 *           |  as a step in the run), put the pages it cited into the
 *           |  answer's one numbered list of sources (web-sources.ts),
 *           |  and carry on with NVX Ancile's search when the model's
 *           |  own could not.
 *  How      |  `nativeWebPlanner` is the Gateway's `nativeWeb`. For a
 *           |  chat turn it reads the `web.search` setting for the
 *           |  thread (its own value, else its notebook's, else
 *           |  everywhere: Settings, Web search in answers: native,
 *           |  NVX Ancile's search, or off), asks whether the turn's
 *           |  model has a search of its own (it gets none otherwise),
 *           |  keeps a private scope out (the model chooses its
 *           |  queries later, so none can be shown before it leaves),
 *           |  and sends the real request, the tools and the domains
 *           |  offered, through the permission gate. The setting is
 *           |  the person's yes, so the call is `eased` (a gated ask
 *           |  needs nobody again); a forbid, a denying grant, the
 *           |  scope and every floor still say no, and a no leaves the
 *           |  turn on NVX Ancile's own search tools. The answer is
 *           |  kept per run, so a turn of several model rounds is
 *           |  decided once. `nativeWebEvents` turns the gateway's
 *           |  `server_tool` and `source` chunks into run events
 *           |  (tool.call, tool.result: the query and the pages
 *           |  returned, in the trace and the Activity list) and keeps
 *           |  the pages; a page the provider tied to the text gets its
 *           |  [n] marker right there. `webRoundEnd` runs when a model
 *           |  round ends: when the provider's search errored, hit its
 *           |  limit or found nothing, the rest of the run is left to
 *           |  NVX Ancile's search (a step says so) and, when nothing
 *           |  at all came back, one search of NVX Ancile's is made
 *           |  with the same words; at the end of the answer it closes
 *           |  the list (web-sources.ts).
 *  Note     |  Page text is data from a stranger: only a title and an
 *           |  address are shown, and only http and https addresses.
 *           |  The cost is already in the call's cost (the provider's
 *           |  searches are priced in the adapter). Both searches are
 *           |  never run on every question: the model's own search
 *           |  first, NVX Ancile's only when it could not, or when the
 *           |  model asks for it. The `ancile` setting never switches
 *           |  to the model's own search, and Off switches both off.
 *           |  TODO(phase-5): the person's place as `user_location` (it
 *           |  is a device value that never leaves the browser today).
 * ------------------------------------------------------------------
 */

import { resolveWebSearch } from '@nvx/contracts';
import { nativeSearchOf } from '../gateway/native-search';
import type { NativeWebPlanner, ServerToolsRequest, StreamChunk } from '../gateway/types';
import { logFor } from '../obs/logger';
import type { Gate } from '../permissions/gate';
import type { RunEventInput } from '../runs/events';
import { type PrefsReader, readWebDocs } from '../search/web-mode';
import {
  closeWebSources,
  foundPage,
  hostOf,
  markerAfter,
  newNativeRound,
  normaliseWebUrl,
  numberSource,
  type WebHost,
  webOf,
} from './web-sources';

const log = logFor('conductor.nativeweb');

/** Searches a turn may run on the provider's side; the provider's own limit for the tool. */
export const NATIVE_MAX_USES = 5;
const MAX_REMEMBERED_RUNS = 200;
const MAX_FOUND = 50;

export interface NativeWebHost {
  /** The permission gate, once main.ts has bound it; without it nothing searches by itself. */
  gate: Pick<Gate, 'check'> | undefined;
  /** Does this scope keep its data on this computer? Any doubt is a yes. */
  isPrivate(scope: { notebookId: string | null; threadId: string | null }): Promise<boolean>;
  preferences: PrefsReader;
  owner: { userId: string; workspaceId: string };
}

/** The Gateway's planner. `host` is read at each call, so a setting changed in Settings reaches the next turn. */
export function nativeWebPlanner(host: () => NativeWebHost): NativeWebPlanner {
  const decided = new Map<string, boolean>();
  const remember = (key: string, allowed: boolean) => {
    if (decided.size >= MAX_REMEMBERED_RUNS) decided.delete(decided.keys().next().value as string);
    decided.set(key, allowed);
  };
  return {
    fellBack(runKey) {
      remember(runKey, false);
    },
    async plan({ model, req, runId, traceId }) {
      const h = host();
      const notebookId = req.meta?.notebookId ?? null;
      const threadId = req.meta?.threadId ?? null;
      // 29 Nov: a call with no thread (a flow node) cannot read that thread's or notebook's Web search setting,
      // and cannot show or cite what it found, so it never gets the model's own search.
      if (!threadId) return undefined;
      const key = runId ?? traceId;
      const known = decided.get(key);
      // A run the model's own search already fell back from, or the gate already said no to, stays as it is.
      if (known === false) return undefined;
      // The thread's own value, else its notebook's, else everywhere. Only `native` lets the model search itself.
      // (A run already decided is not read again: the setting is read once per run.)
      if (known === undefined) {
        const { docs } = await readWebDocs(h.preferences, { threadId, notebookId });
        if (resolveWebSearch(docs).mode !== 'native') return undefined;
      }
      const support = nativeSearchOf(model);
      // A model with no search of its own gets none; Gemini 2.x cannot take Ancile's tools beside it.
      if (!support || (!support.mixesWithTools && req.tools?.length)) return undefined;
      // Any doubt is private: a private scope never searches by itself (its queries cannot be shown first).
      if (known === undefined && (!h.gate || (await h.isPrivate({ notebookId, threadId }).catch(() => true))))
        return undefined;
      const tools: ServerToolsRequest = {
        web: { search: true, fetch: support.tools.fetch !== null, maxUses: NATIVE_MAX_USES },
      };
      if (known) return tools;
      if (!h.gate) return undefined;
      const offered = [
        ...(tools.web.search ? [support.tools.search] : []),
        ...(tools.web.fetch && support.tools.fetch ? [support.tools.fetch] : []),
      ];
      const decision = await h.gate
        .check({
          userId: h.owner.userId,
          principal: 'agent:default',
          action: 'web.search',
          resource: 'web:search/native',
          toolTier: 'gated',
          destructive: false,
          scope: { threadId, notebookId, workspaceId: h.owner.workspaceId },
          runId,
          traceId,
          tool: 'web_search',
          args: { native: true, provider: support.provider, tools: offered, max_uses: NATIVE_MAX_USES },
          callId: `native-web-${key}`,
          eased: true,
        })
        .catch((err: unknown) => {
          log.warn({ err }, 'the permission check for native web search failed; it stays off for this turn');
          return null;
        });
      const allowed = decision?.outcome === 'allow';
      remember(key, allowed);
      return allowed ? tools : undefined;
    },
  };
}

/* ---- what the run shows ------------------------------------------------------------------------ */

const words = (pages: { title: string | null; url: string }[]): string =>
  pages
    .slice(0, 5)
    .map((p) => p.title ?? hostOf(p.url))
    .join('; ')
    .slice(0, 400);

/**
 * A server tool's chunk as run events (what was searched, what came back). A page is kept for the list; one the
 * provider tied to the text is numbered at once, and `write` is given its marker to put there.
 */
export function nativeWebEvents(
  c: StreamChunk,
  turn: WebHost,
  write?: (text: string) => void,
): RunEventInput[] {
  const w = webOf(turn);
  if (c.type === 'source') {
    if (!normaliseWebUrl(c.url)) return [];
    w.native.pages += 1;
    if (!c.cited) {
      if (w.found.length < MAX_FOUND) foundPage(turn, c);
      return [];
    }
    const s = numberSource(turn, { url: c.url, title: c.title, via: 'native', cited: true });
    const mark = s ? markerAfter(turn.parts, s.n) : '';
    if (mark) write?.(mark);
    return [];
  }
  if (c.type !== 'server_tool') return [];
  const call_id = `native-${c.callId}`;
  if (c.phase === 'start') {
    const what = c.query ?? c.url ?? '';
    w.native.asked[c.callId] = what;
    return [
      {
        type: 'tool.call',
        call_id,
        tool: c.tool,
        args_preview: {
          ...(c.query && { query: c.query }),
          ...(c.url && { url: c.url }),
          by: 'the model’s provider',
        },
        tier: 'gated',
        title: c.tool === 'web_fetch' ? `Reading ${what}` : `Searching the web for “${what}”`,
      },
    ];
  }
  if (c.tool === 'web_search') {
    if (c.error) w.native.failed.push({ query: w.native.asked[c.callId] ?? '', code: c.error });
    else {
      w.native.searches += 1;
      w.native.pages += c.pages.length;
    }
  }
  if (!c.error) for (const p of c.pages) if (w.found.length < MAX_FOUND) foundPage(turn, p);
  return [
    {
      type: 'tool.result',
      call_id,
      ok: !c.error,
      preview: c.error
        ? `The provider could not finish it (${c.error}).`
        : c.pages.length
          ? `${c.pages.length} page${c.pages.length === 1 ? '' : 's'}: ${words(c.pages)}`
          : 'No pages came back.',
    },
  ];
}

/* ---- the end of a round: carrying on, and closing the list ------------------------------------- */

/** What a model round's end needs of the turn: the list, and the queue a call can be added to. */
export interface RoundHost extends WebHost {
  queue: { callId: string; tool: string; args: unknown; seq: number }[];
  nextSeq: number;
  stepStarted?: Record<string, number> | undefined;
}

const whatHappened = (t: { code: string }, max: number): string =>
  t.code === 'max_uses_exceeded'
    ? `The model’s own search reached its limit of ${max} searches.`
    : t.code === 'empty'
      ? 'The model’s own search found nothing.'
      : `The model’s own search could not finish (${t.code}).`;

/**
 * A model round has ended. If the provider's own search errored, hit its limit or found nothing, the rest of the
 * run is left to NVX Ancile's search and one step says so; if nothing at all came back and the answer would end
 * here, NVX Ancile's search is made once with the words the model searched for (the call goes through the
 * permission gate like any other). When the answer is over, the list of sources is closed: `tail` is the line of
 * markers added to the end of the text, if any.
 */
export function webRoundEnd(
  cp: RoundHost,
  o: {
    runId: string;
    planner?: Pick<NativeWebPlanner, 'fellBack'> | null | undefined;
    /** The provider of the model that answered: Gemini's calls carry a signature a made-up call cannot. */
    provider?: string | undefined;
    maxUses?: number;
  },
): { events: RunEventInput[]; tail: string } {
  const events: RunEventInput[] = [];
  const w = cp.web;
  if (w) {
    const n = w.native;
    const trouble = n.failed.length
      ? n.failed
      : n.searches > 0 && n.pages === 0
        ? [{ query: Object.values(n.asked)[0] ?? '', code: 'empty' }]
        : [];
    const first = trouble[0];
    if (first && !w.fell) {
      w.fell = true;
      o.planner?.fellBack?.(o.runId);
      const id = `native-fallback-${cp.nextSeq}`;
      const what = `${whatHappened(first, o.maxUses ?? NATIVE_MAX_USES)} NVX Ancile’s search carries on.`;
      events.push(
        {
          type: 'tool.call',
          call_id: id,
          tool: 'web_search',
          args_preview: { by: 'NVX Ancile’s search' },
          tier: 'gated',
          title: what,
        },
        { type: 'tool.result', call_id: id, ok: true, preview: what },
      );
    }
    const query = first?.query.trim();
    if (first && query && n.pages === 0 && cp.queue.length === 0 && !w.carried && o.provider !== 'google') {
      w.carried = true;
      const callId = `ancile-web-${cp.nextSeq}`;
      const args = { query };
      cp.parts.push({ type: 'tool_call', call_id: callId, tool: 'web_search', args });
      cp.queue.push({ callId, tool: 'web_search', args, seq: cp.nextSeq++ });
      cp.stepStarted = { ...cp.stepStarted, [callId]: Date.now() };
      events.push({
        type: 'tool.call',
        call_id: callId,
        tool: 'web_search',
        args_preview: args,
        tier: 'gated',
        title: `Searching the web for “${query}” with NVX Ancile’s search`,
      });
    }
    w.native = newNativeRound();
  }
  return { events, tail: cp.queue.length === 0 ? closeWebSources(cp) : '' };
}
