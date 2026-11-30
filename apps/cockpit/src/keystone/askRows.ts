/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the rows that offer an answer
 *  Ref      |  K4a · item 1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When what is typed is a question, offer to answer it in
 *           |  place, and, when a notebook or a thread is in view, two
 *           |  switches that let the answer read it. Nothing is asked
 *           |  of a model until Enter on the first row.
 *  How      |  Plain KItems in the Answer section, so the bar's own
 *           |  keys (arrows, Enter) work on them. The switches stay
 *           |  off until chosen and go off again when the bar closes:
 *           |  reading asks first, every time.
 *  Note     |  A private notebook says plainly that a model on this
 *           |  computer answers; the bar never offers to send it
 *           |  anywhere else.
 * ------------------------------------------------------------------
 */

import type { KeystoneRead } from '@nvx/contracts';
import { askable } from './ask';
import { termsOf } from './guideAnswer';
import { fold } from './match';
import type { KItem } from './types';

/**
 * The words to ask, or null when what is typed is too short to be a question. Generic: no phrase list decides what
 * counts as a question or a request (adaptive bar). A few words in the person's own language are enough, and the
 * model decides what to do with them; two things keep the Answer row from taking the place of something better: a
 * plan the grammar read (a command, which the bar never offers an answer beside) and a strong match for one of the
 * person's own items (`strongOwnMatch`).
 */
export function questionOf(text: string): string | null {
  const t = text.trim();
  const forced = /^ask\s+(.+)$/i.exec(t);
  const q = forced?.[1] ?? t;
  return askable(q) ? q : null;
}

/** How much of the question's meaning an item's words hold: the share of its content words found in them (by stem). */
export function coverage(query: string, item: Pick<KItem, 'title' | 'words'>): number {
  const terms = termsOf(query);
  if (!terms.length) return 0;
  const words = fold(`${item.title} ${item.words ?? ''}`)
    .split(' ')
    .filter(Boolean);
  const hit = terms.filter((t) =>
    words.some((w) => w.startsWith(t.slice(0, 5)) || (w.length >= 3 && t.startsWith(w.slice(0, 5)))),
  );
  return hit.length / terms.length;
}

/** An own item must cover at least this share of the question's content words to be "a strong match". */
export const STRONG_COVERAGE = 0.75;

/**
 * Is one of the person's own things (a thread, setting, command, notebook or file) a strong match for what was typed:
 * one that holds most of its words? Then it is the row to press and the Answer row steps aside (typing "ask ..."
 * still asks). Answer rows and what other answers made are not "own things".
 */
export function strongOwnMatch(query: string, items: readonly KItem[]): boolean {
  const own = items.filter((i) => OWN.has(i.section) && !i.fixed && !i.disabled);
  return own.some((i) => coverage(query, i) >= STRONG_COVERAGE);
}

/**
 * Things that are the person's own to open or run: a thread, notebook, command, setting, bookmark, flow or
 * automation. Guide passages and workspace hits (messages, sources, notes, memory) match by shared words, so they are
 * ordinary rows BELOW the Answer row, never above it.
 */
const OWN: ReadonlySet<string> = new Set([
  'commands',
  'threads',
  'notebooks',
  'settings',
  'bookmarks',
  'flows',
  'automations',
]);

export interface AskRowsCtx {
  /** What is typed. */
  query: string;
  chips: KeystoneRead;
  setChip: (which: keyof KeystoneRead, on: boolean) => void;
  start: (question: string) => void;
  /** NK2b: "Ask about this note": the open note, when one is open, and a start that reads only it. */
  note?: { id: string; title: string } | null;
  startNote?: (question: string, note: { id: string }) => void;
  /** The notebook and thread in view, by name, or null. */
  notebook: string | null;
  thread: string | null;
  /** The notebook in view is private. */
  privateHere: boolean;
}

export function askItems(c: AskRowsCtx): KItem[] {
  const q = questionOf(c.query);
  if (!q) return [];
  const out: KItem[] = [
    {
      key: 'ask answer',
      section: 'answer',
      title: `Answer “${q.length > 70 ? `${q.slice(0, 69)}…` : q}”`,
      icon: 'sparkle',
      fixed: true,
      stays: true,
      meta: c.privateHere
        ? 'Answered on this computer'
        : 'The cheapest model that can, with sources from your search',
      run: () => c.start(q),
    },
  ];
  // NK2b: with a note open, the one question that reads only that note. Choosing the row is the asking.
  if (c.note && c.startNote) {
    const note = c.note;
    const start = c.startNote;
    out.push({
      key: 'ask about note',
      section: 'answer',
      title: `Ask about “${note.title.length > 40 ? `${note.title.slice(0, 39)}…` : note.title}”`,
      icon: 'note',
      fixed: true,
      stays: true,
      meta: 'Reads only this note',
      run: () => start(q, note),
    });
  }
  const chip = (which: keyof KeystoneRead, name: string): KItem => ({
    key: `ask read ${which}`,
    section: 'answer',
    title: `Also read ${name}`,
    icon: which === 'notebook' ? 'notebook' : 'thread',
    fixed: true,
    stays: true,
    state: c.chips[which] ? 'On' : 'Off',
    meta: c.chips[which] ? 'Read for this answer' : 'Asks first',
    run: () => c.setChip(which, !c.chips[which]),
  });
  if (c.notebook) out.push(chip('notebook', `the notebook ${c.notebook}`));
  if (c.thread) out.push(chip('thread', `the thread ${c.thread}`));
  return out;
}
