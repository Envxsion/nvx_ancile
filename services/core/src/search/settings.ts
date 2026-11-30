/**
 * ------------------------------------------------------------------
 *  Title    |  Search settings
 *  Ref      |  WB2 §3 and §4 · Settings › Privacy and permissions ›
 *           |  Search the web (privacy.search) · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The person's choices for the layer: engines off, their
 *           |  SearXNG, a proxy, a contact address, whether queries are
 *           |  shown before they leave, and whether a model's search or
 *           |  a paid engine may answer when the free ones cannot.
 *  How      |  One value in core.settings (search.settings), held in
 *           |  memory so the transport can read it on every request.
 *           |  SEARXNG_URL keeps working: set in the environment it
 *           |  wins and is shown read-only, as API keys are.
 *  Note     |  Defaults: every engine on, no contact address (WB2 §8),
 *           |  queries shown first in private
 *           |  notebooks, model search and paid engines allowed (both
 *           |  only ever run on a key the person added).
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type PutWebSearchSettings,
  WebSearchSettings,
  type WebSearchSettingsView,
} from '@nvx/contracts';
import type { SettingsStore } from '../settings';

export const SEARCH_SETTINGS_KEY = 'search.settings';

export class SearchSettingsStore {
  private current: WebSearchSettings = WebSearchSettings.parse({});
  private loaded: Promise<void> | null = null;

  constructor(
    private readonly store: SettingsStore,
    /** SEARXNG_URL, when set in the environment. */
    private readonly envSearxng?: string | undefined,
  ) {}

  load(): Promise<void> {
    this.loaded ??= this.store
      .get<unknown>(SEARCH_SETTINGS_KEY)
      .then((v) => {
        const parsed = WebSearchSettings.safeParse(v ?? {});
        if (parsed.success) this.current = parsed.data;
      })
      .catch(() => undefined);
    return this.loaded;
  }

  /** The settings now (after load()). */
  now(): WebSearchSettings {
    return this.current;
  }

  async get(): Promise<WebSearchSettings> {
    await this.load();
    return this.current;
  }

  /** The SearXNG address in use: the environment's, else the person's. */
  searxng(): { url: string | null; from_environment: boolean } {
    const env = this.envSearxng?.trim();
    if (env) return { url: env, from_environment: true };
    return { url: this.current.searxng_url, from_environment: false };
  }

  view(): WebSearchSettingsView {
    return { settings: this.current, searxng: this.searxng() };
  }

  async put(patch: PutWebSearchSettings): Promise<WebSearchSettingsView> {
    await this.load();
    if (patch.searxng_url !== undefined && this.envSearxng?.trim())
      throw new AncileError({
        code: 'search.searxng_from_environment',
        title: 'Your SearXNG address is set in the environment',
        hint: 'SEARXNG_URL wins over Settings. Change or remove it where NVX Ancile is started, then restart.',
        status: 409,
        errorClass: 'permanent',
      });
    for (const u of [patch.searxng_url, patch.proxy_url])
      if (u && !/^https?:\/\//i.test(u))
        throw new AncileError({
          code: 'search.bad_address',
          title: 'That address is not http or https',
          hint: 'Use an address such as http://localhost:8080 for SearXNG, or http://proxy.example:3128 for a proxy.',
          status: 400,
          errorClass: 'permanent',
        });
    if (patch.proxy_url && !/^http:\/\//i.test(patch.proxy_url))
      throw new AncileError({
        code: 'search.bad_address',
        title: 'Only http proxies are supported for now',
        hint: 'Give the proxy as http://host:port. Searches to https sites still travel encrypted through it.',
        status: 400,
        errorClass: 'permanent',
      });
    const next = WebSearchSettings.parse({
      ...this.current,
      ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
    });
    await this.store.set(SEARCH_SETTINGS_KEY, next);
    this.current = next;
    return this.view();
  }
}
