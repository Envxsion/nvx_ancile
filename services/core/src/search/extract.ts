/**
 * ------------------------------------------------------------------
 *  Title    |  A page, read into text
 *  Ref      |  WB2 §3 (Reading pages) · research search-layer.md §3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Readable text, title, date and author from a page's
 *           |  HTML, saying which method gave each field, and whether
 *           |  the page needs scripts or a sign-in to show its text.
 *  How      |  Structured data first (JSON-LD, then Open Graph and
 *           |  meta tags, then <time>), then the page's own markup,
 *           |  then a date in the address. The text: scripts, styles,
 *           |  navigation, headers, footers, asides and forms removed;
 *           |  <article>, else <main>, else the body; blocks become
 *           |  lines, and lines that are only links or a few words of
 *           |  chrome are dropped.
 *  Note     |  Our own heuristic, small and dependency-free.
 *           |  TODO(phase-5): hand the HTML to Knowledge, which already
 *           |  reads web sources with readability-lxml, for a second
 *           |  opinion when it is running (WB2 §3 names trafilatura
 *           |  and htmldate there; a product decision).
 *           |  The text is data from a stranger, whatever it says.
 * ------------------------------------------------------------------
 */

import type { WebPage } from '@nvx/contracts';
import { decodeEntities, isoDate, plain } from './engine';

export interface Extracted {
  title: string | null;
  text: string;
  published: string | null;
  author: string | null;
  from: WebPage['from'];
  /** The page shows little or no text without running its scripts. */
  needsScript: boolean;
  /** The page asks for a sign-in (a password field and little else). */
  needsSignIn: boolean;
}

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? '') : null;
};

/** The content of the first <meta> whose property or name is one of `keys`. */
function meta(html: string, keys: string[]): string | null {
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = (attr(tag, 'property') ?? attr(tag, 'name') ?? attr(tag, 'itemprop') ?? '').toLowerCase();
    if (keys.includes(key)) {
      const v = attr(tag, 'content');
      if (v?.trim()) return v.trim();
    }
  }
  return null;
}

/** Every JSON-LD object on the page, flattened (graphs and lists opened). */
function jsonLd(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 4 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      return;
    }
    const o = v as Record<string, unknown>;
    out.push(o);
    if (o['@graph']) walk(o['@graph'], depth + 1);
  };
  for (const m of html.matchAll(
    /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi,
  ))
    try {
      walk(JSON.parse(m[1] as string), 0);
    } catch {
      // A broken block is skipped; the next method answers.
    }
  return out;
}

const ARTICLE = /^(Article|NewsArticle|BlogPosting|ScholarlyArticle|Report|TechArticle|WebPage|Blog|Review)$/;

const nameOf = (v: unknown): string | null => {
  if (typeof v === 'string') return plain(v, 160) || null;
  if (Array.isArray(v)) {
    const names = v.map(nameOf).filter((x): x is string => !!x);
    return names.length ? names.slice(0, 4).join(', ') : null;
  }
  if (v && typeof v === 'object') return nameOf((v as Record<string, unknown>).name);
  return null;
};

/** Strip whole elements (with their contents). */
const drop = (html: string, tags: string[]) =>
  tags.reduce((h, t) => h.replace(new RegExp(`<${t}\\b[\\s\\S]*?</${t}\\s*>`, 'gi'), ' '), html);

const BLOCK =
  /<\/?(p|div|section|article|main|br|li|ul|ol|h[1-6]|tr|table|blockquote|pre|dd|dt|figcaption)\b[^>]*>/gi;

