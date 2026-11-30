/**
 * ------------------------------------------------------------------
 *  Title    |  Undo routes
 *  Ref      |  spec LB5 · docs/api.md (Undo)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the Cockpit calls to see what Undo covers for a run,
 *           |  to undo a step, a run or everything since a message, to
 *           |  redo, and to see what the stores use.
 *  How      |  Every undo takes `preview: true` first (the files it
 *           |  would touch, those changed since, the project's git
 *           |  refs) and then the same body without it. All of these
 *           |  changes are the paired browser's alone
 *           |  (http/localAuth.ts SESSION_WRITES): a script with the
 *           |  install key, an agent or an extension is refused. A run
 *           |  that is still working cannot be undone.
 *  Note     |  `POST /runs/:id/undo` and `/undo-file` keep their paths
 *           |  and the lab's `undone`, `run_id` and `path` fields, so
 *           |  the lab's controls still work.
 * ------------------------------------------------------------------
 */

import { AncileError, UndoFileRequest, UndoRequest, type UndoOutcome as WireOutcome } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { notFound } from '../obs/errors';
import type { RunStore } from '../runs/engine';
import type { UndoOutcome, UndoService } from './service';

const FINISHED = new Set(['succeeded', 'failed', 'cancelled']);

export interface UndoRouteDeps {
  service: UndoService;
  runs: Pick<RunStore, 'get'>;
}

const stillWorking = () =>
  new AncileError({
    code: 'run.already_running',
    title: 'This run is still working',
    hint: 'Stop it or wait for it, then undo.',
    status: 409,
    errorClass: 'permanent',
  });

/** The service's answer as the wire has it (the old lab reply's `run_id` and `undone` kept). */
const wire = (runId: string | null, o: UndoOutcome): WireOutcome => ({
  run_id: runId,
  undone: o.state === 'done' && o.counts.put_back + o.counts.removed > 0,
  ...o,
});

export function undoRoutes(deps: UndoRouteDeps) {
  const r = new Hono<AppEnv>();
  const { service } = deps;
  /** Two clicks on one undo must not restore twice. */
  const busy = new Set<string>();

  const finished = async (id: string) => {
    const run = await deps.runs.get(id);
    if (run && !FINISHED.has(run.status)) throw stillWorking();
  };
  const once = async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    if (busy.has(key))
      throw new AncileError({
        code: 'undo.busy',
        title: 'An undo is already running',
        hint: 'Wait a moment, then look again.',
        status: 409,
        errorClass: 'transient',
      });
    busy.add(key);
    try {
      return await fn();
    } finally {
      busy.delete(key);
    }
  };

  r.get('/runs/:id/undo', async (c) => c.json(await service.covers(c.req.param('id'))));

  r.post('/runs/:id/undo', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, UndoRequest);
    await finished(id);
    const opts = {
      preview: req.preview,
      choices: req.choices,
      refs: req.refs,
      ...(req.only && { only: req.only }),
      ...(req.folder_id && { folderId: req.folder_id }),
    };
    return c.json(
      wire(
        id,
        await once(`run:${id}`, async () => {
          if (req.scope === 'step' || req.scope === 'after') {
            if (!req.call) throw notFound('A step to undo');
            return req.scope === 'step'
              ? service.undoStep(id, req.call, opts)
              : service.undoAfterStep(id, req.call, opts);
          }
          return service.undoRun(id, opts);
        }),
      ),
    );
  });

  /** One file of a run put back (the lab's per-file undo). */
  r.post('/runs/:id/undo-file', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, UndoFileRequest);
    await finished(id);
    const out = await once(`file:${id}:${req.path}`, () => service.undoRun(id, { only: [req.path] }));
    if (out.state === 'nothing') throw notFound('A changed file with that path');
    const file = out.files.find((f) => f.path.toLowerCase() === req.path.toLowerCase());
    return c.json({
      path: file?.path ?? req.path,
      result: out.counts.removed > 0 ? 'removed' : 'restored',
      ...wire(id, out),
    });
  });

  /** Go back to the state before the run that answered this message (and every run since in the thread). */
  r.post('/messages/:id/undo-to', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, UndoRequest);
    const out = await once(`msg:${id}`, () =>
      service.revertToMessage(id, {
        preview: req.preview,
        choices: req.choices,
        refs: req.refs,
        ...(req.folder_id && { folderId: req.folder_id }),
      }),
    );
    return c.json(wire(null, out));
  });

  r.post('/undo/:id/redo', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, UndoRequest);
    const out = await once(`redo:${id}`, () =>
      service.redo(id, { preview: req.preview, choices: req.choices, refs: req.refs }),
    );
    return c.json(wire(null, out));
  });

  r.get('/undo/status', async (c) => {
    const enabled = await service.enabled();
    const usage = enabled ? await service.usage() : { total_bytes: 0, folders: [] };
    return c.json({
      enabled,
      off: service.offReason,
      total_bytes: usage.total_bytes,
      folders: usage.folders.map((f) => ({
        id: f.id,
        path: f.path,
        bytes: f.size.total_bytes,
        checkpoints: f.size.checkpoints,
      })),
    });
  });

  r.get('/undo/folders/:id/history', async (c) => {
    const limit = Math.min(500, Math.max(1, Number(c.req.query('limit') ?? 100) || 100));
    return c.json({ items: await service.history(c.req.param('id'), limit) });
  });

  /** Tidy now: pack, and forget checkpoints older than 30 days. */
  r.post('/undo/tidy', async (c) => c.json(await service.maintain(30, true)));

  return r;
}
