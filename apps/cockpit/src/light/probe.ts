/**
 * ------------------------------------------------------------------
 *  Title    |  Reading a theme off the page
 *  Ref      |  ST1 §13 (ST1e) · packages/aperture/src/tokens
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The handover needs both themes' tokens at once, but only
 *           |  one is on screen. This reads the other one without
 *           |  showing it, for any pair of themes, through the page's
 *           |  own style sheets: nothing about a theme is written down
 *           |  a second time.
 *  How      |  Every rule that sets a custom property for the root
 *           |  element (the worlds, the looks, and what a person's
 *           |  accent, ground tint, contrast and gilt choices change) is
 *           |  copied once into a sheet whose subject is `.lc-probe`
 *           |  instead of `:root`, at the same specificity. A hidden
 *           |  element with the document's own data-* attributes, but
 *           |  the world and look asked for, then has exactly the
 *           |  tokens <html> would have. It is created, read and
 *           |  removed in one task, so it is never painted.
 *  Note     |  Only the root-subject custom-property rules are copied
 *           |  (a selector with a descendant or a sibling is not about
 *           |  the root). Reading is a style recalculation of one small
 *           |  element, not of the page.
 * ------------------------------------------------------------------
 */

import { type Tokens, tokensFrom } from './tokens';

let sheet: CSSStyleSheet | null = null;
let sheetFor = '';

/** The selectors whose subject is the root element itself. */
const rootSubject = (sel: string) => !/[\s>+~]/.test(sel.replace(/\([^)]*\)/g, ''));

function collect(doc: Document): string[] {
  const out: string[] = [];
  const visit = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule) {
        const sels = rule.selectorText.split(',').map((s) => s.trim());
        const mine = sels.filter((s) => (s.includes(':root') || s.startsWith('[data-')) && rootSubject(s));
        if (!mine.length) continue;
        let custom = false;
        for (let i = 0; i < rule.style.length; i++) if (rule.style[i]?.startsWith('--')) custom = true;
        if (!custom) continue;
        out.push(`${mine.map((s) => s.replace(/:root/g, '.lc-probe')).join(',')}{${rule.style.cssText}}`);
      } else if (rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule) visit(rule.cssRules);
    }
  };
  for (const s of Array.from(doc.styleSheets)) {
    try {
      visit(s.cssRules);
    } catch {
      /* a sheet from another origin cannot be read: it holds no tokens of ours */
    }
  }
  return out;
}

/** The root-subject custom-property rules, copied for the probe. Built once for a given set of sheets. */
function probeSheet(doc: Document): CSSStyleSheet | null {
  const key = String(doc.styleSheets.length);
  if (sheet && sheetFor === key) return sheet;
  try {
    const s = new CSSStyleSheet();
    s.replaceSync(collect(doc).join('\n'));
    const rest = doc.adoptedStyleSheets.filter((x) => x !== sheet);
    doc.adoptedStyleSheets = [...rest, s];
    sheet = s;
    sheetFor = key;
    return s;
  } catch {
    return null;
  }
}

/** The data-* attributes a person's choices put on <html>, which the probe must share. */
const SHARED = ['accent', 'tint', 'contrast', 'gilt', 'edition', 'material', 'fx', 'fid'];

/**
 * A theme's tokens as the page would draw them: `world` is data-theme (light or dark), `look` data-look.
 * Returns null where the page has no style sheet this can read (the caller keeps what it has).
 */
export function readTheme(world: 'light' | 'dark', look: string, doc: Document = document): Tokens | null {
  if (!probeSheet(doc)) return null;
  const root = doc.documentElement;
  const el = doc.createElement('div');
  el.className = 'lc-probe';
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = 'position:fixed;left:-9999px;top:0;width:0;height:0;overflow:hidden;visibility:hidden';
  for (const k of SHARED) if (root.dataset[k] !== undefined) el.dataset[k] = root.dataset[k];
  el.dataset.theme = world;
  el.dataset.look = look;
  doc.body.appendChild(el);
  try {
    const cs = getComputedStyle(el);
    // The probe inherits the page's own inline overrides for anything no rule sets: the tokens read are the rules'.
    return tokensFrom((p) => cs.getPropertyValue(p).trim() || undefined);
  } finally {
    el.remove();
  }
}
