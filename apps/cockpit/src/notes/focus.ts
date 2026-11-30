/**
 * ------------------------------------------------------------------
 *  Title    |  Opening a note at a cited paragraph
 *  Ref      |  NK2b · contracts note-paragraphs.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  An answer cited "Note title, ¶3". Clicking it opens
 *           |  the note with those words selected and in view.
 *  How      |  `paragraphRange` finds the words in the note as it is
 *           |  now: the paragraph with that number when it still
 *           |  starts with the quote, else the paragraph that holds
 *           |  the quote (the note was edited and the paragraph
 *           |  moved), else the numbered one. `useFocusParagraph`
 *           |  selects that range in the editor's text box once per
 *           |  citation click, and scrolls it into view.
 *  Note     |  Nothing is saved or changed by looking.
 * ------------------------------------------------------------------
 */

import { paragraphsOf } from '@nvx/contracts';
import { type RefObject, useEffect } from 'react';
import { useUi } from '../state/ui';

/** The start and end of the cited words in the note's text, or null when the note has no such paragraph. */
export function paragraphRange(
  body: string,
  paragraph: number,
  quote: string,
): { start: number; end: number } | null {
  const paras = paragraphsOf(body);
  // A quote is cut at 300 characters with an ellipsis: compare only its start.
  const head = quote.replace(/…$/, '').trim().slice(0, 80);
  const numbered = paras[paragraph - 1];
  const hit =
    (numbered && (!head || numbered.text.startsWith(head)) ? numbered : undefined) ??
    (head ? paras.find((p) => p.text.includes(head)) : undefined) ??
    numbered;
  return hit ? { start: hit.start, end: hit.end } : null;
}

/** Select the cited paragraph in the editor's text box, once per click on a citation. */
export function useFocusParagraph(
  box: RefObject<HTMLTextAreaElement | null>,
  noteId: string,
  body: string,
  ready: boolean,
): void {
  const focus = useUi((s) => (s.noteFocus?.noteId === noteId ? s.noteFocus : null));
  useEffect(() => {
    const el = box.current;
    if (!focus || !el || !ready) return;
    const r = paragraphRange(body, focus.paragraph, focus.quote);
    useUi.setState({ noteFocus: null });
    if (!r) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(r.start, r.end);
    // Bring the words into view: about a third of the way down the box, by lines (a wrapped line is not counted).
    const line = el.value.slice(0, r.start).split('\n').length - 1;
    const lh = Number.parseFloat(getComputedStyle(el).lineHeight) || 20;
    el.scrollTop = Math.max(0, line * lh - el.clientHeight / 3);
  }, [focus, box, body, ready]);
}
