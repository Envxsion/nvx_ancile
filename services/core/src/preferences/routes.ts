/**
 * ------------------------------------------------------------------
 *  Title    |  Settings routes
 *  Ref      |  ST1 §9 (spec ST1) · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The registry, one document per scope, the list of
 *           |  changes with Undo, and Go back to how it was.
 *  How      |  Thin: everything goes to the SettingsService.
 *           |    GET  /settings/registry
 *           |    GET  /settings/changes?limit&before&author&setting
 *           |    POST /settings/changes/:id/undo
 *           |    POST /settings/restore          { at }
 *           |    GET  /settings/recovery          the notices (ST1c)
 *           |    GET  /settings/recovery/:scope/diff
 *           |    POST /settings/recovery/:scope/dismiss
 *           |    GET  /settings/:scope            ?device=
 *           |    PUT  /settings/:scope            { values, changes } or { set, author }
 *           |  The static paths are declared before /settings/:scope.
 *  Note     |  Restoring a whole copy is the paired browser's alone
 *           |  (SESSION_WRITES). Whether a privacy or safety row may be
 *           |  changed is decided per row inside the service, from the
 *           |  author and the session cookie: a script with the install
 *           |  key can set a normal row, never a risky one.
 * ------------------------------------------------------------------
 */

import { PutSettings, SettingsRestoreRequest } from '@nvx/contracts';
import type { Context } from 'hono';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { badRequest } from '../obs/errors';
import type { PrefsContext, SettingsService } from './service';

export function settingsRoutes(service: SettingsService) {
  const r = new Hono<AppEnv>();
  const ctx = (c: Context<AppEnv>): PrefsContext => ({
    cookie: c.get('presented')?.cookie === true,
    device: c.req.query('device'),
    owner: c.get('owner'),
  });

  r.get('/settings/registry', (c) => c.json(service.registry()));

  r.get('/settings/changes', async (c) => {
    const limit = c.req.query('limit');
    const n = limit === undefined ? undefined : Number(limit);
    if (n !== undefined && !Number.isFinite(n)) throw badRequest('limit must be a number');
    return c.json(
      await service.changes({
        limit: n,
        before: c.req.query('before'),
        author: c.req.query('author'),
        setting: c.req.query('setting'),
      }),
    );
  });

  r.post('/settings/changes/:id/undo', async (c) => c.json(await service.undo(c.req.param('id'), ctx(c))));

  r.post('/settings/restore', async (c) => {
    const req = await body(c, SettingsRestoreRequest);
    return c.json(await service.restore(req.at, ctx(c)));
  });

  r.get('/settings/recovery', async (c) => c.json(await service.recoveryStatus()));
  r.get('/settings/recovery/:scope/diff', async (c) =>
    c.json(await service.recoveryDiff(c.req.param('scope'))),
  );
  r.post('/settings/recovery/:scope/dismiss', async (c) => {
    await service.dismissRecovery(c.req.param('scope'));
    return c.json({ ok: true });
  });

  r.get('/settings/:scope', async (c) => c.json(await service.get(c.req.param('scope'), ctx(c))));

  r.put('/settings/:scope', async (c) => {
    const req = await body(c, PutSettings);
    return c.json(await service.put(c.req.param('scope'), req, ctx(c)));
  });

  return r;
}
