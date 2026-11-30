/**
 * ------------------------------------------------------------------
 *  Title    |  How tall a message row will be
 *  Ref      |  UI glitch pass (25 Nov) · thread/LazyRow.tsx · ROADMAP P3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A message that is not drawn yet still takes room, and
 *           |  the room it takes should be the room it will need. A
 *           |  row was 180 px (the browser's guess for a skipped box),
 *           |  then the height of its raw words (57 to 312 px), then
 *           |  its real height (74 to 1,700 px): reading a long thread,
 *           |  everything under a row that came near moved by a screen
 *           |  or more as it drew (67 of 100 scroll steps in the check
 *           |  in scripts/check-thread-overlap.mjs).
 *  How      |  `estimateRowHeight` reads the message's own text the way
 *           |  it will be laid out: lines at the column's width, a
 *           |  block gap, a taller line for a table row, code at its
 *           |  own line height, a closed group of tool steps, an
 *           |  image at its own proportions. `rememberHeight` keeps
 *           |  what a row measured once it was really drawn, by
 *           |  message and column width, and `recalledHeight` gives it
 *           |  back: a row that was drawn once is never guessed again.
 *  Note     |  The numbers are the thread's own (read size 15.5 px on a
 *           |  25.6 px line, thread.css): re-fit them with the check
 *           |  script when the thread's type changes. An estimate is
 *           |  good to about 15%, which is a row's worth of shift
 *           |  once, where it was ten times a row.
 * ------------------------------------------------------------------
 */

import type { MessageView } from '../lib/types';

/** One line of reading text and what a character takes of the width. */
export const LINE_PX = 25.6;
const CHAR_PX = 6.6;
const BLOCK_GAP = 16;
const ITEM_GAP = 4.7;
const TABLE_ROW_PX = 34.5;
const CODE_LINE_PX = 20.4;
const CODE_FRAME_PX = 24;
const HEADING_PX = 52;
/** The foot (usage and time) and the space around the message. */
const ASSISTANT_EXTRA_PX = 46;
const TOOL_GROUP_PX = 44;
/** A turn of yours: the plate's padding, and the space above and below it. */
const USER_PLATE_PX = 18.7;
const USER_EXTRA_PX = 32;
const USER_LINE_PX = 23.3;
const USER_CLAMP_LINES = 12;
/** The clamp's own height is a little over its twelve lines (the fade and its "Show more"). */
const USER_CLAMP_PX = 11;
/** What a row is never taller or shorter than, so an estimate that is far out does no great harm. */
const MIN_PX = 48;
const MAX_PX = 6_000;

const clamp = (n: number) => Math.round(Math.min(MAX_PX, Math.max(MIN_PX, n)));

/** Characters in a line of the column, for reading text. */
const charsPerLine = (columnPx: number) => Math.max(24, Math.floor(columnPx / CHAR_PX));
const linesOf = (chars: number, perLine: number) => Math.max(1, Math.ceil(chars / perLine));

/** What a line's markdown draws: a link is its words, emphasis and code ticks are not drawn. */
const drawnLength = (line: string): number =>
  line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<https?:[^>]*>/g, 'link')
    .replace(/(\*\*|__|`|~~)/g, '')
    .replace(/(^|\W)[*_]([^*_]+)[*_](?=\W|$)/g, '$1$2').length;

/** The height of markdown text laid out in a column `columnPx` wide. */
export function markdownHeight(text: string, columnPx: number): number {
  const perLine = charsPerLine(columnPx);
  let px = 0;
  let fence = false;
  let codeLines = 0;
  let prevBlock = '';
  const closeCode = () => {
    if (codeLines || fence) px += CODE_FRAME_PX + codeLines * CODE_LINE_PX + BLOCK_GAP;
    codeLines = 0;
  };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    if (/^\s*(```|~~~)/.test(line)) {
      if (fence) {
        fence = false;
        closeCode();
      } else fence = true;
      prevBlock = 'code';
      continue;
    }
    if (fence) {
      codeLines += Math.max(1, Math.ceil(line.length / Math.max(24, Math.floor(columnPx / 7.4))));
      continue;
    }
    if (!line.trim()) {
      prevBlock = '';
      continue;
    }
    let block: string;
    if (/^#{1,6}\s/.test(line)) {
      px += HEADING_PX;
      block = 'heading';
    } else if (/^\s*\|/.test(line)) {
      // The rule under a table's header is not a row.
      if (!/^\s*\|[\s:|-]+\|?\s*$/.test(line)) px += TABLE_ROW_PX;
      block = 'table';
    } else if (/^\s*([-*+]|\d+[.)])\s/.test(line)) {
      // A nested item is narrower by its indent.
      const indent = /^\s*/.exec(line)?.[0].length ?? 0;
      px += linesOf(drawnLength(line.trim()), perLine - Math.floor(indent / 2) * 2) * LINE_PX + ITEM_GAP;
      block = 'list';
    } else if (/^\s*>/.test(line)) {
      px += linesOf(drawnLength(line), perLine - 4) * LINE_PX + (prevBlock === 'quote' ? 0 : ITEM_GAP);
      block = 'quote';
    } else {
      px += linesOf(drawnLength(line), perLine) * LINE_PX;
      block = 'paragraph';
    }
    // A new kind of block opens with a gap; the lines of one list, table or quote run on.
    if (block !== prevBlock && block !== 'heading') px += BLOCK_GAP;
    prevBlock = block;
  }
  closeCode();
  return px;
}

