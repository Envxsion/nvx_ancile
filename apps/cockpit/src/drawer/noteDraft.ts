/**
 * ------------------------------------------------------------------
 *  Title    |  Unsaved note text
 *  Ref      |  NB3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Words you wrote that Core did not take (it could not
 *           |  be reached, or the note had newer text) are never
 *           |  lost: they are kept here until a save goes through,
 *           |  and come back when you open the note again, even after
 *           |  a reload.
 *  How      |  One entry per note, in memory and in this browser's
 *           |  storage. It records the revision and the text the
 *           |  draft started from, so a later merge can tell what you
 *           |  changed. Written when a save fails or is refused and
 *           |  when the editor closes with unsaved words; removed when
 *           |  a save succeeds or you choose the newer text.
 *  Note     |  Storage may be blocked or full: every call is guarded,
 *           |  and the memory copy still holds for this visit.
 * ------------------------------------------------------------------
 */

export interface NoteDraft {
  title: string;
  body: string;
  /** The revision, title and text the draft started from. */
  base: { revision: number; title: string; content: string };
}

const KEY = (id: string) => `nvx.ancile.note-draft:${id}`;
const memory = new Map<string, NoteDraft>();

const valid = (d: unknown): d is NoteDraft => {
  const x = d as NoteDraft | null;
  return (
    !!x &&
    typeof x.title === 'string' &&
    typeof x.body === 'string' &&
    !!x.base &&
    typeof x.base.revision === 'number' &&
    typeof x.base.title === 'string' &&
    typeof x.base.content === 'string'
  );
};

export function readDraft(noteId: string): NoteDraft | null {
  const m = memory.get(noteId);
  if (m) return m;
  try {
    const raw = localStorage.getItem(KEY(noteId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (valid(parsed)) {
      memory.set(noteId, parsed);
      return parsed;
    }
  } catch {
    /* storage is blocked or the entry is unreadable: no draft */
  }
  return null;
}

export function keepDraft(noteId: string, draft: NoteDraft): void {
  memory.set(noteId, draft);
  try {
    localStorage.setItem(KEY(noteId), JSON.stringify(draft));
  } catch {
    /* full or blocked: the copy in memory still holds for this visit */
  }
}

export function dropDraft(noteId: string): void {
  memory.delete(noteId);
  try {
    localStorage.removeItem(KEY(noteId));
  } catch {
    /* nothing to remove */
  }
}
