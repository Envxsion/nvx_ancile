/**
 * ------------------------------------------------------------------
 *  Title    |  Notes as a source: paragraphs and their ids
 *  Ref      |  NK2b · spec NK2b · DESIGN.md Notes
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  An answer that used a note says "Note title, ¶3", and
 *           |  that citation opens the note at its third paragraph.
 *           |  Core (which passages to give a model, whether a cited
 *           |  paragraph still says the same) and the Cockpit (where
 *           |  to put the cursor) must count paragraphs the same way,
 *           |  so the count lives here.
 *  How      |  A paragraph is a block of text between blank lines. A
 *           |  fenced code block is one block, blank lines inside it
 *           |  included. A heading on its own line is not counted: it
 *           |  is the heading of the paragraphs after it. Numbers
 *           |  start at 1. Offsets are into the note's own text.
 *           |  A passage from a note has the chunk id
 *           |  `note:<note id>:<paragraph>`.
 *  Note     |  Pure and synchronous. `NoteContext` is the level a
 *           |  notebook's notes have as a source: `own` (the default:
 *           |  its own turns), `linked` (also notebooks that link it)
 *           |  or `off`.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** Which turns may read a notebook's notes as a source. */
export const NoteContext = z.enum(['own', 'linked', 'off']);
export type NoteContext = z.infer<typeof NoteContext>;

export interface NoteParagraph {
  /** 1-based, headings not counted. */
  n: number;
  /** Start and end (exclusive) of the paragraph in the note's text. */
  start: number;
  end: number;
  text: string;
  /** The headings above it, outermost first (text without the # marks). */
  headings: string[];
}

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s{0,3}(```|~~~)/;

/** The paragraphs of a note's text, in order. */
export function paragraphsOf(text: string): NoteParagraph[] {
  const out: NoteParagraph[] = [];
  const headings: { level: number; text: string }[] = [];
  let start = -1;
  let end = 0;
  let fence: string | null = null;
  let at = 0;
  const flush = () => {
    if (start < 0) return;
    const body = text.slice(start, end);
    if (body.trim())
      out.push({ n: out.length + 1, start, end, text: body, headings: headings.map((h) => h.text) });
    start = -1;
  };
  for (const line of text.split('\n')) {
    const lineStart = at;
    at += line.length + 1;
    const lineEnd = lineStart + line.length;
    const fenceHere = FENCE.exec(line);
    if (fence) {
      end = lineEnd;
      if (fenceHere && fenceHere[1] === fence) fence = null;
      continue;
    }
    if (fenceHere) {
      if (start < 0) start = lineStart;
      fence = fenceHere[1] ?? null;
      end = lineEnd;
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const h = HEADING.exec(line);
    if (h && start < 0) {
      const level = (h[1] ?? '#').length;
      while (headings.length && (headings.at(-1)?.level ?? 0) >= level) headings.pop();
      headings.push({ level, text: h[2] ?? '' });
      continue;
    }
    if (start < 0) start = lineStart;
    end = lineEnd;
  }
  flush();
  return out;
}

/** The id of a passage from a note's paragraph. */
export const noteChunkId = (noteId: string, paragraph: number): string => `note:${noteId}:${paragraph}`;

/** The note and paragraph a chunk id names; null for any other kind of id. */
export function parseNoteChunk(chunkId: string): { note_id: string; paragraph: number } | null {
  const m = /^note:([A-Za-z0-9_-]+):(\d{1,6})$/.exec(chunkId);
  const paragraph = m ? Number(m[2]) : 0;
  return m?.[1] && paragraph > 0 ? { note_id: m[1], paragraph } : null;
}

/** "Note title, ¶3": how a citation of a paragraph reads. */
export const paragraphLabel = (title: string, paragraph: number): string => `${title}, ¶${paragraph}`;
