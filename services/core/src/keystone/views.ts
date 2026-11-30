/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: views the bar can draw with no model
 *  Ref      |  K4 · DI3c · spec DI3 §6.1 (rung 1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the list of views Keystone may answer from, match
 *           |  the words of a question to one of them, and have the view
 *           |  host make the surface. This is rung 1: Core draws the
 *           |  answer from its own data, in a database read, and no
 *           |  model is called.
 *  How      |  The matcher is pure (contracts/keystone-views.ts) and
 *           |  works over declarations, `{ id, phrases, params }`. This
 *           |  file owns the interface the registry is wired through:
 *           |  `ViewHost` lists a declaration for each registered view
 *           |  (`list`) and makes the surface for one (`open`). Until a
 *           |  host is bound the list is empty and nothing matches, so
 *           |  the bar behaves exactly as before.
 *  Note     |  Wiring (one call, at the merge with the view registry):
 *           |  `bindKeystoneViews(viewHostFrom(registry, service))`, see
 *           |  wiring/di3c.ts. `open` returns the stored surface for the
 *           |  view (source `ancile`, the view and its params in the
 *           |  spec) and, where the data is known at once, `data` as
 *           |  JSON Pointer paths (the host reads its own data by id).
 * ------------------------------------------------------------------
 */

import {
  type KeystoneViewDecl,
  type KeystoneViewMatch,
  matchView,
  type Surface,
  type ViewParamValue,
} from '@nvx/contracts';

export interface ViewScope {
  notebookId: string | null;
  threadId: string | null;
}

export interface ViewOpenRequest {
  /** The view's id: `usage.spend`. */
  view: string;
  /** The parameters the words set (the registry checks them against its own schema). */
  params: Record<string, ViewParamValue>;
  scope: ViewScope;
  /** The scope keeps its data on this computer: the surface must say so. */
  private: boolean;
  /** A model asked for it through a lookup tool: the line under it must not say "No model asked". */
  byModel?: boolean;
}

export interface ViewOpened {
  /** The stored surface (made by the registry, source `ancile`). */
  surface: Surface;
  /** Data known at once, as JSON Pointer paths; the surface may also fetch its own (Part B's data route). */
  data?: { path: string; value: unknown }[];
  /** K5: more surfaces drawn beside the first (a lookup's chart under its figures). */
  more?: Surface[];
  /** K5: the line under it, when the view has its own words. */
  line?: string;
}

/** K5: a lookup that could not draw (the place was not found, the service is down, lookups are off): one plain line. */
export interface ViewSaid {
  say: string;
}

/** What the view registry must give Keystone. */
export interface ViewHost {
  /** The views the bar may draw now: one declaration for each registered view (viewPhrases.ts declFor). */
  list(): KeystoneViewDecl[];
  /** Make the surface for a view. Null when it cannot be drawn here; a throw is treated the same. */
  open(req: ViewOpenRequest): Promise<ViewOpened | ViewSaid | null>;
}

export class KeystoneViews {
  private host: ViewHost | null = null;

  constructor(private readonly clock: () => Date = () => new Date()) {}

  bind(host: ViewHost): void {
    this.host = host;
  }

  /** The declarations the bar may offer now: the views the host has, and none until one is bound. */
  list(): KeystoneViewDecl[] {
    return this.host?.list() ?? [];
  }

  /** The one view these words name, or null. */
  match(text: string): KeystoneViewMatch | null {
    const list = this.list();
    return list.length ? matchView(text, list, this.clock()) : null;
  }

  declOf(id: string): KeystoneViewDecl | undefined {
    return this.list().find((d) => d.id === id);
  }

  /** Draw it. Null when the host could not (the caller then asks a model instead). */
  async open(
    m: KeystoneViewMatch,
    scope: ViewScope,
    isPrivate: boolean,
    byModel = false,
  ): Promise<ViewOpened | ViewSaid | null> {
    if (!this.host) return null;
    try {
      return await this.host.open({
        view: m.id,
        params: m.params,
        scope,
        private: isPrivate,
        ...(byModel && { byModel }),
      });
    } catch {
      return null;
    }
  }
}

/** The line under a surface a view drew: where it came from, and who chose it (no model wrote anything). */
export const viewLine = (decl: KeystoneViewDecl | undefined, rung: 1 | 2 = 1, by?: string): string =>
  `Drawn from ${decl?.from ?? 'NVX Ancile’s own data'}. ${
    rung === 2
      ? `A decision model picked this view${by ? ` (${by})` : ''}; no model wrote anything.`
      : 'No model was asked.'
  }`;
