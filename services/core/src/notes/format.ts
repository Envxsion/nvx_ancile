/**
 * ------------------------------------------------------------------
 *  Title    |  The note file: front matter and text
 *  Ref      |  NK1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A note is markdown any program can open. Above the text
 *           |  sits YAML front matter: id, title, tags, created,
 *           |  updated, and for notes made from an answer the kind and
 *           |  the message it came from, and `inbox: true` while a
 *           |  note an agent made waits in the Inbox (NK2a).
 *  How      |  parseNoteFile() splits the two and keeps every front
 *           |  matter key it does not know (Obsidian's aliases and
 *           |  cssclasses) in `extra`; renderNoteFile() writes the
 *           |  known keys first, then the extras, then the text as
 *           |  given. A file with no front matter reads as text with
 *           |  nothing known about it. CRLF files read the same.
 *  Note     |  The text after the front matter is never reformatted:
 *           |  what the person typed is what is stored.
 * ------------------------------------------------------------------
 */

import { parse, stringify } from 'yaml';

export interface NoteFront {
  id: string | null;
  title: string | null;
  tags: string[];
  created: string | null;
  updated: string | null;
  kind: 'human' | 'ai';
  pinned: boolean;
  /** An agent made this note and you have not filed or kept it yet: it sits in the notebook's Inbox (NK2a). */
  inbox: boolean;
  from_message: string | null;
  /** Front matter this module does not own, kept as another program wrote it. */
  extra: Record<string, unknown>;
}

const KNOWN = new Set([
  'id',
  'title',
  'tags',
  'created',
  'updated',
  'kind',
  'pinned',
  'from_message',
  'inbox',
]);
const FRONT = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

const empty = (): NoteFront => ({
  id: null,
  title: null,
  tags: [],
  created: null,
  updated: null,
  kind: 'human',
  pinned: false,
  inbox: false,
  from_message: null,
  extra: {},
});

/** Split a file into its front matter and its text. */
export function parseNoteFile(raw: string): { front: NoteFront; body: string } {
  // Notepad and some editors put a byte order mark first; it is not part of the note.
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const m = FRONT.exec(text);
  if (!m) return { front: empty(), body: text };
  let data: unknown;
  try {
    data = parse(m[1] ?? '');
  } catch {
    // Front matter that is not valid YAML is left in the text, so nothing is lost.
    return { front: empty(), body: text };
  }
  if (data === null || data === undefined) return { front: empty(), body: text.slice(m[0].length) };
  if (typeof data !== 'object' || Array.isArray(data)) return { front: empty(), body: text };
  const o = data as Record<string, unknown>;
  const tags = Array.isArray(o.tags)
    ? o.tags.filter((t): t is string => typeof t === 'string')
    : typeof o.tags === 'string'
      ? o.tags
          .split(/[,\s]+/)
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (!KNOWN.has(k)) extra[k] = v;
  return {
    front: {
      id: str(o.id),
      title: str(o.title),
      tags,
      created: o.created instanceof Date ? o.created.toISOString() : str(o.created),
      updated: o.updated instanceof Date ? o.updated.toISOString() : str(o.updated),
      kind: o.kind === 'ai' ? 'ai' : 'human',
      pinned: o.pinned === true,
      inbox: o.inbox === true,
      from_message: str(o.from_message),
      extra,
    },
    body: text.slice(m[0].length),
  };
}

/** The file for a note: front matter (known keys first), then the text exactly as given. */
export function renderNoteFile(front: NoteFront, body: string): string {
  const head: Record<string, unknown> = {};
  if (front.id) head.id = front.id;
  head.title = front.title ?? '';
  if (front.tags.length) head.tags = front.tags;
  if (front.created) head.created = front.created;
  if (front.updated) head.updated = front.updated;
  if (front.kind !== 'human') head.kind = front.kind;
  if (front.pinned) head.pinned = true;
  if (front.inbox) head.inbox = true;
  if (front.from_message) head.from_message = front.from_message;
  for (const [k, v] of Object.entries(front.extra)) if (!KNOWN.has(k)) head[k] = v;
  return `---\n${stringify(head, { lineWidth: 0 })}---\n${body}`;
}
