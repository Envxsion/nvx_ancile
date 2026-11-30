/**
 * ------------------------------------------------------------------
 *  Title    |  Engine routes and state
 *  Ref      |  docs/api.md (Engines over ACP) · EH1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The Cockpit's API for Settings › Models › Engines: the
 *           |  cards, a fresh check, the terms choice ("Use anyway"),
 *           |  the engine's own sign-in, and install at the pinned
 *           |  version. Also the Postgres store for the person's
 *           |  choices (core.engine_state).
 *  How      |  Behind the normal /api/v1 guard. Terms, install and
 *           |  sign-in are session-only routes (http/localAuth.ts
 *           |  SESSION_WRITES): a script with the install key cannot
 *           |  turn on an engine against its maker's terms. The check
 *           |  only looks again.
 * ------------------------------------------------------------------
 */

import {
  AcceptEngineTermsRequest,
  type EngineCard,
  type EngineCardList,
  type EngineSignInStatus,
  SetEngineKeyRequest,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import type { EngineRuntimes } from '../engines/runtime-fetch';
import { body } from '../http/body';
import type { AcpClientOptions } from './client';
import { engineErrors } from './errors';
import type { EngineRegistry, EngineStateStore } from './registry';
import { type SignInTerminal, signIn } from './signin';

// GH1d: main.ts hands the registry its saved keys through this (one import line, one dependency line).
export { engineKeySource } from './engine-key';

export class PgEngineState implements EngineStateStore {
  constructor(
    private readonly sql: Sql,
    private readonly workspaceId: string,
  ) {}

  async get(engineId: string) {
    const rows = await this.sql<
      {
        terms_accepted_at: Date | null;
        terms_words: string | null;
        stored_key: string | null;
        stored_keys: string[] | null;
      }[]
    >`
      select terms_accepted_at, terms_words, stored_key, stored_keys from core.engine_state
      where workspace_id = ${this.workspaceId} and engine_id = ${engineId}`;
    const r = rows[0];
    return r
      ? {
          terms_accepted_at: r.terms_accepted_at?.toISOString() ?? null,
          terms_words: r.terms_words,
          stored_key: r.stored_key,
          stored_keys: Array.isArray(r.stored_keys) ? r.stored_keys : [],
        }
      : null;
  }

  /** GH1f: which saved keys (credential ids, never values) the person chose, in order, for an engine with several providers. */
  async setKeys(engineId: string, keys: string[]) {
    await this.sql`
      insert into core.engine_state (workspace_id, engine_id, stored_keys)
      values (${this.workspaceId}, ${engineId}, ${this.sql.json(keys)})
      on conflict (workspace_id, engine_id)
      do update set stored_keys = excluded.stored_keys, updated_at = now()`;
  }

  /** GH1d: which saved key (a credential id, never a value) the person chose for this engine; null: none. */
  async setKey(engineId: string, key: string | null) {
    await this.sql`
      insert into core.engine_state (workspace_id, engine_id, stored_key)
      values (${this.workspaceId}, ${engineId}, ${key})
      on conflict (workspace_id, engine_id)
      do update set stored_key = excluded.stored_key, updated_at = now()`;
  }

  async acceptTerms(engineId: string, words: string | null) {
    await this.sql`
      insert into core.engine_state (workspace_id, engine_id, terms_accepted_at, terms_words)
      values (${this.workspaceId}, ${engineId}, now(), ${words})
      on conflict (workspace_id, engine_id)
      do update set terms_accepted_at = now(), terms_words = excluded.terms_words, updated_at = now()`;
  }

  async setInstalled(engineId: string, version: string) {
    await this.sql`
      insert into core.engine_state (workspace_id, engine_id, installed_by_ancile)
      values (${this.workspaceId}, ${engineId}, ${version})
      on conflict (workspace_id, engine_id)
      do update set installed_by_ancile = excluded.installed_by_ancile, updated_at = now()`;
  }
}

export function acpEngineRoutes(deps: {
  registry: () => EngineRegistry;
  /** A folder a sign-in can start in (an empty one). */
  scratchDir: () => Promise<string>;
  clientOptions?: AcpClientOptions;
  /** Told when the cards may have changed, so open windows look again. */
  changed?: () => void;
  /** EH1b: WS2's terminal, where a sign-in runs. Null: the sign-in is shown as a command. */
  terminal?: () => SignInTerminal | null;
  /** EH1f: runtimes an engine's SDK needs, fetched inside NVX Ancile (Copilot's). */
  runtimes?: EngineRuntimes;
}) {
  const r = new Hono<AppEnv>();

  r.get('/engines/cards', async (c) =>
    c.json({ items: await deps.registry().cards(false, { usage: true }) } satisfies EngineCardList),
  );

  r.post('/engines/:id/check', async (c) => {
    const reg = deps.registry();
    reg.definition(c.req.param('id'));
    reg.recheck();
    reg.resume(c.req.param('id'));
    return c.json({ items: await reg.cards(true, { usage: true }) } satisfies EngineCardList);
  });

  r.post('/engines/:id/terms', async (c) => {
    await body(c, AcceptEngineTermsRequest);
    const reg = deps.registry();
    await reg.acceptTerms(c.req.param('id'));
    deps.changed?.();
    return c.json({ items: await reg.cards(true, { usage: true }) } satisfies EngineCardList);
  });

  // GH1d: "Use my stored key for this tool". Session-only (localAuth SESSION_WRITES): a script with the install key
  // cannot point an engine at a saved key. The body names the key by its credential id, never a value.
  r.post('/engines/:id/key', async (c) => {
    const req = await body(c, SetEngineKeyRequest);
    const reg = deps.registry();
    // GH1f: `keys` is the list for an engine that uses several providers; `key` is the one-key form.
    if ('keys' in req) await reg.setStoredKeys(c.req.param('id'), req.keys);
    else await reg.setStoredKey(c.req.param('id'), req.key);
    deps.changed?.();
    return c.json({ items: await reg.cards(true, { usage: true }) } satisfies EngineCardList);
  });

  r.post('/engines/:id/sign-in', async (c) => {
    const reg = deps.registry();
    const out = await signIn(reg, c.req.param('id'), {
      cwd: await deps.scratchDir(),
      // EH1d: `?device=1`: a sign-in by code on another device (Core on a computer with no browser at hand).
      device: c.req.query('device') === '1',
      ...(deps.clientOptions && { clientOptions: deps.clientOptions }),
      terminal: deps.terminal?.() ?? null,
      ...(deps.changed && { changed: deps.changed }),
    });
    deps.changed?.();
    return c.json(out);
  });

  // EH1b: where a sign-in in the terminal stands (running, or how it ended), and the card after it.
  r.get('/engines/:id/sign-in', async (c) => {
    const reg = deps.registry();
    const id = c.req.param('id');
    reg.definition(id);
    const card = (await reg.cards(false, { usage: true })).find((x) => x.id === id) as EngineCard;
    return c.json({
      session: reg.signInSession(id) ?? reg.lastSignInSession(id),
      card,
    } satisfies EngineSignInStatus);
  });

  // EH1f: fetch the engine's runtime (it runs on in the background; the card shows the bytes so far and how it ended),
  // and remove it again. `?wait=1` answers when the fetch is over, with the error if it failed.
  r.post('/engines/:id/runtime', async (c) => {
    const reg = deps.registry();
    const id = c.req.param('id');
    reg.definition(id);
    if (!deps.runtimes?.has(id)) throw engineErrors.unknown(id);
    const done = deps.runtimes.fetch(id);
    if (c.req.query('wait') === '1') await done;
    else done.catch(() => undefined);
    deps.changed?.();
    return c.json({ items: await reg.cards(false, { usage: true }) } satisfies EngineCardList, 202);
  });

  r.delete('/engines/:id/runtime', async (c) => {
    const reg = deps.registry();
    const id = c.req.param('id');
    reg.definition(id);
    if (!deps.runtimes?.has(id)) throw engineErrors.unknown(id);
    await deps.runtimes.remove(id);
    deps.changed?.();
    return c.json({ items: await reg.cards(false, { usage: true }) } satisfies EngineCardList);
  });

  r.post('/engines/:id/install', async (c) => {
    const out = await deps.registry().install(c.req.param('id'));
    deps.changed?.();
    return c.json(out);
  });

  return r;
}
