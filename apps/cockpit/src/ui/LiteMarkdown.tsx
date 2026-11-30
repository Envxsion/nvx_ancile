/**
 * ------------------------------------------------------------------
 *  Title    |  Light markdown
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Short text that reads as formatted text: bold, italics,
 *           |  inline code, links, headings, lists and fenced code.
 *           |  Notes on the flow canvas and the Ctrl+K answer use it.
 *  How      |  A tiny renderer that builds React elements, never HTML,
 *           |  so nothing in a note can run or inject markup. Links are
 *           |  http(s) or mailto only and open in a new tab with
 *           |  rel="noopener noreferrer".
 *  Note     |  Deliberately small: a note or a bar answer is not a
 *           |  document. `leaf` draws the plain pieces (the bar turns
 *           |  [n] into a source chip there).
 * ------------------------------------------------------------------
 */

import type { ReactNode } from 'react';

const SAFE_URL = /^(https?:\/\/|mailto:)/i;

/** Draws a plain piece of text (no markup in it). */
export type Leaf = (text: string, key: string) => ReactNode[];
const asText: Leaf = (text) => [text];

/** Inline spans: `code`, **bold**, *italic* or _italic_, [text](url). */
export function inline(text: string, key = 'i', leaf: Leaf = asText): ReactNode[] {
  const out: ReactNode[] = [];
  // _italic_ only at word edges, so ANCILE_DATA_DIR and my_notes_2026.md keep their underscores (29 Nov).
  const re =
    /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*|(?<![A-Za-z0-9_])_[^_\s][^_]*_(?![A-Za-z0-9_]))|(\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  // biome-ignore lint/suspicious/noAssignInExpressions: the usual exec loop
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(...leaf(text.slice(last, m.index), `${key}-t${n}`));
    const tok = m[0];
    const k = `${key}-${n++}`;
    if (m[1]) out.push(<code key={k}>{tok.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k}>{inline(tok.slice(2, -2), k, leaf)}</strong>);
    else if (m[3]) out.push(<em key={k}>{inline(tok.slice(1, -1), k, leaf)}</em>);
    else {
      const [, label = '', url = ''] = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(tok) ?? [];
      out.push(
        SAFE_URL.test(url) ? (
          <a key={k} href={url} target="_blank" rel="noopener noreferrer">
            {inline(label, k, leaf)}
          </a>
        ) : (
          label
        ),
      );
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(...leaf(text.slice(last), `${key}-t${n}`));
  return out;
}

/** A line that opens a fenced code block: three or more backticks, then at most a language word (no backtick after). */
const FENCE = /^(\s*)`{3,}[^`]*$/;

/** Block structure: headings, bullet and numbered lists, fenced code, paragraphs. */
export function NoteMarkdown({
  text,
  leaf = asText,
  headingClass = 'fnote__h',
}: {
  text: string;
  leaf?: Leaf;
  /** The class a heading line gets (it is drawn as a paragraph: a short text has no outline). */
  headingClass?: string;
}) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let para: string[] = [];
  // An item is its lines: the first, then any detail line that came after a blank line (drawn on a line of its own).
  let list: { ordered: boolean; start: number; items: string[][]; gap: boolean } | null = null;
  // The lines of an open fence, and how far the fence itself was indented (taken off each line).
  let code: { indent: number; lines: string[] } | null = null;
  const flushPara = () => {
    if (para.length)
      blocks.push(<p key={`p${blocks.length}`}>{inline(para.join(' '), `p${blocks.length}`, leaf)}</p>);
    para = [];
  };
  const flushList = () => {
    if (!list) return;
    const at = blocks.length;
    const items = list.items.map((parts, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: list items have no identity but their place
      <li key={i}>
        {parts.flatMap((part, j) => [
          // biome-ignore lint/suspicious/noArrayIndexKey: nor have the lines of one item
          ...(j ? [<br key={`b${j}`} />] : []),
          ...inline(part, `l${at}-${i}-${j}`, leaf),
        ])}
      </li>
    ));
    blocks.push(
      list.ordered ? (
        // A list that picks up after a paragraph or a code block carries on from its own number.
        <ol key={`l${at}`} {...(list.start !== 1 && { start: list.start })}>
          {items}
        </ol>
      ) : (
        <ul key={`l${at}`}>{items}</ul>
      ),
    );
    list = null;
  };
  const flushCode = () => {
    if (!code) return;
    blocks.push(
      <pre key={`c${blocks.length}`}>
        <code>{code.lines.join('\n')}</code>
      </pre>,
    );
    code = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (code) {
      // Inside a fence every line is code as written: a `#` or `- ` there is not a heading or a bullet.
      if (/^\s*`{3,}$/.test(line)) flushCode();
      else code.lines.push(line.slice(Math.min(code.indent, line.length - line.trimStart().length)));
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      flushPara();
      flushList();
      code = { indent: fence[1]?.length ?? 0, lines: [] };
      continue;
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\s*(\d{1,9})[.)]\s+(.*)$/.exec(line);
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flushPara();
      // A list stays open over a blank line: the next line says whether it goes on. Closing it here made every
      // step of a loosely spaced list its own list, each numbered 1 (29 Nov).
      if (list) list.gap = true;
    } else if (heading) {
      flushPara();
      flushList();
      blocks.push(
        <p key={`h${blocks.length}`} className={headingClass}>
          {inline(heading[2] ?? '', `h${blocks.length}`, leaf)}
        </p>,
      );
    } else if (bullet || numbered) {
      flushPara();
      const ordered = !!numbered;
      if (list && list.ordered !== ordered) flushList();
      list ??= { ordered, start: numbered ? Number(numbered[1]) : 1, items: [], gap: false };
      list.items.push([(numbered ? numbered[2] : bullet?.[1]) ?? '']);
      list.gap = false;
    } else if (list && /^\s/.test(line)) {
      // An indented line under an item is more of that item, not the end of the list.
      const item = list.items[list.items.length - 1] ?? [];
      if (list.gap) item.push(line.trim());
      else item[item.length - 1] = `${item[item.length - 1] ?? ''} ${line.trim()}`;
      list.gap = false;
    } else {
      flushList();
      para.push(line.trim());
    }
  }
  flushPara();
  flushList();
  // A fence still open at the end (an answer that is still arriving) is drawn as code so far.
  flushCode();
  return <>{blocks}</>;
}
