/**
 * ------------------------------------------------------------------
 *  Title    |  Room for the "Core is not answering" banner
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  While Core is away a banner floats over the top of the
 *           |  page. Settings shows its saved values then, and the
 *           |  title, the search box and the first rows are what the
 *           |  banner would sit on. This leaves the room under it.
 *  How      |  Measures the banner when it appears and whenever it
 *           |  changes size, and sets --st-banner on the Settings
 *           |  root. A frame at a time for up to half a second to
 *           |  find it, then a ResizeObserver on it; nothing runs
 *           |  once it is measured and nothing runs at rest. When
 *           |  Core is back the room is given back after the three
 *           |  seconds the banner takes to say so.
 * ------------------------------------------------------------------
 */

import { type RefObject, useEffect } from 'react';

const BACK_NOTICE_MS = 3_300;

export function useBannerRoom(root: RefObject<HTMLElement | null>, away: boolean): void {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const set = (px: number) => el.style.setProperty('--st-banner', `${px}px`);
    if (!away) {
      const t = setTimeout(() => set(0), BACK_NOTICE_MS);
      return () => clearTimeout(t);
    }
    let frame = 0;
    let tries = 0;
    let observer: ResizeObserver | undefined;
    const find = () => {
      const banner = document.querySelector<HTMLElement>('.conn-banner');
      if (!banner) {
        if (tries++ < 30) frame = requestAnimationFrame(find);
        return;
      }
      const measure = () => {
        const room = banner.getBoundingClientRect().bottom - el.getBoundingClientRect().top;
        set(Math.max(0, Math.ceil(room) + 8));
      };
      measure();
      observer = new ResizeObserver(measure);
      observer.observe(banner);
      window.addEventListener('resize', measure);
      stop = () => window.removeEventListener('resize', measure);
    };
    let stop = () => {};
    find();
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      stop();
    };
  }, [root, away]);
}
