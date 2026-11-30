/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: Keystone answers with surfaces (DI3 part C)
 *  Ref      |  K4, K1, RT1 · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the one object the bar's answers reach surfaces
 *           |  through, and the two small calls that bind it, so
 *           |  main.ts takes no new line.
 *  How      |  `keystoneSurfaces` is made at load. Keystone's routes
 *           |  (wiring/k4.ts) read it; nothing is offered until it is
 *           |  bound, so an unbound bar behaves as it did before.
 *           |    - bindKeystoneSurfaces(service): called from
 *           |      wireDi3 (wiring/di3.ts, one line) once the surface
 *           |      service exists. Gives rung 3 its checker, store and
 *           |      permission gate.
 *           |    - bindKeystoneViews(viewHostFrom(registry, service)): the
 *           |      one line in wireDi3, right after the
 *           |      view registry is built. The host lists a declaration for
 *           |      each registered view (its own phrases, and how the words
 *           |      of a question set its params: keystone/viewPhrases.ts)
 *           |      and makes the stored surface for one (source ancile, the
 *           |      view and its params in the spec, checked by the same
 *           |      checker). Until then no phrase matches and nothing is
 *           |      drawn with no model.
 * ------------------------------------------------------------------
 */

import { checkSurface, type SurfaceCheck } from '@nvx/contracts';
import type { Decider } from '../decisions/ask';
import { KeystoneSurfaces } from '../keystone/surfaceAnswer';
import { declFor, VIEW_EXTRAS, type ViewDefLike, type ViewExtra } from '../keystone/viewPhrases';
import type { ViewHost } from '../keystone/views';
import { registryActions, type SurfaceService } from '../surfaces/ask';

export const keystoneSurfaces = new KeystoneSurfaces();

export const bindKeystoneSurfaces = (service: SurfaceService): void => keystoneSurfaces.bindService(service);

export const bindKeystoneViews = (host: ViewHost): void => keystoneSurfaces.bindViews(host);

/** What the host reads of the view registry (DI3b's ViewRegistry has it: lookup.list() and lookup.get(id)). */
export interface ViewRegistryLike {
  lookup: { list(): readonly ViewDefLike[]; get(id: string): ViewDefLike | undefined };
}

/**
 * The view host over the registry: the declarations the matcher reads, and the stored surface for a view. The
 * surface is `{ kind, spec: { view, params } }`, source `ancile`, in no thread (Open as a thread gives the new
 * thread its own copy); the Cockpit's host reads its data from Core by id, as it does for a surface in a thread.
 * `check` is the checker every surface passes, so a view or param that does not exist is not stored.
 */
export function viewHostFrom(
  registry: ViewRegistryLike,
  service: SurfaceService,
  o: {
    extras?: Readonly<Record<string, ViewExtra>>;
    check?: (call: unknown, ctx: object) => SurfaceCheck;
  } = {},
): ViewHost {
  const extras = o.extras ?? VIEW_EXTRAS;
  const check = o.check ?? ((call, ctx) => checkSurface(call, ctx as never));
  return {
    list: () => registry.lookup.list().flatMap((d) => declFor(d, extras[d.id]) ?? []),
    open: async ({ view, params, scope }) => {
      const def = registry.lookup.get(view);
      const parsed = def?.params.safeParse(params);
      const kind = def?.kinds[0];
      if (!def || !parsed?.success || !kind) return null;
      const checked = check(
        { kind, spec: { view, params: parsed.data } },
        { actions: registryActions, earlier: [], views: registry.lookup },
      );
      if (!checked.ok) return null;
      return { surface: await service.store(checked.call, scope, {}, null, 'ancile') };
    },
  };
}

/**
 * Rung 2, the decision route, is OFF. It runs only once the decision router is bound AND this is set
 * (ANCILE_KEYSTONE_DECISION_ROUTE=on). TODO(phase-5): a row in Settings once its measurement (keystone/decide.ts
 * `measure`) is in and the setting has been decided.
 */
export const decisionRouteOn = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env.ANCILE_KEYSTONE_DECISION_ROUTE === 'on';

export const bindKeystoneDecider = (router: Decider): void =>
  keystoneSurfaces.bindDecider(router, () => decisionRouteOn());
