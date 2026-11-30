/**
 * ------------------------------------------------------------------
 *  Title    |  Export and import routes
 *  Ref      |  0.2.0 row EX1 · docs/api.md (Portability)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What Settings › Storage and history › Export and import
 *           |  reads and does.
 *  How      |  POST /portability/exports (ExportRequest) and POST
 *           |  /portability/imports (ImportRequest) answer a
 *           |  PortabilityJob with 202. GET /portability/jobs and
 *           |  /portability/jobs/:id follow it; POST
 *           |  /portability/jobs/:id/cancel stops it. GET
 *           |  /portability/exports lists the folders written, and POST
 *           |  /portability/imports/check reads one's manifest only.
 *  Note     |  Every POST is paired-browser only (SESSION_WRITES in
 *           |  http/localAuth.ts): an export holds everything, and an
 *           |  import reads a folder from this computer's disk.
 * ------------------------------------------------------------------
 */

import { ExportRequest, ImportRequest } from '@nvx/contracts';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { notFound } from '../obs/errors';
import type { PortabilityService } from './service';

const CheckRequest = z.object({ path: z.string().min(1).max(1024) }).strict();

export function portabilityRoutes(deps: {
  portability: PortabilityService;
  /** True when the notebook exists in this workspace. */
  notebookExists: (id: string) => Promise<boolean>;
}) {
  const r = new Hono<AppEnv>();
  const { portability } = deps;

  r.post('/portability/exports', async (c) => {
    const req = await body(c, ExportRequest);
    if (req.scope.kind === 'notebook' && !(await deps.notebookExists(req.scope.notebook_id)))
      throw notFound('That notebook');
    return c.json(portability.startExport(req), 202);
  });
  r.get('/portability/exports', async (c) => c.json(await portability.listExports()));
  r.post('/portability/imports/check', async (c) =>
    c.json(await portability.check((await body(c, CheckRequest)).path)),
  );
  r.post('/portability/imports', async (c) => {
    const req = await body(c, ImportRequest);
    if (req.into_notebook_id && !(await deps.notebookExists(req.into_notebook_id)))
      throw notFound('That notebook');
    return c.json(portability.startImport(req), 202);
  });
  r.get('/portability/jobs', (c) => c.json({ items: portability.list() }));
  r.get('/portability/jobs/:id', (c) => c.json(portability.get(c.req.param('id'))));
  r.post('/portability/jobs/:id/cancel', (c) => c.json(portability.cancel(c.req.param('id'))));
  return r;
}
