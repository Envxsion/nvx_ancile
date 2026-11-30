/**
 * ------------------------------------------------------------------
 *  Title    |  Diagram text: how wide a label is, and how it wraps
 *  Ref      |  roadmap DI1
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One estimate of how wide text draws, and one way of
 *           |  breaking a label into lines, so the Cockpit's layout and
 *           |  the checker's text-fit test can never disagree about
 *           |  whether a label fits its box.
 *  How      |  A width is the sum of a per-character width in em, by
 *           |  class of character (narrow, ordinary, capital, wide,
 *           |  full-width), times the font size, times a small safety
 *           |  factor so the estimate errs wide. wrapLabel breaks on
 *           |  spaces, splits a word that is wider than the line, and
 *           |  ends a label that is still too long with an ellipsis,
 *           |  saying it did.
 *  Note     |  No DOM and no fonts: the same answer in Core, in a test
 *           |  and in the browser.
 * ------------------------------------------------------------------
 */

/** The sizes both the layout and the checker use. All in diagram pixels. */
export const DIAGRAM_GEOMETRY = {
  font: 13,
  lineHeight: 17,
  nodeW: 184,
  nodeMinH: 46,
  padX: 12,
  padY: 11,
  /** The glyph column at a node's left edge, with its gap. */
  glyphW: 26,
  maxLines: 3,
  groupPad: 18,
  groupHead: 26,
  linkFont: 12,
  /** Room the layout leaves between nodes. */
  gapNode: 36,
  gapLayer: 72,
} as const;

/*
 * Characters that are not text to draw: control characters, and the ones that reorder or hide what is around
 * them (direction overrides and isolates). The three forms differ only in whether a line break and a tab are
 * allowed (a node's detail may hold them; a label, a title and a file name may not). One place, so the checker,
 * the export and the adapters refuse and remove exactly the same set.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is refused here
const NOT_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is refused here
const NOT_A_LINE = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is removed here
const NOT_TEXT_ALL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is removed here
const NOT_A_LINE_RUNS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/gu;

/** Text with a control or direction-override character in it (a line break and a tab are allowed). */
export const hasUnsafeText = (s: string): boolean => NOT_TEXT.test(s);
/** A line with any control or direction-override character in it, a line break and a tab included. */
export const hasUnsafeLine = (s: string): boolean => NOT_A_LINE.test(s);
/** The text without those characters (a line break and a tab stay). */
export const stripUnsafe = (s: string): string => s.replace(NOT_TEXT_ALL, '');
/** One plain line: every run of them becomes a space, and the ends are trimmed. */
export const plainLine = (s: string): string => s.replace(NOT_A_LINE_RUNS, ' ').trim();

/** Safety margin on every estimate: wider than the real font, so a fit here is a fit on screen. */
const SAFETY = 1.07;

/** Width of one character in em. */
export function charEm(ch: string): number {
  const c = ch.codePointAt(0) ?? 0;
  if (c === 0x20) return 0.28;
  if (c >= 0x2e80 && c <= 0xd7af) return 1; // CJK, Hangul
  if (c >= 0xf900 && c <= 0xfaff) return 1;
  if (c >= 0xff00 && c <= 0xffef) return 1; // full-width forms
  if (c >= 0x1f000) return 1.15; // emoji
  if ("ijlI|!'.,:;".includes(ch)) return 0.3;
  if ('ft()[]{}/\\-"`rJ'.includes(ch)) return 0.42;
  if ('mwMW@%&'.includes(ch)) return 0.88;
  if (c >= 0x41 && c <= 0x5a) return 0.68; // capitals
  if (c >= 0x30 && c <= 0x39) return 0.58;
  if (c >= 0x590 && c <= 0x8ff) return 0.6; // Hebrew, Arabic and their neighbours
  return 0.57;
}

/** How wide `s` draws at `px`, in diagram pixels. */
export function textWidth(s: string, px: number = DIAGRAM_GEOMETRY.font): number {
  let em = 0;
  for (const ch of s) em += charEm(ch);
  return em * px * SAFETY;
}

export interface Wrapped {
  lines: string[];
  /** True when the label was longer than the lines allow and ends in an ellipsis. */
  truncated: boolean;
  /** The widest line, in pixels. */
  width: number;
}

/** Cut `s` to the most characters that fit `maxWidth`, with an ellipsis when it had to be cut. */
function ellipsise(s: string, maxWidth: number, px: number): string {
  const chars = Array.from(s);
  while (chars.length > 0 && textWidth(`${chars.join('')}…`, px) > maxWidth) chars.pop();
  return `${chars.join('')}…`;
}

/** Break a label into at most `maxLines` lines no wider than `maxWidth`. */
export function wrapLabel(
  label: string,
  maxWidth: number,
  px: number = DIAGRAM_GEOMETRY.font,
  maxLines: number = DIAGRAM_GEOMETRY.maxLines,
): Wrapped {
  const words = label.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  const push = (s: string) => {
    lines.push(s);
    line = '';
  };
  for (const word of words) {
    const joined = line ? `${line} ${word}` : word;
    if (textWidth(joined, px) <= maxWidth) {
      line = joined;
      continue;
    }
    if (line) push(line);
    // A word wider than the line is split where it stops fitting.
    let rest = word;
    while (textWidth(rest, px) > maxWidth) {
      const chars = Array.from(rest);
      let n = chars.length - 1;
      while (n > 1 && textWidth(chars.slice(0, n).join(''), px) > maxWidth) n--;
      push(chars.slice(0, n).join(''));
      rest = chars.slice(n).join('');
    }
    line = rest;
  }
  if (line) lines.push(line);
  if (!lines.length) lines.push('');
  if (lines.length <= maxLines)
    return { lines, truncated: false, width: Math.max(...lines.map((l) => textWidth(l, px))) };
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = ellipsise(`${kept[maxLines - 1]} ${lines[maxLines] ?? ''}`.trim(), maxWidth, px);
  return { lines: kept, truncated: true, width: Math.max(...kept.map((l) => textWidth(l, px))) };
}

/** The width available to a node's text. */
export const NODE_TEXT_W: number =
  DIAGRAM_GEOMETRY.nodeW - 2 * DIAGRAM_GEOMETRY.padX - DIAGRAM_GEOMETRY.glyphW;

/** A node's box for a label: the standard width, as tall as its lines need. */
export function nodeBox(label: string): { w: number; h: number; lines: string[]; truncated: boolean } {
  const wrapped = wrapLabel(label, NODE_TEXT_W);
  const h = Math.max(
    DIAGRAM_GEOMETRY.nodeMinH,
    wrapped.lines.length * DIAGRAM_GEOMETRY.lineHeight + 2 * DIAGRAM_GEOMETRY.padY,
  );
  return { w: DIAGRAM_GEOMETRY.nodeW, h, lines: wrapped.lines, truncated: wrapped.truncated };
}