/** A guess at the height of a message's row, in px, for a column `columnPx` wide. */
export function estimateRowHeight(m: MessageView, columnPx: number): number {
  const parts = m.parts;
  if (m.role === 'user') {
    const chars = textOf(m, parts).length;
    // A long paste is clamped to a dozen lines; your plate is at most 66 characters wide.
    const wanted = linesOf(chars, Math.min(66, charsPerLine(columnPx)));
    const lines = Math.min(USER_CLAMP_LINES, wanted);
    return clamp(lines * USER_LINE_PX + USER_PLATE_PX + USER_EXTRA_PX + (wanted > lines ? USER_CLAMP_PX : 0));
  }
  let px = ASSISTANT_EXTRA_PX;
  if (!parts?.length) return clamp(px + markdownHeight(textOf(m, parts), columnPx));
  let text = '';
  let inTools = false;
  const flush = () => {
    if (text) px += markdownHeight(text, columnPx);
    text = '';
  };
  for (const p of parts) {
    if (p.type === 'text') {
      inTools = false;
      text += `${text ? '\n\n' : ''}${p.text}`;
    } else if (p.type === 'tool_call') {
      flush();
      // A run of steps is one closed group, however many steps it holds.
      if (!inTools) px += TOOL_GROUP_PX;
      inTools = true;
    } else if (p.type === 'image') {
      flush();
      inTools = false;
      const w = p.width && p.width > 0 ? p.width : 640;
      const h = p.height && p.height > 0 ? p.height : 320;
      px += Math.min(h, (h * columnPx) / w) + 12;
    } else if (p.type === 'file') {
      flush();
      inTools = false;
      px += 56;
    }
  }
  flush();
  return clamp(px);
}

/** The words of a message, whichever shape it is held in. */
function textOf(m: MessageView, parts: MessageView['parts']): string {
  if (parts?.length) return parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n\n');
  return m.blocks
    .map((b) =>
      b.kind === 'h'
        ? b.text
        : b.kind === 'ul'
          ? b.items.map((i) => i.map((s) => s.text).join('')).join('\n')
          : b.spans.map((s) => s.text).join(''),
    )
    .join('\n');
}

/* ---- what a row measured once it was drawn ----------------------------------------------------- */

const KEEP = 4_000;
const measured = new Map<string, number>();
/** Heights depend on the column's width; a few pixels either way make no difference. */
const keyOf = (id: string, columnPx: number) => `${id}@${Math.round(columnPx / 24)}`;

/** Remember how tall a drawn row really was. */
export function rememberHeight(id: string, columnPx: number, px: number): void {
  if (!(px > 0)) return;
  const k = keyOf(id, columnPx);
  measured.delete(k);
  measured.set(k, Math.round(px));
  // Oldest first out, so a very long read never holds more than it can use.
  if (measured.size > KEEP) measured.delete(measured.keys().next().value as string);
}

/** What a row measured when it was last drawn in a column this wide, if it ever was. */
export const recalledHeight = (id: string, columnPx: number): number | undefined =>
  measured.get(keyOf(id, columnPx));

/** Forget every measured height (tests). */
export const forgetHeights = (): void => measured.clear();
