/**
 * ------------------------------------------------------------------
 *  Title    |  View routes
 *  Ref      |  roadmap DI1, GU3 · docs/api.md (Surfaces, views)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let the Cockpit draw a surface's data, and draw Ancile's
 *           |  own data (Usage, the Why panel) with no model at all.
 *  How      |  GET /surface-views lists the views (id, title, shape,
 *           |  phrases, what each takes). GET /surface-views/:view
 *           |  ?params=<json>&split=&lead=&tz=&thread=&notebook= runs
 *           |  one and answers the data, the sentence Core wrote from
 *           |  it and when it is as of. GET /surfaces/:id/data does the
 *           |  same for a stored surface, from its own view, params,
 *           |  split and lead, in the scope it was made in. All three
 *           |  are the paired browser's alone (a script with the key
 *           |  gets auth.browser_session_required: they read what the
 *           |  person spent and ran), and a surface or view from
 *           |  another workspace is not found.
 * ------------------------------------------------------------------
 */

import { SURFACE_ID, type ViewListing } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../../app';
import { badRequest } from '../../obs/errors';
import { validZone } from '../../usage/report';
import type { SurfaceService } from '../ask';
import { surfaceNotFound } from '../errors';
import { surfaceViewUnknown } from './errors';
import type { ViewService } from './service';

const FINDINGS = new Set(['largest', 'smallest', 'trend', 'change', 'outliers', 'share']);

export function viewRoutes(deps: { views: ViewService; service: SurfaceService }) {
  const r = new Hono<AppEnv>();
  const zone = (raw: string | undefined) => (raw === undefined ? 'UTC' : (validZone(raw) ?? 'UTC'));
  const ask = (split: string | undefined, lead: string | undefined) => ({
    ...(split && split.length <= 40 && { split }),
    ...(lead && FINDINGS.has(lead) && { lead: lead as 'largest' }),
  });

  r.get('/surface-views', (c) => {
    const views: ViewListing['views'] = deps.views.lookup.list().map((v) => ({
      id: v.id,
      title: v.title,
      shape: v.shape,
      phrases: [...v.phrases],
      params: v.paramsGuide,
    }));
    return c.json({ views });
  });

  r.get('/surface-views/:view', async (c) => {
    const view = c.req.param('view');
    if (!deps.views.lookup.get(view)) throw surfaceViewUnknown(view);
    const raw = c.req.query('params');
    let params: Record<string, unknown> | undefined;
    if (raw) {
      if (raw.length > 2000) throw badRequest('params: at most 2,000 characters');
      try {
        const p: unknown = JSON.parse(raw);
        if (typeof p !== 'object' || p === null || Array.isArray(p)) throw new Error('not an object');
        params = p as Record<string, unknown>;
      } catch {
        throw badRequest('params: a JSON object, for example {"days":7}');
      }
    }
    const result = await deps.views.run(
      view,
      params,
      {
        tz: zone(c.req.query('tz')),
        threadId: c.req.query('thread') ?? null,
        notebookId: c.req.query('notebook') ?? null,
      },
      ask(c.req.query('split'), c.req.query('lead')),
    );
    return c.json(result);
  });

  r.get('/surfaces/:id/data', async (c) => {
    const id = c.req.param('id');
    const s = SURFACE_ID.test(id) ? await deps.service.read(id) : null;
    if (!s) throw surfaceNotFound();
    const spec = s.spec as {
      view?: string;
      params?: Record<string, unknown>;
      split?: string;
      lead?: string;
    };
    if (typeof spec.view !== 'string') throw surfaceNotFound();
    const result = await deps.views.run(
      spec.view,
      spec.params,
      { tz: zone(c.req.query('tz')), threadId: s.thread_id, notebookId: s.notebook_id },
      ask(spec.split, spec.lead),
    );
    return c.json(result);
  });

  return r;
}
