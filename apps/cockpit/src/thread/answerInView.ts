/**
 * ------------------------------------------------------------------
 *  Title    |  The answer in view
 *  Ref      |  UX1a · DESIGN §13.13
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Tell the side space which answer the reader is on, so
 *           |  the sources, the steps and the reasons beside the
 *           |  thread follow as you scroll.
 *  How      |  A pane that wants to follow calls `watchAnswer()`
 *           |  (and lets go when it closes). While anything watches,
 *           |  the message list reads where its answers sit on
 *           |  scroll, a few times a second, and publishes the one
 *           |  at the reading line. While nothing watches it does no
 *           |  work at all.
 *  Note     |  `pickAnswer` is pure: the answer whose top is above
 *           |  the reading line, else the first answer.
 * ------------------------------------------------------------------
 */

import { type RefObject, useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { MessageView } from '../lib/types';

interface InView {
  threadId: string | null;
  message: MessageView | null;
  watchers: number;
}

export const useAnswerInView = create<InView>()(() => ({ threadId: null, message: null, watchers: 0 }));

/** Start following the answer in view; the returned function stops. */
export function watchAnswer(): () => void {
  useAnswerInView.setState((s) => ({ watchers: s.watchers + 1 }));
  return () => useAnswerInView.setState((s) => ({ watchers: Math.max(0, s.watchers - 1) }));
}

export interface Row {
  id: string;
  assistant: boolean;
  /** The row's top, relative to the same origin as `line`. */
  top: number;
}

/** The answer at the reading line: the last answer that starts above it, or the first answer there is. */
export function pickAnswer(rows: readonly Row[], line: number): string | null {
  let at: string | null = null;
  let first: string | null = null;
  for (const r of rows) {
    if (!r.assistant) continue;
    first ??= r.id;
    if (r.top <= line) at = r.id;
    else break;
  }
  return at ?? first;
}

/**
 * The same answer as `pickAnswer`, found without measuring every row. Rows run from the top of the thread to
 * the bottom, so the ones above the line are a prefix: a binary search reads about log2(n) rows' positions
 * (each a forced layout, 350 of them on a long thread) and then walks back to the nearest answer.
 */
export function pickAnswerAt(
  count: number,
  topOf: (i: number) => number,
  assistantAt: (i: number) => boolean,
  idAt: (i: number) => string,
  line: number,
): string | null {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (topOf(mid) <= line) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo - 1; i >= 0; i--) if (assistantAt(i)) return idAt(i);
  for (let i = lo; i < count; i++) if (assistantAt(i)) return idAt(i);
  return null;
}

const EVERY_MS = 160;

/** Publish the answer in view while something watches. Call from the message list. */
export function useAnswerPublisher(
  messages: readonly MessageView[],
  threadId: string,
  scroller: RefObject<HTMLElement | null>,
): void {
  const watching = useAnswerInView((s) => s.watchers > 0);
  const latest = useRef(messages);
  latest.current = messages;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new message is a reason to read the page again
  useEffect(() => {
    if (!watching) return;
    const root = scroller.current;
    const publish = () => {
      const list = latest.current;
      const byId = new Map(list.map((m) => [m.id, m]));
      let rows: HTMLElement[] = [];
      let line = 0;
      if (root) {
        const box = root.getBoundingClientRect();
        line = box.top + box.height * 0.35;
        rows = [...root.querySelectorAll<HTMLElement>('[data-mid]')];
      }
      // No rows to measure (a window with no layout): the newest answer.
      const id =
        rows.length > 0
          ? pickAnswerAt(
              rows.length,
              (i) => (rows[i] as HTMLElement).getBoundingClientRect().top,
              (i) => byId.get((rows[i] as HTMLElement).dataset.mid as string)?.role === 'assistant',
              (i) => (rows[i] as HTMLElement).dataset.mid as string,
              line,
            )
          : ([...list].reverse().find((m) => m.role === 'assistant')?.id ?? null);
      const message = (id && byId.get(id)) || null;
      const s = useAnswerInView.getState();
      if (s.message !== message || s.threadId !== threadId) useAnswerInView.setState({ message, threadId });
    };
    publish();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        publish();
      }, EVERY_MS);
    };
    root?.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      root?.removeEventListener('scroll', onScroll);
      clearTimeout(timer);
    };
  }, [watching, threadId, scroller, messages.length, messages]);
}