/** The page's readable text, one block per line. */
export function readableText(html: string): string {
  let h = html.replace(/<!--[\s\S]*?-->/g, ' ');
  h = drop(h, ['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'head', 'canvas', 'select']);
  const pick = (tag: string) => {
    const all = [...h.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}\\s*>`, 'gi'))].map(
      (m) => m[1] as string,
    );
    return all.length ? all.sort((a, b) => b.length - a.length)[0] : undefined;
  };
  let body = pick('article') ?? pick('main') ?? /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(h)?.[1] ?? h;
  body = drop(body, ['nav', 'header', 'footer', 'aside', 'form', 'button']);
  const lines = body
    .replace(/<h[1-6]\b[^>]*>/gi, '\n\n')
    .replace(BLOCK, '\n')
    .replace(/<[^>]+>/g, ' ')
    .split('\n')
    .map((l) => decodeEntities(l).replace(/\s+/g, ' ').trim());
  const kept: string[] = [];
  for (const l of lines) {
    if (!l) {
      if (kept.length && kept[kept.length - 1] !== '') kept.push('');
      continue;
    }
    // A line of two or three words with no full stop is usually chrome ("Share", "Read more").
    if (l.split(' ').length < 4 && !/[.!?:]$/.test(l) && l.length < 30) continue;
    kept.push(l);
  }
  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const URL_DATE = /\/(20\d{2}|19\d{2})[/-](0[1-9]|1[0-2])(?:[/-](0[1-9]|[12]\d|3[01]))?\//;

export function extractPage(html: string, url: string): Extracted {
  const ld = jsonLd(html);
  const article =
    ld.find((o) => typeof o['@type'] === 'string' && ARTICLE.test(o['@type'] as string)) ?? ld[0];

  let title: string | null = null;
  let titleFrom: Extracted['from']['title'] = 'none';
  const ldTitle = article ? plain(article.headline ?? article.name, 300) : '';
  if (ldTitle) [title, titleFrom] = [ldTitle, 'json-ld'];
  else {
    const m = meta(html, ['og:title', 'twitter:title']);
    if (m) [title, titleFrom] = [plain(m, 300), 'meta'];
    else {
      const t =
        plain(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '', 300) ||
        plain(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '', 300);
      if (t) [title, titleFrom] = [t, 'html'];
    }
  }

  let published: string | null = null;
  let dateFrom: Extracted['from']['published'] = 'none';
  const ldDate = article ? isoDate(article.datePublished ?? article.dateCreated) : null;
  if (ldDate) [published, dateFrom] = [ldDate, 'json-ld'];
  else {
    const m = isoDate(
      meta(html, [
        'article:published_time',
        'og:published_time',
        'date',
        'dc.date',
        'citation_publication_date',
        'datepublished',
      ]),
    );
    if (m) [published, dateFrom] = [m, 'meta'];
    else {
      const t = /<time\b[^>]*>/i.exec(html)?.[0];
      const d = t ? isoDate(attr(t, 'datetime')) : null;
      if (d) [published, dateFrom] = [d, 'time'];
      else {
        const u = URL_DATE.exec(url);
        if (u) [published, dateFrom] = [[u[1], u[2], u[3]].filter(Boolean).join('-'), 'url'];
      }
    }
  }

  let author: string | null = null;
  let authorFrom: Extracted['from']['author'] = 'none';
  const ldAuthor = article ? nameOf(article.author) : null;
  if (ldAuthor) [author, authorFrom] = [ldAuthor, 'json-ld'];
  else {
    const m = meta(html, ['author', 'article:author', 'citation_author', 'dc.creator', 'twitter:creator']);
    if (m && !/^https?:/i.test(m)) [author, authorFrom] = [plain(m, 160), 'meta'];
    else {
      const a = /<a\b[^>]*rel=["']?author["']?[^>]*>([\s\S]*?)<\/a>/i.exec(html)?.[1];
      if (a && plain(a, 160)) [author, authorFrom] = [plain(a, 160), 'html'];
    }
  }

  const text = readableText(html);
  const scripts = (html.match(/<script\b/gi) ?? []).length;
  const noscriptSays = /<noscript\b[\s\S]*?(enable|turn on|requires?)\s+javascript/i.test(html);
  const appShell = /<div\b[^>]*id=["'](root|app|__next|__nuxt)["'][^>]*>\s*<\/div>/i.test(html);
  const needsScript = text.length < 200 && (noscriptSays || appShell || scripts >= 5);
  const password = /<input\b[^>]*type=["']?password/i.test(html);
  const needsSignIn = password && text.length < 600;

  return {
    title,
    text,
    published,
    author,
    from: { title: titleFrom, published: dateFrom, author: authorFrom },
    needsScript,
    needsSignIn,
  };
}
