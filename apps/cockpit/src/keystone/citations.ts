/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: opening what an answer cited
 *  Ref      |  K4a · item 1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A [1] in an answer opens its source: a passage in the
 *           |  viewer at the words it came from, a message in its
 *           |  thread.
 *  How      |  The same viewer and route the bar's own passage and
 *           |  message rows use, so there is one way to open each.
 * ------------------------------------------------------------------
 */

import type { KeystoneCitation } from '@nvx/contracts';
import { ARTICLES, sectionsOf } from '../help/articles';
import { useUi } from '../state/ui';
import type { Go } from './types';

/** A web address that is safe to open in a new tab: http or https, nothing else. */
export const webUrl = (u: string | null | undefined): string | null =>
  u && /^https?:\/\/[^\s]+$/i.test(u) ? u : null;

export function openCitation(c: KeystoneCitation, navigate: (go: Go) => void): void {
  // A page a tool read: its own tab, with no way back to this one.
  if (c.kind === 'web') {
    const url = webUrl(c.url);
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  // A passage of the guide: the article, at its section.
  if (c.kind === 'guide') {
    const article = ARTICLES.find((a) => a.title === c.title.split(' › ')[0]);
    const section =
      article && c.section ? sectionsOf(article.body).find((s) => s.title === c.section) : undefined;
    useUi
      .getState()
      .setHelp(true, article ? (section ? `${article.id}#${section.id}` : article.id) : undefined);
    return;
  }
  // NK2b: a paragraph of a note opens the note at that paragraph.
  if (c.kind === 'note' && c.note_id) {
    useUi.getState().openNote(c.note_id, { paragraph: c.paragraph ?? 1, quote: c.snippet });
    return;
  }
  if (c.kind === 'passage' && c.source_id) {
    useUi.getState().openViewer({
      sourceId: c.source_id,
      ...(c.char_start != null ? { start: c.char_start } : {}),
      ...(c.char_end != null ? { end: c.char_end } : {}),
      ...(c.version != null ? { version: c.version } : {}),
    });
    return;
  }
  if (c.thread_id) navigate({ to: '/t/$threadId', params: { threadId: c.thread_id } });
}
