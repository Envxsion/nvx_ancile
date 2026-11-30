/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: notes in the bar
 *  Ref      |  NK2b · spec NK2b · K4a rows
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Four things you can do with notes without leaving the
 *           |  bar: capture what you typed as a new note, add it to
 *           |  a note, find words in your notes, and ask a question
 *           |  about the open note (askRows.ts).
 *  How      |  A row appears only when the words say so: "note ...",
 *           |  "capture ..." or "jot ..." offers to capture; "add ...
 *           |  to <note>" or "append ..." offers the notes that name
 *           |  fits (the open note first); "find in notes ..." and any
 *           |  plain search of three letters or more also read the
 *           |  words inside notes. Nothing happens until Enter on a
 *           |  row, and each row says what Enter does.
 *  Note     |  Capture and Add are your own words written by you, so
 *           |  they go straight into the note (never a suggestion).
 *           |  Rows are not offered with sample data: there is no
 *           |  Core to write to.
 * ------------------------------------------------------------------
 */

import type { Note, NoteSearchHit } from '@nvx/contracts';
import { api } from '../lib/api';
import { createNote } from '../lib/notebooks';
import { appendToNote } from '../notes/api';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { match } from './match';
import type { KItem, Provider, ProviderCtx } from './types';

export type NoteIntent =
  | { do: 'capture'; text: string }
  | { do: 'append'; text: string; target: string | null }
  | { do: 'find'; query: string };

const CAPTURE = /^(?:note|capture|jot)\s*[:\-–]?\s+(\S[\s\S]*)$/i;
const APPEND_TO = /^(?:append|add)\s+(\S[\s\S]*)\s+to\s+(\S[\s\S]*)$/i;
const APPEND_HERE = /^(?:append|add)\s+(\S[\s\S]*)$/i;
const FIND = /^(?:find|search)\s+(?:in\s+)?(?:my\s+)?notes?\s*(?:for|about)?\s+(\S[\s\S]*)$/i;

/** What the typed words ask for, or null when they are an ordinary search. */
export function readNoteIntent(text: string): NoteIntent | null {
  const t = text.trim();
  const find = FIND.exec(t);
  if (find?.[1]) return { do: 'find', query: find[1].trim() };
  const to = APPEND_TO.exec(t);
  if (to?.[1] && to[2]) return { do: 'append', text: to[1].trim(), target: to[2].trim() };
  const here = APPEND_HERE.exec(t);
  if (here?.[1] && /^append\b/i.test(t)) return { do: 'append', text: here[1].trim(), target: null };
  const cap = CAPTURE.exec(t);
  if (cap?.[1]) return { do: 'capture', text: cap[1].trim() };
  return null;
}

/** A note's title from the words it starts with: the first line, cut at a word. */
export function titleFrom(text: string): string {
  const line = (text.split('\n').find((l) => l.trim()) ?? '').replace(/^[#>*\-\s]+/, '').trim();
  if (line.length <= 60) return line || 'Untitled note';
  const cut = line.slice(0, 60);
  return `${cut.slice(0, Math.max(20, cut.lastIndexOf(' '))).trimEnd()}…`;
}

const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const enc = encodeURIComponent;

const noteList = (notebookId: string) =>
  api.get<{ items: Note[] }>(`/notebooks/${enc(notebookId)}/notes`).then((r) => r?.items ?? []);

/** The notebooks to look in, the one in view first. */
const books = (ctx: ProviderCtx, max = 6): string[] => {
  const ids = ctx.notebooks.map((n) => n.id);
  const first = ctx.notebookId && ids.includes(ctx.notebookId) ? [ctx.notebookId] : [];
  return [...first, ...ids.filter((id) => id !== ctx.notebookId)].slice(0, max);
};

export const noteActionsProvider: Provider = {
  id: 'note-actions',
  label: 'Notes',
  section: 'commands',
  scopes: ['all', 'commands'],
  deadlineMs: 1500,
  budget: 4,
  minChars: 6,
  core: true,
  search: async (query, ctx): Promise<KItem[]> => {
    if (ctx.demo) return [];
    const intent = readNoteIntent(query);
    if (!intent) return [];
    const title = (id: string) => ctx.notebooks.find((n) => n.id === id)?.title ?? 'this notebook';

    if (intent.do === 'capture') {
      const nb = ctx.notebookId;
      return [
        {
          key: 'note capture',
          section: 'commands',
          title: `Capture “${short(intent.text)}” as a note`,
          meta: nb ? `In ${title(nb)}` : undefined,
          icon: 'note',
          fixed: true,
          ...(nb
            ? {
                run: async () => {
                  const made = await createNote(nb, titleFrom(intent.text), intent.text);
                  if (made)
                    notify({
                      level: 'success',
                      title: `Captured in ${title(nb)}`,
                      body: made.title,
                      action: { label: 'Open', run: () => useUi.getState().openNote(made.id) },
                    });
                },
              }
            : { disabled: 'Open a notebook first, then capture' }),
        } satisfies KItem,
      ];
    }

    if (intent.do === 'append') {
      const open = useUi.getState().noteOpen;
      const lists = await Promise.all(books(ctx).map((nb) => noteList(nb).catch(() => [] as Note[])));
      const all = lists.flat();
      const target = intent.target;
      const rows: Note[] = target
        ? all
            .map((n) => ({ n, s: match(target, { title: n.title || 'Untitled note' }).score }))
            .filter((x) => x.s > 0)
            .sort((a, b) => b.s - a.s)
            .slice(0, 3)
            .map((x) => x.n)
        : all.filter((n) => n.id === open).slice(0, 1);
      return rows.map(
        (n) =>
          ({
            key: `note append ${n.id}`,
            section: 'commands',
            title: `Add “${short(intent.text, 40)}” to “${short(n.title || 'Untitled note', 40)}”`,
            meta: `At the end of the note · ${title(n.notebook_id)}`,
            icon: 'note',
            notebookId: n.notebook_id,
            fixed: true,
            run: () => appendToNote(n, intent.text),
          }) satisfies KItem,
      );
    }
    return [];
  },
};

/** Words inside notes: "find in notes pump seal", or any plain search of three letters or more. */
export const noteFindProvider: Provider = {
  id: 'note-find',
  label: 'Notes',
  section: 'notes',
  scopes: ['all', 'files'],
  deadlineMs: 1500,
  budget: 4,
  minChars: 3,
  quietMs: 250,
  core: true,
  search: async (query, ctx): Promise<KItem[]> => {
    if (ctx.demo) return [];
    const intent = readNoteIntent(query);
    // Another request ("note ...", "add ... to ...") is not a search.
    if (intent && intent.do !== 'find') return [];
    const q = intent?.do === 'find' ? intent.query : query.trim();
    if (q.length < 3) return [];
    const nb = ctx.notebookId ? `&notebook_id=${enc(ctx.notebookId)}` : '';
    const r = await api.get<{ items: NoteSearchHit[] }>(`/notes/search?q=${enc(q)}${nb}`);
    const title = (id: string) => ctx.notebooks.find((n) => n.id === id)?.title ?? '';
    return (r?.items ?? []).map((h) => ({
      key: `note-hit ${h.note_id}`,
      section: 'notes' as const,
      title: h.title || 'Untitled note',
      snippet: h.snippet,
      meta: title(h.notebook_id),
      icon: 'note' as const,
      notebookId: h.notebook_id,
      fixed: true,
      go: { to: '/n/$notebookId', params: { notebookId: h.notebook_id } },
      run: () => useUi.getState().openNote(h.note_id),
    }));
  },
};
