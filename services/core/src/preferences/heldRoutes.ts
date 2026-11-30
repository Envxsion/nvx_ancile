/**
 * ------------------------------------------------------------------
 *  Title    |  Recording changes to held settings
 *  Ref      |  ST1 §5.2 and §12 (ST1b) (spec ST1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A held setting is written by its own route into its own
 *           |  store. Whoever calls that route (the Settings page, a
 *           |  panel, the palette, a script), the change is recorded
 *           |  with its author and the surface it came from, so the
 *           |  changes list shows it and Undo can put it back.
 *  How      |  A middleware on /api/v1, after the request guard. For a
 *           |  mutating request that matches a route in HELD_ROUTES it
 *           |  reads each of the route's rows before the handler and,
 *           |  when the answer is below 400, again after. A row whose
 *           |  value differs becomes one change (recordHeld). Author:
 *           |  you, when the request presented the paired browser's
 *           |  cookie; otherwise an agent called "a script". Surface:
 *           |  the x-ancile-via header when it is short and plain,
 *           |  else "settings" for the browser and "api" for the rest.
 *  Note     |  It only watches: it never changes what a route checks,
 *           |  accepts or answers. A failure to read or to record is
 *           |  logged (with the trace id, never a value) and the
 *           |  request carries on. Two requests that change the same
 *           |  row at the same moment may each record the other's
 *           |  value; both records are true to what the row held.
 * ------------------------------------------------------------------
 */

import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../app';
import { cleanPath, isMutating } from '../http/localAuth';
import { log } from '../obs/logger';
import { type HeldSettings, heldRoutesFor } from './held';
import { type SettingsService, same } from './service';

/** The surface header: plain words and a few separators, short. Anything else is ignored. */
const VIA = /^[A-Za-z0-9][A-Za-z0-9 _.:/-]{0,59}$/;
export const VIA_HEADER = 'x-ancile-via';

export interface HeldRecorderDeps {
  held: Pick<HeldSettings, 'has' | 'read'>;
  settings: Pick<SettingsService, 'recordHeld'>;
}

export function recordHeldChanges(deps: HeldRecorderDeps): MiddlewareHandler<AppEnv> {
  const read = async (rows: string[], traceId: string | undefined): Promise<Map<string, unknown>> => {
    const out = new Map<string, unknown>();
    for (const id of rows) {
      try {
        out.set(id, (await deps.held.read(id)) ?? null);
      } catch (e) {
        log.warn({ err: e, trace_id: traceId, setting: id }, 'held settings: a value could not be read');
      }
    }
    return out;
  };

  return async (c, next) => {
    if (!isMutating(c.req.method)) return next();
    const routes = heldRoutesFor(c.req.method, cleanPath(c.req.path));
    if (routes.length === 0) return next();
    const traceId = c.get('traceId');
    const rows = [...new Set(routes.flatMap((r) => r.rows))].filter((id) => deps.held.has(id));
    const before = await read(rows, traceId);

    await next();
    if (c.error || c.res.status >= 400 || before.size === 0) return;

    try {
      const after = await read([...before.keys()], traceId);
      const moves = [...before.entries()].flatMap(([setting, from]) =>
        after.has(setting) && !same(from, after.get(setting))
          ? [{ setting, from, to: after.get(setting) }]
          : [],
      );
      if (moves.length === 0) return;
      const cookie = c.get('presented')?.cookie === true;
      const asked = c.req.header(VIA_HEADER)?.trim();
      await deps.settings.recordHeld(moves, {
        author: cookie ? { kind: 'you' } : { kind: 'agent', name: 'a script' },
        via: asked && VIA.test(asked) ? asked : cookie ? 'settings' : 'api',
      });
    } catch (e) {
      log.warn({ err: e, trace_id: traceId }, 'held settings: a change was not recorded');
    }
  };
}
