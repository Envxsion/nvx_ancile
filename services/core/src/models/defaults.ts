/**
 * ------------------------------------------------------------------
 *  Title    |  Model defaults: effort and thinking
 *  Ref      |  ST1 §3 (spec ST1) · ROADMAP EN1 · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One default for the reasoning effort and for extended
 *           |  thinking, used by every thread that has not chosen its
 *           |  own. The thread chip, the notebook default (Pro) and
 *           |  the model's own default stay as they were; this sits
 *           |  between them.
 *  How      |  GET and PUT /models/defaults, kept in core.settings
 *           |  under models.defaults. The conductor reads it when a
 *           |  turn is sent (conductor/pipeline.ts). It never rewrites
 *           |  a thread. A stored value that no longer parses reads as
 *           |  the defaults, never as an error.
 *  Note     |  Both values are held settings: each change is recorded
 *           |  with its author and can be undone (preferences/held.ts).
 *           |  /models is the paired browser's to change
 *           |  (http/localAuth.ts SESSION_WRITES).
 * ------------------------------------------------------------------
 */

import { ModelDefaults, PutModelDefaults } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { SETTING, type SettingsStore } from '../settings';

export class ModelDefaultsStore {
  constructor(private readonly settings: Pick<SettingsStore, 'get' | 'set'>) {}

  async get(): Promise<ModelDefaults> {
    const saved = await this.settings.get<unknown>(SETTING.modelDefaults);
    const parsed = ModelDefaults.safeParse(saved ?? {});
    return parsed.success ? parsed.data : ModelDefaults.parse({});
  }

  /** Change what the patch names; the rest stays as it is. */
  async put(patch: PutModelDefaults): Promise<ModelDefaults> {
    const next = ModelDefaults.parse({ ...(await this.get()), ...patch });
    await this.settings.set(SETTING.modelDefaults, next);
    return next;
  }
}

/** Mount before the general /models/:id routes, which would otherwise take PUT /models/defaults. */
export function modelDefaultsRoutes(store: ModelDefaultsStore): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  r.get('/models/defaults', async (c) => c.json(await store.get()));
  r.put('/models/defaults', async (c) => {
    const req = await body(c, PutModelDefaults);
    return c.json(await store.put(req));
  });
  return r;
}
