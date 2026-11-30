/**
 * ------------------------------------------------------------------
 *  Title    |  Web search: the setting a thread is under, read by Core
 *  Ref      |  NW1 · docs/search.md (The setting, Off means off)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One place that reads "Web search in answers" for a
 *           |  thread (its own value, else its notebook's, else
 *           |  everywhere: contracts web-search-scope.ts), for the
 *           |  planner of the model's own search, the offer of NVX
 *           |  Ancile's web tools and the permission gate.
 *  How      |  `readWebDocs` reads the three stored documents.
 *           |  `bindWebMode` hands this module the settings service at
 *           |  start-up (the gate is built before the service, like
 *           |  the lookups' gate), so a setting changed in Settings or
 *           |  a thread's quick settings reaches the next call.
 *           |  `webRefusal` is the gate's rule: when the value is Off,
 *           |  NVX Ancile's own web tools (web_search, read_page) are
 *           |  refused, with words that say where to turn it on. A
 *           |  value that cannot be read refuses too (any doubt is
 *           |  off), with words that say so. `lateReader` is what
 *           |  main.ts binds before the run worker starts, because the
 *           |  service is built after it (a run recovered at boot is
 *           |  then already under the rule).
 *  Note     |  Only the two web tools of a thread are covered: the
 *           |  fact-check's lookups and the search bar follow their own
 *           |  settings. Unbound (a test) nothing is refused; Core
 *           |  binds before any run starts.
 * ------------------------------------------------------------------
 */

import { resolveWebSearch, WEB_SEARCH_PATH, type WebSearchDocs, type WebSearchMode } from '@nvx/contracts';

/** NVX Ancile's web tools in a thread (search/tools.ts): the ones "Off" refuses. */
export const WEB_TOOL_NAMES: readonly string[] = ['web_search', 'read_page'];

/** The settings service, as far as this module reads it. */
export interface PrefsReader {
  get(scope: string): Promise<{ values: Record<string, unknown> }>;
}

export interface WebScope {
  threadId?: string | null | undefined;
  notebookId?: string | null | undefined;
}

/** The stored value at each level for this thread; `unreadable` says a level could not be read. */
export async function readWebDocs(
  prefs: PrefsReader,
  scope: WebScope,
): Promise<{ docs: WebSearchDocs; unreadable: boolean }> {
  let unreadable = false;
  const read = (s: string) =>
    prefs.get(s).then(
      (d) => d.values,
      () => {
        unreadable = true;
        return null;
      },
    );
  const [thread, notebook, everywhere] = await Promise.all([
    scope.threadId ? read(`thread:${scope.threadId}`) : null,
    scope.notebookId ? read(`notebook:${scope.notebookId}`) : null,
    read('everywhere'),
  ]);
  return { docs: { thread, notebook, everywhere: everywhere?.[WEB_SEARCH_PATH] }, unreadable };
}

let bound: PrefsReader | null = null;

/** Start-up: the settings service. Null unbinds it (tests). */
export function bindWebMode(prefs: PrefsReader | null): void {
  bound = prefs;
}

/**
 * A reader that can be bound before the settings service exists. main.ts starts the run worker before it builds
 * the service, and a run recovered at boot may ask for a web tool at once, so the rule must already be bound then.
 * A read waits for the service (up to `waitMs`), then answers from it. If the service never comes, the read fails,
 * and a read that fails refuses the web tools ("any doubt is off"): nothing is ever allowed for want of a reader.
 */
export function lateReader(waitMs = 15_000): { reader: PrefsReader; bind(prefs: PrefsReader): void } {
  let bindNow!: (prefs: PrefsReader) => void;
  const ready = new Promise<PrefsReader>((resolve) => {
    bindNow = resolve;
  });
  return {
    bind: (prefs) => bindNow(prefs),
    reader: {
      async get(scope) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const gone = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('The settings service did not start in time')), waitMs);
          timer.unref?.();
        });
        try {
          return await (await Promise.race([ready, gone])).get(scope);
        } finally {
          clearTimeout(timer);
        }
      },
    },
  };
}

/** The value in force for a thread, and whether it could be read. Unbound: the default, readable. */
export async function webModeNow(scope: WebScope): Promise<{ mode: WebSearchMode; unreadable: boolean }> {
  if (!bound) return { mode: 'native', unreadable: false };
  const { docs, unreadable } = await readWebDocs(bound, scope);
  return { mode: resolveWebSearch(docs).mode, unreadable };
}

/**
 * Is web search Off for this thread? For what a turn is offered: a value that cannot be read leaves the
 * tools in the offer (the gate still refuses a call it cannot be sure of).
 */
export async function webIsOff(scope: WebScope): Promise<boolean> {
  const { mode, unreadable } = await webModeNow(scope);
  return !unreadable && mode === 'off';
}

/** The code and words a refusal carries (docs/errors.md). */
export const WEB_OFF_CODE = 'scope.web_search_off';
export const WEB_OFF_REASON =
  'Web search is off for this thread. Switch it on in Settings, under Web search in answers, or in this thread’s quick settings';
const UNREADABLE_REASON =
  'NVX Ancile could not read the Web search setting, so nothing was searched. Try again, and if it keeps happening check Settings, under Web search in answers';

/**
 * The gate's rule for Off: a call to one of NVX Ancile's web tools, made for a thread or notebook whose value is
 * Off, is refused. Null for every other call, and for a web tool while the value allows it.
 */
export async function webRefusal(call: {
  tool?: string | undefined;
  action: string;
  scope: WebScope;
}): Promise<{ code: string; reason: string } | null> {
  if (!bound || !call.tool || !WEB_TOOL_NAMES.includes(call.tool)) return null;
  if (call.action !== 'web.search' && call.action !== 'web.fetch') return null;
  const { mode, unreadable } = await webModeNow(call.scope);
  if (unreadable) return { code: WEB_OFF_CODE, reason: UNREADABLE_REASON };
  return mode === 'off' ? { code: WEB_OFF_CODE, reason: WEB_OFF_REASON } : null;
}
