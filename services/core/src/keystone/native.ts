/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the bar's own provider search, shown
 *  Ref      |  NW1 · design note: native web search · keystone/web.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When the bar's model searches the web by itself (the
 *           |  `native` branch of `webFor`), what it searched and read
 *           |  must show like any other step of the bar: a line per
 *           |  search, and the pages it returned as numbered sources.
 *  How      |  The gateway reports the provider's searches as
 *           |  `server_tool` chunks. Here each becomes a step line
 *           |  (running, then done or failed) and its pages become the
 *           |  answer's citations through the same `cite` the bar's own
 *           |  web search uses, so the cards and the "cited" count read
 *           |  one shape. Page text is never read here, only a title and
 *           |  an address.
 *  Note     |  The cost of the searches is already in the call's cost
 *           |  (gateway/native-search.ts); the loop adds it as it adds
 *           |  the tokens'.
 * ------------------------------------------------------------------
 */

import type { KeystoneAnswerEvent, KeystoneCitation } from '@nvx/contracts';
import type { StreamChunk } from '../gateway/types';
import type { AgentOut } from './loop';
import type { BarCtx } from './toolbox';

const asked = new WeakMap<AgentOut, Map<string, string>>();

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const host = (u: string): string => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
};

export function nativeBarEvents(c: StreamChunk, ctx: BarCtx, out: AgentOut): KeystoneAnswerEvent[] {
  if (c.type !== 'server_tool') return [];
  const id = `native-${c.callId}`;
  const names = asked.get(out) ?? new Map<string, string>();
  asked.set(out, names);
  if (c.phase === 'start') {
    const what = c.query ?? c.url ?? '';
    names.set(c.callId, what);
    return [
      {
        type: 'step',
        id,
        tool: c.tool,
        label: c.tool === 'web_fetch' ? `Reading ${cut(what, 70)}` : `Searching the web: ${cut(what, 70)}`,
        state: 'running',
      },
    ];
  }
  const what = names.get(c.callId) ?? '';
  const label = c.tool === 'web_fetch' ? `Read ${cut(what, 70)}` : `Searched the web: ${cut(what, 70)}`;
  if (c.error) {
    out.steps.push({
      callId: c.callId,
      tool: c.tool,
      args: { query: what },
      ok: false,
      result: { error: c.error },
    });
    return [{ type: 'step', id, tool: c.tool, label, state: 'failed' }];
  }
  const cites: KeystoneCitation[] = [];
  for (const p of c.pages) {
    ctx.urls.add(p.url);
    const made = ctx.cite({
      kind: 'web',
      title: p.title || host(p.url),
      snippet: '',
      notebook_id: null,
      url: p.url,
    });
    if (made) cites.push(made);
  }
  out.steps.push({
    callId: c.callId,
    tool: c.tool,
    args: { query: what },
    ok: true,
    result: { pages: c.pages.map((p) => ({ title: p.title, url: p.url })) },
  });
  out.outside = true;
  out.citations.push(...cites);
  return [
    {
      type: 'step',
      id,
      tool: c.tool,
      label,
      state: 'done',
      ...(cites.length && { sources: cites.map((x) => ({ title: x.title, url: x.url ?? null, n: x.n })) }),
    },
    ...(cites.length ? [{ type: 'citations' as const, add: cites }] : []),
  ];
}
