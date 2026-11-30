/**
 * ------------------------------------------------------------------
 *  Title    |  A citation of a page on the web
 *  Ref      |  NW1 · docs/search.md (One list of sources)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  An answer's [n] can name a page on the web (found by
 *           |  the model's own search or by NVX Ancile's), not a
 *           |  passage in a notebook. Such a citation has an address;
 *           |  its chip opens the page, and its card shows the title
 *           |  and the address and nothing of the page's text.
 *  How      |  Pure helpers over the citation part. `webAddress` says
 *           |  whether a citation is a web page the Cockpit opens (an
 *           |  http or https address, through the same classifier as
 *           |  every link); `addressWords` is the address as a reader
 *           |  says it (no scheme, no www, no trailing slash).
 *  Note     |  The page opens in a new tab with no opener, so the
 *           |  page cannot reach back into the Cockpit.
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';
import { classifyLink } from '../lib/links';

type Ref = Extract<Part, { type: 'citation_ref' }>;

/** The address a web citation opens, or null for a citation of a notebook's passage (or an unsafe address). */
export function webAddress(ref: Pick<Ref, 'url'> | undefined): string | null {
  const url = ref?.url;
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const link = classifyLink(url, typeof location === 'undefined' ? '' : location.origin);
  return link.kind === 'external' ? link.href : null;
}

/** An address as a reader says it: example.org/guide/start. */
export function addressWords(url: string): string {
  return url
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/+$/, '');
}

/** Open a page the answer cites, in a new tab. */
export function openWebPage(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}
