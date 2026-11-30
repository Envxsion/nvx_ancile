/**
 * ------------------------------------------------------------------
 *  Title    |  A note being written
 *  Ref      |  NB3 · services/core/src/notebooks/note-edit.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Keep what you type in a note safe. It saves itself
 *           |  800 ms after you stop, says so quietly (Saving, Saved,
 *           |  Not saved), and never loses your words: when Core
 *           |  cannot be reached they stay in the editor and in a
 *           |  draft kept for the next visit; when Core refuses
 *           |  because the note has newer text (an agent, another
 *           |  window), you get a merge of the two, and nothing is
 *           |  written over.
 *  How      |  Every save names the revision your text started
 *           |  from. The editor holds that start (revision, title,
 *           |  text) as `base`: a save that goes through makes the
 *           |  saved note the new base; a refused one hands back the
 *           |  note as it is, and the merge (drawer/NoteMerge.tsx)
 *           |  takes your text, the base and the newer note. Saves
 *           |  go one at a time, each from the latest base. A note
 *           |  that changes under an editor with nothing unsaved is
 *           |  simply shown as it is now.
 *  Note     |  Nothing here ticks at rest: a timer runs only while
 *           |  there are unsaved words, and a failed save waits for
 *           |  your next keystroke or Try again instead of retrying
 *           |  on its own.
 * ------------------------------------------------------------------
 */

import type { Note } from '@nvx/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { saveNoteWords } from '../lib/notebooks';
import { notify } from '../state/notify';
import { dropDraft, keepDraft, type NoteDraft, readDraft } from './noteDraft';

export const AUTOSAVE_MS = 800;

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

/** What a merge is made of: your text, where it started, and the note as it is now. */
export interface MergeInput {
  mine: { title: string; body: string };
  base: { revision: number; title: string; content: string };
  theirs: Note;
}

interface Base {
  revision: number;
  title: string;
  content: string;
}

const UNTITLED = 'Untitled note';
const named = (title: string) => title.trim() || UNTITLED;
const baseOf = (n: Note): Base => ({ revision: n.revision, title: n.title, content: n.content_md });

export function useNoteEditor(note: Note, notebookId: string) {
  // A draft kept from an earlier visit (a failed or refused save, or a close with unsaved words).
  const [kept] = useState(() => readDraft(note.id));
  const [title, setTitle] = useState(kept?.title ?? note.title);
  const [body, setBody] = useState(kept?.body ?? note.content_md);
  const [base, setBase] = useState<Base>(kept?.base ?? baseOf(note));
  const [state, setState] = useState<SaveState>('idle');
  const [why, setWhy] = useState('');
  const [merge, setMerge] = useState<MergeInput | null>(null);
  const [tick, setTick] = useState(0);

  const latest = useRef({ title, body, base });
  latest.current = { title, body, base };
  const busy = useRef(false);
  const dirty = named(title) !== base.title || body !== base.content;

  const draftOf = useCallback((): NoteDraft => {
    const l = latest.current;
    return { title: l.title, body: l.body, base: l.base };
  }, []);

  // Saves go one at a time, each from the base the one before left. A word typed while one is in
  // flight is picked up by the loop, not sent from a stale base.
  const save = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      for (;;) {
        const { title: t, body: b, base: from } = latest.current;
        if (named(t) === from.title && b === from.content) {
          setState('saved');
          return;
        }
        setState('saving');
        const r = await saveNoteWords(notebookId, note.id, {
          title: named(t),
          content_md: b,
          base_revision: from.revision,
        });
        if (r.ok) {
          const next = baseOf(r.note);
          latest.current = { ...latest.current, base: next };
          setBase(next);
          dropDraft(note.id);
          continue;
        }
        keepDraft(note.id, draftOf());
        if (r.kind === 'stale') {
          setMerge({ mine: { title: named(t), body: b }, base: from, theirs: r.note });
          setState('idle');
        } else {
          setWhy(r.why);
          setState('failed');
        }
        return;
      }
    } finally {
      busy.current = false;
    }
  }, [notebookId, note.id, draftOf]);

  // Unsaved words are saved 800 ms after the last keystroke, unless a merge is waiting for you.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on the words, the base they started from, and Try again
  useEffect(() => {
    if (merge || !dirty) return;
    setState('saving');
    const t = setTimeout(() => void save(), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [title, body, base.revision, merge, tick]);

  // A note that moved on under an editor with nothing unsaved is shown as it is now (an agent edited it).
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when either revision moves
  useEffect(() => {
    if (merge || busy.current || dirty || note.revision <= base.revision) return;
    setTitle(note.title);
    setBody(note.content_md);
    setBase(baseOf(note));
  }, [note.revision, base.revision, merge]);

  // Closing the editor with words Core has not taken keeps them for next time.
  useEffect(
    () => () => {
      const l = latest.current;
      if (named(l.title) !== l.base.title || l.body !== l.base.content) keepDraft(note.id, draftOf());
    },
    [note.id, draftOf],
  );

  const adopt = useCallback(
    (n: Note) => {
      const next = baseOf(n);
      latest.current = { title: n.title, body: n.content_md, base: next };
      setTitle(n.title);
      setBody(n.content_md);
      setBase(next);
      dropDraft(note.id);
    },
    [note.id],
  );

  /** Save what the merge made, against the note it was merged with. */
  const saveMerged = useCallback(
    async (merged: { title: string; content: string }) => {
      if (!merge) return;
      setState('saving');
      const r = await saveNoteWords(notebookId, note.id, {
        title: named(merged.title),
        content_md: merged.content,
        base_revision: merge.theirs.revision,
      });
      if (r.ok) {
        adopt(r.note);
        setMerge(null);
        setState('saved');
      } else if (r.kind === 'stale') {
        // Saved to again while you were choosing: merge once more, against that.
        setMerge({
          mine: { title: named(merged.title), body: merged.content },
          base: baseOf(merge.theirs),
          theirs: r.note,
        });
        setState('idle');
      } else {
        setWhy(r.why);
        setState('failed');
      }
    },
    [merge, notebookId, note.id, adopt],
  );

  /** Set your text aside for the newer text. It comes back with Undo, for ten seconds. */
  const keepNewer = useCallback(() => {
    if (!merge) return;
    const before = { merge, draft: draftOf() };
    adopt(merge.theirs);
    setMerge(null);
    setState('saved');
    notify({
      level: 'info',
      title: 'Kept the newer text',
      body: 'Your own text was set aside.',
      ttlMs: 10_000,
      undo: () => {
        keepDraft(note.id, before.draft);
        latest.current = { ...before.draft };
        setTitle(before.draft.title);
        setBody(before.draft.body);
        setBase(before.draft.base);
        setMerge(before.merge);
      },
    });
  }, [merge, adopt, draftOf, note.id]);

  return {
    title,
    setTitle,
    body,
    setBody,
    state,
    why,
    merge,
    saveMerged,
    keepNewer,
    retry: () => setTick((n) => n + 1),
    /** Words that Core has not taken yet. */
    dirty,
  };
}
