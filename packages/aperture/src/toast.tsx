/**
 * ------------------------------------------------------------------
 *  Title    |  ToastFace, useSwipeAway
 *  Ref      |  UO1b · studies kit.css
 *           |  (.toast)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The toasts family's look: a raised strip on layer 4
 *           |  with a mark for its level, a title, a line of detail,
 *           |  its actions (always Buttons) and a close button; the
 *           |  stack it sits in; and the swipe that sends it away.
 *  How      |  ToastFace draws the parts; the screen owns the element
 *           |  it sits in (the Cockpit's Toaster animates it) and
 *           |  spreads useSwipeAway's handlers and style on it. A drag
 *           |  sideways past 80 px, or a flick, sends it away; less,
 *           |  and it goes back. A press on a button inside never
 *           |  starts a swipe.
 *  Note     |  Which toast shows, and when, is the attention arbiter's
 *           |  (UR2, runtime/attention.ts): the family draws it only.
 * ------------------------------------------------------------------
 */

import { type CSSProperties, type PointerEvent, type ReactNode, useCallback, useRef, useState } from 'react';
import { IconButton } from './button';

export type ToastLevel = 'info' | 'success' | 'warn' | 'error';

/** How far a toast must travel sideways before letting go sends it away. */
export const SWIPE_AWAY = 80;
const FLICK = 0.6; // px per ms

export interface SwipeAway {
  /** Spread on the toast's element. */
  handlers: {
    onPointerDown: (e: PointerEvent<HTMLElement>) => void;
    onPointerMove: (e: PointerEvent<HTMLElement>) => void;
    onPointerUp: (e: PointerEvent<HTMLElement>) => void;
    onPointerCancel: () => void;
  };
  /** Where it has been dragged to, for its style. */
  style: CSSProperties;
  swiping: boolean;
  /** For the toast while it is dragged. */
  attrs: { 'data-swiping'?: '' };
}

/** The toast's attributes while it is dragged. */
export const SWIPING_ATTRS = { 'data-swiping': '' } as const;

/** Drag a toast sideways to send it away (touch, pen or a mouse). */
export function useSwipeAway(onAway: () => void, distance = SWIPE_AWAY): SwipeAway {
  const start = useRef<{ x: number; t: number } | null>(null);
  const [dx, setDx] = useState(0);
  const end = useCallback(
    (x: number) => {
      const s = start.current;
      start.current = null;
      if (!s) return;
      const d = x - s.x;
      const speed = Math.abs(d) / Math.max(1, Date.now() - s.t);
      if (Math.abs(d) >= distance || (Math.abs(d) > 24 && speed > FLICK)) onAway();
      else setDx(0);
    },
    [onAway, distance],
  );
  return {
    handlers: {
      onPointerDown: (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        // A press on a button, a link or a field inside works that control; it never drags the toast.
        if ((e.target as Element).closest?.('button, a, input, textarea, select')) return;
        start.current = { x: e.clientX, t: Date.now() };
        e.currentTarget.setPointerCapture?.(e.pointerId);
      },
      onPointerMove: (e) => {
        if (start.current) setDx(e.clientX - start.current.x);
      },
      onPointerUp: (e) => end(e.clientX),
      onPointerCancel: () => {
        start.current = null;
        setDx(0);
      },
    },
    style: dx ? { translate: `${dx}px 0`, opacity: Math.max(0.2, 1 - Math.abs(dx) / (distance * 3)) } : {},
    swiping: dx !== 0,
    attrs: dx !== 0 ? SWIPING_ATTRS : {},
  };
}

export interface ToastFaceProps {
  level: ToastLevel;
  /** The level's mark (the screen's icon). */
  icon: ReactNode;
  title: ReactNode;
  body?: ReactNode;
  /** Undo and the toast's own action: Buttons. */
  actions?: ReactNode;
  onClose: () => void;
  /** The close button's name. */
  closeLabel?: string;
  /** The close button's mark (the screen's icon). */
  closeIcon: ReactNode;
}

/** The parts inside a toast, in the order they are read. */
export function ToastFace({
  icon,
  title,
  body,
  actions,
  onClose,
  closeLabel = 'Dismiss',
  closeIcon,
}: ToastFaceProps) {
  return (
    <>
      <span className="ap-toast__icon">{icon}</span>
      <div className="ap-toast__text">
        <p className="ap-toast__title">{title}</p>
        {body ? <p className="ap-toast__body">{body}</p> : null}
      </div>
      <div className="ap-toast__actions">
        {actions}
        <IconButton type="button" size="xs" label={closeLabel} onClick={onClose}>
          {closeIcon}
        </IconButton>
      </div>
    </>
  );
}
