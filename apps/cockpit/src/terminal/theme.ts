/**
 * ------------------------------------------------------------------
 *  Title    |  The terminal's colours, from the tokens
 *  Ref      |  docs/brand.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  xterm.js wants colours as strings. They come from the
 *           |  Aperture tokens of the world on screen, so Day and Night
 *           |  each get their own, and a High contrast or a changed look
 *           |  follows without a second list.
 *  How      |  Each colour is a token read through a probe element, so a
 *           |  `color-mix` or a `var` chain comes back as a real colour.
 *           |  The ground is the code ground (one step deeper than a
 *           |  tile); the caret is a steady ember (the number colour) and
 *           |  never the signal violet; the selection is a tint of the
 *           |  ink. The ANSI eight come from the status and identity
 *           |  tokens, so a red is the failure red of the world.
 *  Note     |  No colour is written here as a literal. `themeSource` is
 *           |  the list, `readTheme` resolves it, and a world change
 *           |  (`watchWorld`) asks again.
 * ------------------------------------------------------------------
 */

export interface XtermColors {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  selectionInactiveBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

/** Each colour as a CSS expression over the tokens. */
export const themeSource: Readonly<Record<keyof XtermColors, string>> = {
  background: 'var(--code-ground)',
  foreground: 'var(--ink)',
  cursor: 'var(--c-num)',
  cursorAccent: 'var(--code-ground)',
  selectionBackground: 'color-mix(in oklab, var(--ink) 24%, transparent)',
  selectionInactiveBackground: 'color-mix(in oklab, var(--ink) 14%, transparent)',
  black: 'color-mix(in oklab, var(--ink) 18%, var(--code-ground))',
  red: 'var(--fail)',
  green: 'var(--ok)',
  yellow: 'var(--warn)',
  blue: 'var(--info)',
  magenta: 'var(--s-magenta)',
  cyan: 'var(--s-cyan)',
  white: 'var(--ink-2)',
  brightBlack: 'var(--ink-3)',
  brightRed: 'color-mix(in oklab, var(--fail) 78%, var(--ink))',
  brightGreen: 'color-mix(in oklab, var(--ok) 78%, var(--ink))',
  brightYellow: 'color-mix(in oklab, var(--warn) 78%, var(--ink))',
  brightBlue: 'color-mix(in oklab, var(--info) 78%, var(--ink))',
  brightMagenta: 'color-mix(in oklab, var(--s-magenta) 78%, var(--ink))',
  brightCyan: 'color-mix(in oklab, var(--s-cyan) 78%, var(--ink))',
  brightWhite: 'var(--ink)',
};

/** Resolve one expression to a computed colour, or null when nothing resolves (a test with no styles). */
export function resolveColor(host: HTMLElement, expr: string): string | null {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;';
  probe.style.color = expr;
  host.appendChild(probe);
  const v = getComputedStyle(probe).color;
  probe.remove();
  return v && v !== '' ? v : null;
}

/** The colours for the world `host` is in. A colour that does not resolve is left out, so xterm keeps its own. */
export function readTheme(host: HTMLElement): Partial<XtermColors> {
  const out: Partial<XtermColors> = {};
  for (const key of Object.keys(themeSource) as (keyof XtermColors)[]) {
    const v = resolveColor(host, themeSource[key]);
    if (v) out[key] = v;
  }
  return out;
}

/** The font stack and size the terminal draws with: the mono token, 13 px. */
export function readFont(host: HTMLElement): { fontFamily: string; fontSize: number } {
  const family = getComputedStyle(host).getPropertyValue('--font-mono').trim();
  return { fontFamily: family || 'monospace', fontSize: 13 };
}

/** Call `fn` when the world, its look or its contrast changes (the attributes the tokens hang from). */
export function watchWorld(fn: () => void): () => void {
  if (typeof MutationObserver === 'undefined') return () => undefined;
  const mo = new MutationObserver(fn);
  mo.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'data-world', 'data-look', 'data-contrast', 'data-fid', 'class', 'style'],
  });
  return () => mo.disconnect();
}
