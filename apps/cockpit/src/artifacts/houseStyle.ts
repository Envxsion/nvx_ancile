/**
 * ------------------------------------------------------------------
 *  Title    |  The house style of a model's page
 *  Ref      |  roadmap DI1 (CMP1c) · idea from a study of vercel-labs/ui (Apache-2.0; ideas only, written fresh)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A canvas or an HTML artifact the model wrote without
 *           |  styling it looks like NVX Ancile, not like a bare web
 *           |  page: headings, text, buttons, inputs, sliders, tables,
 *           |  canvas and svg sizing, focus rings and scrollbars,
 *           |  from the Aperture tokens of the world it is shown in.
 *  How      |  The palette is a short list of `--a-*` custom
 *           |  properties (ground, surface, ink, hair, signal, the
 *           |  status colours, the series, a radius, the fonts), read
 *           |  from the Cockpit's computed tokens and written on the
 *           |  frame's :root. The rules sit in `:where()`, so they
 *           |  weigh nothing: a page's own selector always wins, and
 *           |  a page that styles itself is left alone. A page can
 *           |  read the same names for its own colours. When the
 *           |  world changes (Day, Night, a look, high contrast) the
 *           |  Cockpit posts the new values and the frame's bootstrap
 *           |  sets them, so an open page follows without reloading.
 *  Note     |  Nothing here touches the sandbox flags or the CSP: it
 *           |  is a stylesheet and a few custom properties. Violet is
 *           |  for focus and the primary button only.
 * ------------------------------------------------------------------
 */

/** The roles a frame's page can read, and the Aperture token each comes from. */
export const PALETTE: Readonly<Record<string, string>> = {
  '--a-ground': '--ground',
  '--a-surface': '--surface',
  '--a-raise': '--raise',
  '--a-well': '--well',
  '--a-ink': '--ink',
  '--a-ink-2': '--ink-2',
  '--a-ink-3': '--ink-3',
  '--a-hair': '--hair',
  '--a-hair-2': '--hair-2',
  '--a-signal': '--signal',
  '--a-signal-fill': '--signal-fill',
  '--a-on-signal': '--on-signal',
  '--a-gold': '--gold',
  '--a-ok': '--ok',
  '--a-fail': '--fail',
  '--a-warn': '--warn',
  '--a-info': '--info',
  '--a-s1': '--series-1',
  '--a-s2': '--series-2',
  '--a-s3': '--series-3',
  '--a-s4': '--series-4',
  '--a-radius': '--r-md',
  '--a-font': '--font-sans',
  '--a-mono': '--font-mono',
};

/** What a role is when its token is not there (a page drawn outside the Cockpit): the system's own. */
const FALLBACK: Readonly<Record<string, string>> = {
  '--a-ground': 'Canvas',
  '--a-surface': 'Canvas',
  '--a-raise': 'Canvas',
  '--a-well': 'Canvas',
  '--a-ink': 'CanvasText',
  '--a-ink-2': 'CanvasText',
  '--a-ink-3': 'GrayText',
  '--a-hair': 'GrayText',
  '--a-hair-2': 'GrayText',
  '--a-signal': 'Highlight',
  '--a-signal-fill': 'Highlight',
  '--a-on-signal': 'HighlightText',
  '--a-gold': 'GoldenRod',
  '--a-ok': 'SeaGreen',
  '--a-fail': 'Firebrick',
  '--a-warn': 'DarkGoldenRod',
  '--a-info': 'SteelBlue',
  '--a-s1': 'SteelBlue',
  '--a-s2': 'SeaGreen',
  '--a-s3': 'DarkGoldenRod',
  '--a-s4': 'Firebrick',
  '--a-radius': '8px',
  '--a-font': 'system-ui, sans-serif',
  '--a-mono': 'ui-monospace, monospace',
};

/** A value that can sit in a custom property without closing a rule or a style element. */
const safe = (v: string): string => v.replace(/[<>{};]/g, '').trim();

/** The palette as the Cockpit shows it now: each role's value from the page's computed tokens. */
export function readPalette(css: CSSStyleDeclaration): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [role, token] of Object.entries(PALETTE))
    out[role] = safe(css.getPropertyValue(token)) || (FALLBACK[role] as string);
  return out;
}

