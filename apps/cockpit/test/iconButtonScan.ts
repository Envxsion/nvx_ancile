/**
 * ------------------------------------------------------------------
 *  Title    |  Find icon-only buttons with no name
 *  Ref      |  Clarity pass (25 Nov) · clarityControls.test.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The lint behind "an icon-only button must say what it
 *           |  does": read a .tsx source and list every IconButton, a
 *           |  Button with `icon`, and a <button> whose only content
 *           |  is an <Icon> or an <svg>, that has no `label`,
 *           |  `aria-label`, `aria-labelledby` or `title`.
 *  How      |  A small scanner, not a parser: it finds each opening
 *           |  tag, walks to its end outside strings and braces, and
 *           |  looks at the attributes and, for a plain <button>, the
 *           |  body up to its closing tag. A spread ({...props}) is
 *           |  trusted, since the name may travel in it.
 *  Note     |  Reads source text only, so it needs no DOM and runs on
 *           |  every .tsx file under src and pro in a few ms.
 * ------------------------------------------------------------------
 */

export interface Unnamed {
  line: number;
  tag: string;
}

/** The index of the ">" that ends the opening tag starting at `from` (a "<"), outside strings and braces. */
function tagEnd(s: string, from: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let k = from + 1; k < s.length; k++) {
    const c = s[k];
    if (quote) {
      if (c === quote && s[k - 1] !== '\\') quote = null;
      continue;
    }
    if (depth > 0) {
      if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') depth++;
      else if (c === '}') depth--;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '>' && s[k - 1] !== '=') return k;
  }
  return -1;
}

const NAMED = /\b(label|aria-label|aria-labelledby|title)\s*=/;

/** Every icon-only button in this source that carries no name of its own. */
export function unnamedIconButtons(source: string): Unnamed[] {
  const out: Unnamed[] = [];
  const open = /<(IconButton|Button|button)(?=[\s>])/g;
  for (let m = open.exec(source); m; m = open.exec(source)) {
    const end = tagEnd(source, m.index);
    if (end < 0) continue;
    const tag = m[1] ?? '';
    const attrs = source.slice(m.index, end + 1);
    // `icon` as a bare attribute, outside any {expression}.
    const bare = attrs.replace(/\{[^}]*\}/g, '').replace(/"[^"]*"|'[^']*'/g, '');
    const iconProp = tag === 'Button' && /\sicon(?=[\s/>])/.test(bare);
    let iconOnly = false;
    if (!attrs.endsWith('/>') && tag !== 'IconButton') {
      const close = source.indexOf(`</${tag}>`, end);
      const body = close < 0 ? '' : source.slice(end + 1, close);
      const rest = body
        .replace(/<Icon\b[^>]*\/>/g, '')
        .replace(/<svg[\s\S]*?<\/svg>/g, '')
        .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
        .trim();
      iconOnly = /<Icon\b|<svg\b/.test(body) && rest === '';
    }
    if (!(tag === 'IconButton' || iconProp || iconOnly)) continue;
    if (NAMED.test(attrs) || /\{\.\.\./.test(attrs)) continue;
    out.push({ line: source.slice(0, m.index).split('\n').length, tag });
  }
  return out;
}
