/**
 * ------------------------------------------------------------------
 *  Title    |  Links written in a note
 *  Ref      |  NK1a (links work across kinds)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read the links out of a note's text: `[[Title]]` for
 *           |  another note by its title, and kind chips for a thing
 *           |  that is not a note: `[[thread:thr_…]]`,
 *           |  `[[source:src_…]]`, `[[task:…]]`, `[[pr:owner/repo#12]]`
 *           |  and `[[note:not_…]]`.
 *  How      |  extractLinks() is the one reader; the notes service is
 *           |  the one caller, and writes what it finds to the one
 *           |  edge table. A chip holds a kind and an id only: the
 *           |  name is read live when someone looks, and reading it
 *           |  checks that they may.
 *  Note     |  Links inside code (fenced or inline) are not links.
 *           |  `[[Title#Heading]]` and `[[Title|shown as]]` link to
 *           |  Title. The same target twice is one link.
 * ------------------------------------------------------------------
 */

import { NoteLinkKind } from '@nvx/contracts';

export interface FoundLink {
  kind: NoteLinkKind;
  /** The id a chip names; null for a `[[Title]]`, which is matched to a note by title. */
  id: string | null;
  /** What was written between the brackets (without any heading or alias part). */
  text: string;
}

const FENCE = /^(```|~~~)[^\n]*\n[\s\S]*?(?:\n\1[^\n]*(?=\n|$)|$)/gm;
const INLINE = /`[^`\n]*`/g;
const LINK = /\[\[([^[\]\n|]+?)(?:\|[^[\]\n]*)?\]\]/g;

/** The links in a note's text, in the order first written, each target once. */
export function extractLinks(text: string): FoundLink[] {
  const plain = text.replace(FENCE, '').replace(INLINE, '');
  const out: FoundLink[] = [];
  const seen = new Set<string>();
  for (const m of plain.matchAll(LINK)) {
    const target = (m[1] ?? '').trim();
    if (!target) continue;
    const colon = target.indexOf(':');
    const kind = colon > 0 ? NoteLinkKind.safeParse(target.slice(0, colon).toLowerCase()) : null;
    const id = kind?.success ? target.slice(colon + 1).trim() : '';
    const found: FoundLink =
      kind?.success && id
        ? { kind: kind.data, id, text: target }
        : { kind: 'note', id: null, text: (target.split('#')[0] ?? '').trim() };
    const key = `${found.kind}:${found.id ?? found.text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(found);
  }
  return out;
}

/** A short line of the text around the first link to `target`, for a backlink's excerpt. */
export function excerptAround(text: string, target: string, width = 100): string {
  const i = text.toLowerCase().indexOf(`[[${target.toLowerCase()}`);
  const at = i < 0 ? 0 : i;
  const from = Math.max(0, at - Math.floor(width / 2));
  return text
    .slice(from, from + width)
    .replace(/\s+/g, ' ')
    .trim();
}