/** `--a-*: value;` for a palette, in the roles' own order. A name or a value that is not ours is dropped. */
export function paletteDeclarations(vars: Readonly<Record<string, string>>): string {
  return Object.entries(PALETTE)
    .map(([role]) => `${role}:${safe(vars[role] ?? (FALLBACK[role] as string))}`)
    .join(';');
}

/**
 * Defaults for a page that did not style itself. All of it is `:where()`, so specificity is zero and a page's own rule
 * wins; the elements a model leaves bare take the app's own look.
 */
export const HOUSE_STYLE = [
  ':where(*,*::before,*::after){box-sizing:border-box}',
  ':where(*){scrollbar-width:thin;scrollbar-color:var(--a-hair-2) transparent}',
  ':where([hidden]){display:none!important}',
  '::selection{background:color-mix(in srgb,var(--a-signal) 28%,transparent)}',
  ':where(h1,h2,h3,h4,h5,h6){margin:0 0 .5em;font-weight:650;line-height:1.25;color:var(--a-ink);text-wrap:balance}',
  ':where(h1){font-size:1.5em}:where(h2){font-size:1.25em}:where(h3){font-size:1.1em}:where(h4,h5,h6){font-size:1em}',
  ':where(p,ul,ol,dl,blockquote,pre,table,figure){margin:0 0 .75em}',
  ':where(small,figcaption,caption){font-size:.9em;color:var(--a-ink-3)}',
  ':where(a){color:var(--a-ink);text-decoration-line:underline;text-decoration-color:var(--a-hair-2);text-underline-offset:.2em}',
  ':where(a:hover){text-decoration-color:var(--a-ink)}',
  ':where(hr){border:0;border-top:1px solid var(--a-hair);margin:1em 0}',
  ':where(code,kbd,samp,pre){font-family:var(--a-mono);font-size:.92em}',
  ':where(pre){padding:.75em .9em;overflow:auto;background:var(--a-well);border:1px solid var(--a-hair);border-radius:var(--a-radius)}',
  ':where(:not(pre)>code,kbd){padding:.1em .35em;background:var(--a-well);border-radius:calc(var(--a-radius) * .5)}',
  ':where(button,input,select,textarea){font:inherit;color:var(--a-ink)}',
  ':where(button,[type=button],[type=submit],[type=reset]){padding:.4em .9em;background:var(--a-raise);border:1px solid var(--a-hair-2);border-radius:var(--a-radius);cursor:pointer;transition:background-color .12s ease,border-color .12s ease}',
  ':where(button:hover:not(:disabled)){background:var(--a-well)}',
  ':where(button:disabled,input:disabled,select:disabled,textarea:disabled){opacity:.5;cursor:not-allowed}',
  ':where(button.primary,button[data-primary]){background:var(--a-signal-fill);border-color:transparent;color:var(--a-on-signal)}',
  ':where(button.primary:hover:not(:disabled),button[data-primary]:hover:not(:disabled)){background:var(--a-signal-fill);filter:brightness(1.08)}',
  ':where(input:not([type=range],[type=checkbox],[type=radio],[type=color],[type=file]),select,textarea){padding:.4em .6em;background:var(--a-well);border:1px solid var(--a-hair-2);border-radius:var(--a-radius);max-width:100%}',
  ':where(textarea){resize:vertical;min-height:4.5em}',
  ':where(input::placeholder,textarea::placeholder){color:var(--a-ink-3)}',
  ':where(input[type=range]){width:100%;accent-color:var(--a-signal);cursor:pointer}',
  ':where(input[type=checkbox],input[type=radio],progress,meter){accent-color:var(--a-signal)}',
  ':where(label){color:var(--a-ink-2)}',
  ':where(button,input,select,textarea,summary,[tabindex]):focus-visible{outline:2px solid var(--a-signal);outline-offset:2px}',
  ':where(table){width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}',
  ':where(th,td){padding:.45em .7em;text-align:left;border-bottom:1px solid var(--a-hair);vertical-align:top}',
  ':where(th){font-weight:600;color:var(--a-ink-2);border-bottom-color:var(--a-hair-2)}',
  ':where(canvas,svg,img,video){max-width:100%}',
  ':where(canvas,img,video){height:auto}',
  ':where(canvas,svg){display:block}',
  ':where(details){margin:0 0 .75em}',
  ':where(summary){cursor:pointer;color:var(--a-ink-2)}',
].join('\n');
