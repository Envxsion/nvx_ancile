/**
 * ------------------------------------------------------------------
 *  Title    |  Loading a theme
 *  Ref      |  TT1 (spec TT1 §B)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  Lime plaster and Basalt are in the entry. The other six
 *           |  themes are each their own chunk, fetched when a person
 *           |  chooses the theme or the schedule needs it, and painted
 *           |  with no flash of another theme.
 *  How      |  ensureLook(id) imports the theme's token file as text
 *           |  and installs it as one <style data-look-css="id"> ahead
 *           |  of the page's other style sheets, so a person's own
 *           |  choices (accent, ground tint, contrast, motion), which
 *           |  load later, still win a tie. loadLooks(ids) loads the
 *           |  themes a plan needs and keeps their text in
 *           |  localStorage (LOOK_CACHE_KEY); BOOT_SCRIPT (theme.ts)
 *           |  puts the cached text on the page before the first
 *           |  frame, so a start never shows another theme first.
 *           |  Callers change data-look only after ensureLook has
 *           |  resolved.
 *  Note     |  A chunk that will not load rejects and is not
 *           |  remembered, so the next try fetches it again; the
 *           |  caller keeps the theme it has.
 * ------------------------------------------------------------------
 */

/** The themes that are lazy chunks, by id. The entry holds the other two (lime, basalt). */
const LOADERS: Record<string, () => Promise<{ default: string }>> = {
  'ivory-silk': () => import('./looks/ivory-silk.css?raw'),
  sandstone: () => import('./looks/sandstone.css?raw'),
  'chalk-paper': () => import('./looks/chalk-paper.css?raw'),
  obsidian: () => import('./looks/obsidian.css?raw'),
  ember: () => import('./looks/ember.css?raw'),
  'maroon-silk': () => import('./looks/maroon-silk.css?raw'),
};

export const LAZY_LOOKS: readonly string[] = Object.keys(LOADERS);
/** Where the text of the themes in use is kept for the next start's first paint. */
export const LOOK_CACHE_KEY = 'nvx.ancile.lookcss';

export const isLazyLook = (id: string): boolean => id in LOADERS;

const styleOf = (id: string, doc: Document): HTMLStyleElement | null =>
  doc.head.querySelector<HTMLStyleElement>(`style[data-look-css="${id}"]`);

/** Whether a theme's tokens are on the page (the two in the entry always are). */
export const isLookReady = (id: string, doc: Document = document): boolean =>
  !isLazyLook(id) || styleOf(id, doc) !== null;

/** Put a theme's text on the page ahead of the other style sheets, so later sheets win a tie. */
function install(id: string, css: string, doc: Document): void {
  const have = styleOf(id, doc);
  if (have) {
    if (have.textContent !== css) have.textContent = css;
    return;
  }
  const el = doc.createElement('style');
  el.setAttribute('data-look-css', id);
  el.textContent = css;
  const first = doc.head.querySelector('link[rel="stylesheet"], style:not([data-look-css])');
  doc.head.insertBefore(el, first);
}

const pending = new Map<string, Promise<void>>();
const texts = new Map<string, string>();

/** Fetch a theme's tokens and install them. Resolves at once for a theme that is already on the page. */
export function ensureLook(id: string, doc: Document = document): Promise<void> {
  const load = LOADERS[id];
  if (!load) return Promise.resolve();
  const hit = pending.get(id);
  // Installed and still in the page: nothing to do. A style that was removed (a reset) is installed again.
  if (hit && styleOf(id, doc)) return hit;
  const p = load().then(
    (m) => {
      texts.set(id, m.default);
      install(id, m.default, doc);
    },
    (e: unknown) => {
      pending.delete(id);
      throw e;
    },
  );
  pending.set(id, p);
  return p;
}

/**
 * Load the themes a plan needs (the Day theme and the Night theme) and remember their text for the next
 * start. Rejects if any would not load; the ones that did are installed all the same.
 */
export async function loadLooks(ids: readonly string[], doc: Document = document): Promise<void> {
  const lazy = [...new Set(ids)].filter(isLazyLook);
  const results = await Promise.allSettled(lazy.map((id) => ensureLook(id, doc)));
  try {
    const keep: Record<string, string> = {};
    for (const id of lazy) {
      const css = texts.get(id);
      if (css) keep[id] = css;
    }
    // Write only when the kept text changes: a start in the two bundled themes writes nothing at all.
    const next = Object.keys(keep).length ? JSON.stringify(keep) : null;
    if (next !== localStorage.getItem(LOOK_CACHE_KEY)) {
      if (next) localStorage.setItem(LOOK_CACHE_KEY, next);
      else localStorage.removeItem(LOOK_CACHE_KEY);
    }
  } catch {
    /* private mode: the next start loads the theme before it paints it, which is a short wait, not a fault */
  }
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
}
