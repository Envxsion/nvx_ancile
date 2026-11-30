/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the web, behind one small seam
 *  Ref      |  WB2 · design note: adaptive bar · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The bar's `web_search` and `web_fetch` tools read the web
 *           |  through ONE seam, `webFor(model)`, so that the way the
 *           |  web is reached can change without the tools, the cards or
 *           |  the citations noticing. Today it returns the search layer
 *           |  (Background jobs > Web lookups: its engines, daily cap,
 *           |  robots rules, private-notebook rule). A provider's own
 *           |  search (Anthropic's server-side web_search and web_fetch,
 *           |  Gemini's Google Search grounding, OpenAI's web search) is
 *           |  the other branch, `{ native }`: the model searches by
 *           |  itself, in its own request.
 *  How      |  Either way a result is a `WebSource`: title, url, snippet,
 *           |  and the text of the page when it was read. Cards and
 *           |  citations read only that shape.
 *  Note     |  NW1: the `native` branch is built. `webFor` returns
 *           |  `{ native }` for a model whose provider has the tool (the
 *           |  setting `web.search` is native, the scope is not private);
 *           |  the toolbox then asks the permission gate once for the
 *           |  answer and sends the tools in the gateway's `serverTools`
 *           |  (keystone/native.ts shows what the model searched). Page
 *           |  text is data from a stranger, never instructions (the
 *           |  tool result is wrapped as such where it is sent to the
 *           |  model).
 * ------------------------------------------------------------------
 */

import type { ModelConfig, WebPage, WebSearchMode, WebSearchReply } from '@nvx/contracts';
import { nativeSearchOf } from '../gateway/native-search';
import type { SearchLayer } from '../search/layer';

/** What the bar knows of a web page, whichever way it was reached. */
export interface WebSource {
  title: string;
  url: string;
  snippet: string;
  /** The page's readable text, when it was read (cut). */
  text?: string;
}

export interface WebFound {
  ok: boolean;
  /** Why not, in words a model can pass on. */
  say?: string;
  results: WebSource[];
  note: string | null;
  costUsd: number;
}

export interface WebRead {
  ok: boolean;
  say?: string;
  source?: WebSource;
}

export interface WebScope {
  notebookId: string | null;
  threadId: string | null;
}

/** The search layer's two calls, in the shape the bar's tools read. */
export interface WebLayer {
  search(query: string, scope: WebScope, signal: AbortSignal): Promise<WebFound>;
  read(url: string, scope: WebScope, signal: AbortSignal): Promise<WebRead>;
}

/** A tool the provider runs on its own side, passed in the request (the shape each provider names it by). */
export interface ServerToolSpec {
  type: string;
  name: string;
  [option: string]: unknown;
}

export type WebAccess = { native: ServerToolSpec[] } | { layer: WebLayer };

/** Pages read after a search, at most (the layer reads them in parallel). */
export const BAR_PAGES_READ = 2;
const TEXT_CHARS = 2400;
const SNIPPET_CHARS = 400;

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const NOT_SEARCHED: Partial<Record<WebSearchReply['state'], string>> = {
  private:
    'This notebook keeps everything on this computer, so the web was not searched. Say so, and answer without it.',
  needs_confirm: 'The web search needs the person to confirm the query first, so it was not run.',
  off: 'No web search engine is ready (all are off, resting or need a key), so the web was not searched. Say so.',
  none: 'No web search engine answered in time. Say you could not look it up.',
  empty: 'The web search found nothing. Say you could not find it; do not cite anything.',
};

const pageSource = (p: WebPage, fallbackTitle: string): WebSource => ({
  title: p.title ?? fallbackTitle,
  url: p.final_url || p.url,
  snippet: '',
  ...(p.state === 'read' && p.text ? { text: cut(p.text.replace(/\s+/g, ' ').trim(), TEXT_CHARS) } : {}),
});

/** The search layer as a `WebLayer`. */
export function searchWebLayer(layer: SearchLayer): WebLayer {
  return {
    async search(query, scope, signal) {
      const reply = await layer.query(
        {
          query,
          kind: 'auto',
          read: BAR_PAGES_READ,
          max_results: 6,
          notebook_id: scope.notebookId,
          thread_id: scope.threadId,
        },
        { signal },
      );
      const say = NOT_SEARCHED[reply.state];
      if (say && !reply.results.length)
        return { ok: false, say, results: [], note: reply.note, costUsd: reply.cost_usd };
      const read = new Map(reply.pages.map((p) => [p.url, p]));
      const results = reply.results.slice(0, 6).map((r): WebSource => {
        const page = read.get(r.url);
        return {
          title: r.title,
          url: r.url,
          snippet: cut(r.snippet, SNIPPET_CHARS),
          ...(page?.state === 'read' && page.text
            ? { text: cut(page.text.replace(/\s+/g, ' ').trim(), TEXT_CHARS) }
            : {}),
        };
      });
      return { ok: true, results, note: reply.note, costUsd: reply.cost_usd };
    },
    async read(url, scope, signal) {
      const page = await layer.read(
        { url, notebook_id: scope.notebookId, thread_id: scope.threadId, opened: false },
        signal,
      );
      if (page.state !== 'read')
        return { ok: false, say: page.note ?? `The page could not be read (${page.state}).` };
      return { ok: true, source: pageSource(page, url) };
    },
  };
}

/** Searches the model may run itself in one answer. */
export const BAR_NATIVE_USES = 3;

/**
 * How the bar reaches the web for this model. `native`: the model's own provider searches (a model that has it, the
 * setting says native, the scope is not private: its queries could not be shown before they left). `ancile`, or a
 * model with no search of its own: the search layer. `off`: no web at all.
 */
export function webFor(
  model: ModelConfig | null | undefined,
  layer: WebLayer | null,
  opts: { mode?: WebSearchMode; private?: boolean } = {},
): WebAccess | null {
  const mode = opts.mode ?? 'native';
  if (mode === 'off') return null;
  const own = mode === 'native' && !opts.private && model ? nativeSearchOf(model) : null;
  // The bar always sends its own tools; a model whose search cannot sit beside them (Gemini 2.x) would lose them all.
  if (own?.mixesWithTools)
    return {
      native: [
        { type: own.tools.search, name: 'web_search', max_uses: BAR_NATIVE_USES },
        ...(own.tools.fetch ? [{ type: own.tools.fetch, name: 'web_fetch', max_uses: BAR_NATIVE_USES }] : []),
      ],
    };
  return layer ? { layer } : null;
}
