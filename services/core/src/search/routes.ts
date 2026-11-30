/**
 * ------------------------------------------------------------------
 *  Title    |  /search: the search layer's routes
 *  Ref      |  WB2 §5 · docs/api.md (Search) · packages/contracts/src/
 *           |  search.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The person's own searches and page reads (the Cockpit,
 *           |  Keystone, extensions), the engines and their health for
 *           |  Settings, the settings themselves, and outcomes that
 *           |  teach the reliability counts.
 *  How      |  POST /search/query answers whole; /search/query/stream
 *           |  answers in lines of JSON (results as each engine
 *           |  answers, then each page, then the end). A private
 *           |  notebook is refused by the layer itself. PUT
 *           |  /search/settings changes where queries go (a proxy, a
 *           |  contact address), so it is the paired browser's alone
 *           |  (http/localAuth.ts).
 *  Note     |  A search the person runs is theirs, not a tool call;
 *           |  an agent's goes through web_search and the gate.
 * ------------------------------------------------------------------
 */

import {
  PutWebSearchSettings,
  type WebEngineList,
  WebOutcome,
  WebPageRequest,
  type WebSearchFrame,
  WebSearchQuery,
} from '@nvx/contracts';
import { Hono } from 'hono';
import { stream } from 'hono/streaming';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { ownerOf } from '../http/owner';
import type { SearchLayer } from './layer';
import type { SearchSettingsStore } from './settings';

export function searchRoutes(deps: { layer: SearchLayer; settings: SearchSettingsStore }) {
  const r = new Hono<AppEnv>();
  const { layer } = deps;

  r.post('/search/query', async (c) => {
    const q = await body(c, WebSearchQuery);
    return c.json(await layer.query(q, { signal: c.req.raw.signal }));
  });

  r.post('/search/query/stream', async (c) => {
    const q = await body(c, WebSearchQuery);
    c.header('content-type', 'application/x-ndjson');
    c.header('cache-control', 'no-store');
    return stream(c, async (out) => {
      const send = (f: WebSearchFrame) => out.write(`${JSON.stringify(f)}\n`);
      let chain: Promise<unknown> = Promise.resolve();
      const queue = (f: WebSearchFrame) => {
        chain = chain.then(() => send(f)).catch(() => undefined);
      };
      const reply = await layer.query(q, {
        signal: c.req.raw.signal,
        onResults: (rep) => queue({ type: 'results', reply: rep }),
        onPage: (page) => queue({ type: 'page', page }),
      });
      await chain;
      await send({ type: 'done', reply });
    });
  });

  r.post('/search/read', async (c) => {
    const req = await body(c, WebPageRequest);
    return c.json(await layer.read(req, c.req.raw.signal));
  });

  r.post('/search/outcome', async (c) => {
    await layer.outcome(await body(c, WebOutcome));
    return c.body(null, 204);
  });

  r.get('/search/engines', async (c) =>
    c.json({ items: await layer.engineList(), user_agent: layer.userAgent() } satisfies WebEngineList),
  );

  // The order the next general question asks, and which engine answered last (Settings › Search the web).
  r.get('/search/rotation', async (c) => c.json(await layer.rotationView()));

  r.get('/search/settings', async (c) => {
    await deps.settings.load();
    return c.json(deps.settings.view());
  });

  r.put('/search/settings', async (c) => {
    ownerOf(c, 'Search settings can only be changed by you, in NVX Ancile.');
    return c.json(await deps.settings.put(await body(c, PutWebSearchSettings)));
  });

  return r;
}
