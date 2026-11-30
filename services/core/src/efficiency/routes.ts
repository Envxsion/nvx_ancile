/**
 * ------------------------------------------------------------------
 *  Title    |  /efficiency and /notebooks/:id/lean-context
 *  Ref      |  RF1a · docs/api.md (Efficiency) · docs/errors.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read the value map (Settings › Models › Spend and
 *           |  limits), and see and answer a notebook's lean context.
 *  How      |  GET /efficiency/value-map?length=short|medium|long.
 *           |  GET /notebooks/:id/lean-context. POST the same path
 *           |  with accept, dismiss, give_back or undo: the paired
 *           |  browser only, since it changes what a model is offered.
 *  Note     |  Counts, ids, money and times only.
 * ------------------------------------------------------------------
 */

import { AncileError, LeanContextAction, PresetsAction, RetroAction, TaskLength } from '@nvx/contracts';
import { type Context, Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { requireBrowserSession } from '../http/guard';
import type { LeanContext } from './lean-context';
import type { Presets } from './presets';
import type { Retro } from './retro';
import { type AnswerRow, valueMap } from './value-map';

export interface EfficiencyRouteDeps {
  lean?: LeanContext;
  /** RF1b: Plan, Build, Review and Budget. */
  presets?: Presets;
  /** RF1c: the weekly suggestions. */
  retro?: Retro;
  answers: () => Promise<AnswerRow[]>;
  nameOf?: (modelId: string) => string | null;
  /** A notebook in this workspace (lean context is per notebook). */
  notebookExists: (id: string) => Promise<boolean>;
  browserOnly?: (c: Context<AppEnv>) => void;
}

const badRequest = (what: string) =>
  new AncileError({
    code: 'efficiency.bad_request',
    title: 'That could not be read',
    hint: `Check the ${what} and try again.`,
    status: 400,
    errorClass: 'permanent',
  });

const notFound = () =>
  new AncileError({
    code: 'efficiency.not_found',
    title: 'That notebook was not found',
    hint: 'It may have been deleted. Open the notebook list and choose it again.',
    status: 404,
    errorClass: 'permanent',
  });

export function efficiencyRoutes(deps: EfficiencyRouteDeps) {
  const r = new Hono<AppEnv>();
  const browserOnly = deps.browserOnly ?? requireBrowserSession;

  r.get('/efficiency/value-map', async (c) => {
    const raw = c.req.query('length');
    const length = raw ? TaskLength.safeParse(raw) : null;
    if (length && !length.success) throw badRequest('length (short, medium or long)');
    return c.json(
      valueMap(await deps.answers(), {
        length: length?.data ?? null,
        ...(deps.nameOf && { nameOf: deps.nameOf }),
      }),
    );
  });

  // RF1c: the weekly "What I'd change".
  r.get('/efficiency/retro', async (c) => {
    if (!deps.retro) throw notFound();
    return c.json(await deps.retro.view());
  });

  r.post('/efficiency/retro', async (c) => {
    // Accepting a suggestion changes a setting, so only this browser may (the key alone cannot).
    browserOnly(c);
    if (!deps.retro) throw notFound();
    return c.json(await deps.retro.act(await body(c, RetroAction)));
  });

  r.get('/efficiency/presets', async (c) => {
    if (!deps.presets) throw notFound();
    return c.json(await deps.presets.view());
  });

  r.post('/efficiency/presets', async (c) => {
    // Which models do the work, and what the background jobs cost, are yours to change from this browser.
    browserOnly(c);
    if (!deps.presets) throw notFound();
    return c.json(await deps.presets.act(await body(c, PresetsAction)));
  });

  const notebook = async (c: Context<AppEnv>) => {
    const id = c.req.param('id') ?? '';
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !(await deps.notebookExists(id))) throw notFound();
    if (!deps.lean) throw notFound();
    return { id, lean: deps.lean };
  };

  r.get('/notebooks/:id/lean-context', async (c) => {
    const { id, lean } = await notebook(c);
    return c.json(await lean.view(id));
  });

  r.post('/notebooks/:id/lean-context', async (c) => {
    browserOnly(c);
    const { id, lean } = await notebook(c);
    const a = await body(c, LeanContextAction);
    return c.json(await lean.act(id, a));
  });

  return r;
}
