/**
 * ------------------------------------------------------------------
 *  Title    |  Stay at the bottom when the list gets shorter
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A notice above the composer (a moved folder, a plan
 *           |  limit) makes the message list shorter. While you were
 *           |  at the bottom, the list stays there, so the notice
 *           |  never covers the last lines of the answer.
 *  How      |  A ResizeObserver on the scroller: when its height
 *           |  drops and you were following, scroll to the end.
 * ------------------------------------------------------------------
 */

/**
 * Watch `el`; returns the function that stops watching. SB14: also when the list gets taller (a narrower
 * window wraps the text), so the last lines never end up under the composer. `settled` runs after each
 * change, so the caller can tell a scroll the list's size caused from one the reader made.
 */
export function stayAtBottomOnShrink(
  el: HTMLElement,
  following: () => boolean,
  settled?: () => void,
): () => void {
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  let height = el.clientHeight;
  let content = el.scrollHeight;
  const ro = new ResizeObserver(() => {
    const shorter = el.clientHeight < height;
    const taller = el.scrollHeight > content;
    height = el.clientHeight;
    content = el.scrollHeight;
    if ((shorter || taller) && following()) el.scrollTop = el.scrollHeight;
    settled?.();
  });
  ro.observe(el);
  // The content too: wrapping makes the list taller without resizing the list itself.
  if (el.firstElementChild) ro.observe(el.firstElementChild);
  return () => ro.disconnect();
}
