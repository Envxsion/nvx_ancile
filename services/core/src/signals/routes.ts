/**
 * ------------------------------------------------------------------
 *  Title    |  /signals
 *  Ref      |  IL1a · docs/api.md (Signals) · docs/errors.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read what NVX Ancile has learned (Settings › Models ›
 *           |  What NVX Ancile has learned, Keystone), the one line
 *           |  for an answer, and start a subject's record again.
 *  How      |  GET /signals: every record and the rules' numbers.
 *           |  GET /signals/evidence?model=&task=&notebook=: the Why
 *           |  line, or null. POST /signals/reset: the paired browser
 *           |  only, so a script cannot wipe a model's poor record.
 *  Note     |  Counts and ids only: nothing here carries text that
 *           |  anyone wrote.
 * ------------------------------------------------------------------
 */

import { AncileError, SignalResetRequest, SignalSubjectId, SignalTaskKind } from '@nvx/contracts';
import { type Context, Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { requireBrowserSession } from '../http/guard';
import type { SignalService } from './service';

export interface SignalRouteDeps {
  signals: SignalService;
  /** Settings › Private notebooks › Share what NVX Ancile learns. */
  privateShared: () => Promise<boolean>;
  /** The paired browser's rule for the reset (tests replace it). */
  browserOnly?: (c: Context<AppEnv>) => void;
}

const badQuery = (what: string) =>
  new AncileError({
    code: 'signals.bad_query',
    title: 'That record could not be looked up',
    hint: `Check the ${what}: a model id and a task kind such as chat.default.`,
    status: 400,
    errorClass: 'permanent',
  });

export function signalRoutes(deps: SignalRouteDeps) {
  const r = new Hono<AppEnv>();
  const browserOnly = deps.browserOnly ?? requireBrowserSession;

  r.get('/signals', async (c) =>
    c.json(await deps.signals.view(await deps.privateShared().catch(() => false))),
  );

  r.get('/signals/evidence', async (c) => {
    const model = SignalSubjectId.safeParse(c.req.query('model'));
    const task = SignalTaskKind.safeParse(c.req.query('task') ?? 'chat.default');
    if (!model.success) throw badQuery('model');
    if (!task.success) throw badQuery('task');
    const notebook = c.req.query('notebook') || null;
    await deps.signals.load();
    return c.json({
      evidence: deps.signals.evidence({ modelId: model.data, task: task.data, notebookId: notebook }),
    });
  });

  r.post('/signals/reset', async (c) => {
    browserOnly(c);
    const req = await body(c, SignalResetRequest);
    const known = deps.signals
      .records()
      .some(
        (x) =>
          x.subject_kind === req.subject_kind &&
          x.subject === req.subject &&
          (!req.scope || x.scope === req.scope),
      );
    if (!known)
      throw new AncileError({
        code: 'signals.unknown_subject',
        title: 'Nothing has been learned about that yet',
        hint: 'Refresh the list: it may have been reset already.',
        status: 404,
        errorClass: 'permanent',
      });
    return c.json(
      await deps.signals.reset(req.subject_kind, req.subject, req.scope ? { scope: req.scope } : {}),
    );
  });

  return r;
}
