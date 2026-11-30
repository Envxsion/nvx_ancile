/**
 * ------------------------------------------------------------------
 *  Title    |  Thread tags and answer bookmarks
 *  Ref      |  ROADMAP W2 · docs/api.md (Tags and bookmarks)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Tags you put on threads, and bookmarks you put on single
 *           |  answers, so both can be found again from Ctrl+K. One
 *           |  set of rules for what a tag is, used by Core, the
 *           |  Cockpit and (later) sync, so two computers never keep
 *           |  "Energy" and "energy" as two tags.
 *  How      |  Tags are short free words kept on the thread. Case is
 *           |  kept as first typed; two tags that differ only in case
 *           |  are one. PUT /threads/:id/tags sets a thread's tags;
 *           |  the bulk action "tag" adds and removes on many at once
 *           |  (its Undo is the bulk "revert" with the states it
 *           |  returned). A bookmark points at one answer; it lists
 *           |  with the thread's title and the answer's opening words.
 *  Note     |  Not the question rail's "kept as a note" mark: that is
 *           |  a note made from an answer. A bookmark is only a way
 *           |  back to the answer, and makes no note.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** Most tags one thread carries. */
export const THREAD_TAGS_MAX = 20;
/** Longest tag, in characters. */
export const THREAD_TAG_LENGTH = 40;
/** Longest note on a bookmark. */
export const BOOKMARK_NOTE_LENGTH = 200;
/** Most bookmarks one list returns. */
export const BOOKMARKS_PAGE = 200;

/** One tag's comparison key: case and surrounding spaces do not matter, inner runs of space are one. */
export const tagKey = (t: string): string => t.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-GB');

/**
 * Tags as typed into clean tags: split on commas and new lines, trimmed, a leading # dropped,
 * blank and repeated ones removed (the first spelling wins), each cut to THREAD_TAG_LENGTH.
 * Does not cut the count: callers decide what too many means.
 */
export function cleanTags(input: string | readonly string[]): string[] {
  const raw = typeof input === 'string' ? input.split(/[,\n]/) : input.flatMap((t) => t.split(/[,\n]/));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of raw) {
    const t = r.trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim().slice(0, THREAD_TAG_LENGTH).trim();
    // Control characters never make a tag (they would hide in a list and break a search).
    if (!t || /\p{Cc}/u.test(t)) continue;
    const k = tagKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

/** `tags` with `add` joined on and `remove` taken off, compared without case. Existing spellings are kept. */
export function editTags(
  tags: readonly string[],
  add: readonly string[],
  remove: readonly string[] = [],
): string[] {
  const gone = new Set(cleanTags(remove).map(tagKey));
  return cleanTags([...tags, ...cleanTags(add)]).filter((t) => !gone.has(tagKey(t)));
}

/** The same tags, whatever their order and case. */
export function sameTags(a: readonly string[], b: readonly string[]): boolean {
  const ka = new Set(cleanTags(a).map(tagKey));
  const kb = new Set(cleanTags(b).map(tagKey));
  return ka.size === kb.size && [...ka].every((k) => kb.has(k));
}

/**
 * Two computers' tags for one thread as one list (sync, Y4): everything either side has, the
 * spelling of `mine` kept when both have a tag, and a tag removed on one side only stays (a
 * removal does not travel without its own record). TODO(phase-6): Pro seam.
 */
export function mergeTags(mine: readonly string[], theirs: readonly string[]): string[] {
  return cleanTags([...mine, ...theirs]).slice(0, THREAD_TAGS_MAX);
}

const Tag = z
  .string()
  .min(1)
  .max(THREAD_TAG_LENGTH * 2);

/** PUT /threads/:id/tags: the thread's tags, whole. An empty list clears them. */
export const ThreadTagsRequest = z.object({ tags: z.array(Tag).max(THREAD_TAGS_MAX * 2) }).strict();
export type ThreadTagsRequest = z.infer<typeof ThreadTagsRequest>;

/** GET /tags: every tag in use on live threads, with how many carry it, most used first. */
export const TagCount = z.object({ tag: z.string(), count: z.number().int() });
export type TagCount = z.infer<typeof TagCount>;

/** A bookmark on one answer. */
export const AnswerBookmark = z.object({
  id: z.string(),
  thread_id: z.string(),
  message_id: z.string(),
  /** Your own words about it, if you added any. */
  note: z.string().nullable(),
  /** The thread's title now. */
  title: z.string(),
  /** The answer's opening words, for the list and for search. */
  excerpt: z.string(),
  /** The model that wrote the answer. */
  model_id: z.string().nullable(),
  notebook_id: z.string().nullable(),
  created_at: z.string(),
});
export type AnswerBookmark = z.infer<typeof AnswerBookmark>;

/** POST /threads/:id/bookmarks: bookmark one answer of the thread. A second bookmark of it returns the first. */
export const CreateBookmarkRequest = z
  .object({
    message_id: z.string().min(1).max(100),
    note: z.string().max(BOOKMARK_NOTE_LENGTH).nullable().optional(),
  })
  .strict();
export type CreateBookmarkRequest = z.infer<typeof CreateBookmarkRequest>;

/** GET /bookmarks: newest first; `q` matches the note, the title and the answer's text; `thread` narrows to one. */
export const BookmarkListQuery = z.object({
  q: z.string().max(200).optional(),
  thread: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(BOOKMARKS_PAGE).optional(),
});
export type BookmarkListQuery = z.infer<typeof BookmarkListQuery>;

/** How long a bookmark's excerpt is, in characters. */
export const BOOKMARK_EXCERPT = 160;

/** An answer's opening words, on one line, cut at a word near BOOKMARK_EXCERPT. */
export function excerptOf(text: string, max = BOOKMARK_EXCERPT): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).trimEnd()}…`;
}
