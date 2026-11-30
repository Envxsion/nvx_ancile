/**
 * ------------------------------------------------------------------
 *  Title    |  Free catalogue routes
 *  Ref      |  FR1 · docs/api.md · docs/fragments/api/fr1-free-offers.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the Free models list shows and the four things a
 *           |  person can do there: check now, switch the daily check
 *           |  off, and say "I have looked" at a paused offer.
 *  How      |  Thin: bodies are parsed against contracts/free, the
 *           |  work is FreeCatalogue's. `?notebook=<id>` asks which
 *           |  offers that notebook may use (a private notebook keeps
 *           |  to this computer's models).
 * ------------------------------------------------------------------
 */
import { FreeCheckRequest, FreeLook, FreeSettings } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import type { FreeCatalogue } from './catalogue';

export interface FreeRouteDeps {
  catalogue: FreeCatalogue;
  /** Does this notebook keep to models on this computer? */
  keepsLocal?: (notebookId: string) => Promise<boolean>;
}

export function freeRoutes(deps: FreeRouteDeps): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  const { catalogue } = deps;

  r.get('/free/offers', async (c) => {
    const notebook = c.req.query('notebook');
    const priv = notebook && deps.keepsLocal ? await deps.keepsLocal(notebook) : null;
    return c.json(await catalogue.report(notebook ? { private: priv ?? true } : undefined));
  });

  r.post('/free/check', async (c) => {
    await body(c, FreeCheckRequest);
    await catalogue.checkNow(c.req.raw.signal);
    return c.json(await catalogue.report());
  });

  r.put('/free/settings', async (c) => {
    const req = await body(c, FreeSettings);
    await catalogue.setCheck(req.check);
    return c.json(await catalogue.report());
  });

  r.post('/free/look', async (c) => {
    const req = await body(c, FreeLook);
    return c.json(await catalogue.look(req.id));
  });

  return r;
}
