/**
 * ------------------------------------------------------------------
 *  Title    |  Prompt library, persona and transformation routes
 *  Ref      |  W3 · docs/api.md (fragments/api/w3-prompts.md)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the composer's "/" menu, the library and the
 *           |  source's menu ask: list and save prompts, list and save
 *           |  personas, set a thread to a persona, run a
 *           |  transformation on a source and read its summaries.
 *  How      |  Thin: bodies are parsed against contracts/prompts and
 *           |  the work is the library's, the persona service's and
 *           |  the runner's. `?notebook=<id>` lists what that notebook
 *           |  sees (the workspace's own and its own); without it only
 *           |  the workspace's own; `?all=1` lists everything for the
 *           |  library page.
 *  Note     |  Writes are the paired browser's alone (SESSION_WRITES in
 *           |  http/localAuth.ts): a persona changes how agents are
 *           |  told to behave, and a run spends tokens.
 * ------------------------------------------------------------------
 */

import {
  ChoosePersonaRequest,
  CreatePersonaRequest,
  CreatePromptRequest,
  PersonaPrevious,
  PromptKind,
  RenderPromptRequest,
  RunTransformationRequest,
  UpdatePersonaRequest,
  UpdatePromptRequest,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { badRequest } from '../obs/errors';
import type { PromptLibrary } from './library';
import type { PersonaService } from './personas';
import type { Transformations } from './transform';

export interface PromptRouteDeps {
  library: PromptLibrary;
  personas: PersonaService;
  transformations: Transformations;
}

export function promptRoutes(deps: PromptRouteDeps): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  const { library, personas, transformations } = deps;

  /** The notebook a list is for: a notebook id, null (the workspace's own only), or undefined (everything). */
  const place = (c: { req: { query(k: string): string | undefined } }) =>
    c.req.query('all') === '1' ? undefined : (c.req.query('notebook') ?? null);

  r.get('/prompts', async (c) => {
    const kind = c.req.query('kind');
    const parsed = kind === undefined ? undefined : PromptKind.safeParse(kind);
    if (parsed && !parsed.success) throw badRequest('kind: must be prompt or transformation');
    return c.json({
      prompts: await library.list({
        ...(parsed?.success && { kind: parsed.data }),
        notebookId: place(c),
      }),
    });
  });

  r.post('/prompts', async (c) => c.json(await library.create(await body(c, CreatePromptRequest)), 201));

  r.patch('/prompts/:id', async (c) =>
    c.json(await library.update(c.req.param('id'), await body(c, UpdatePromptRequest))),
  );

  r.delete('/prompts/:id', async (c) => c.json({ removed: await library.remove(c.req.param('id')) }));

  r.post('/prompts/:id/render', async (c) => {
    const req = await body(c, RenderPromptRequest);
    return c.json(await library.render(c.req.param('id'), req.values));
  });

  r.get('/personas', async (c) =>
    c.json({ personas: await personas.list(place(c), c.req.query('thread') || undefined) }),
  );

  r.post('/personas', async (c) => {
    const p = await library.createPersona(await body(c, CreatePersonaRequest));
    return c.json(await personas.view(p), 201);
  });

  r.patch('/personas/:id', async (c) => {
    const p = await library.updatePersona(c.req.param('id'), await body(c, UpdatePersonaRequest));
    return c.json(await personas.view(p));
  });

  r.delete('/personas/:id', async (c) => c.json({ removed: await library.removePersona(c.req.param('id')) }));

  r.post('/threads/:id/persona', async (c) => {
    const req = await body(c, ChoosePersonaRequest);
    return c.json(await personas.choose(c.req.param('id'), req.persona_id));
  });

  r.post('/threads/:id/persona/undo', async (c) =>
    c.json(await personas.undo(c.req.param('id'), await body(c, PersonaPrevious))),
  );

  r.post('/transformations/:id/run', async (c) => {
    const req = await body(c, RunTransformationRequest);
    return c.json(await transformations.run(c.req.param('id'), req.source_id));
  });

  r.get('/transformations/results', async (c) => {
    const source = c.req.query('source');
    if (!source) throw badRequest('source: the id of a source is needed');
    return c.json({ summaries: await transformations.results(source) });
  });

  return r;
}
