/**
 * ------------------------------------------------------------------
 *  Title    |  Toaster
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Background events, said quietly in a corner, never in
 *           |  the way. Undo wherever the change can be taken back.
 *  How      |  Settings → Notifications set the corner, the stack
 *           |  height, how long each stays (errors at least 8 s, or
 *           |  until dismissed) and a soft chime for decisions (chime.ts). Timers
 *           |  pause while hovered or focused. Motion lays the stack
 *           |  out; reduced motion makes it a plain swap. The look,
 *           |  the swipe that sends one away and Escape on a focused
 *           |  one are the toasts family's (Aperture, UO1b).
 * ------------------------------------------------------------------
 */

import { Button, ToastFace, useSwipeAway } from '@nvx/aperture';
import { dndActive } from '@nvx/contracts/dnd';
import { AnimatePresence, m as motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useBinding } from '../keys/dispatch';
import { type AttentionClass, useClaim } from '../runtime/attention';
import { type Notice, useNotify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { Icon, type IconName } from '../ui/Icon';
import { decisionChime, shouldChime } from './chime';

const ICON: Record<Notice['level'], IconName> = {
  info: 'dot',
  success: 'check',
  warn: 'warn',
  error: 'alert',
};

function Toast({ t, exitX }: { t: Notice; exitX: number }) {
  const dismiss = useNotify((s) => s.dismiss);
  const duration = usePrefs((s) => s.prefs.notifications.durationMs);
  const sound = usePrefs((s) => s.prefs.notifications.sound && !dndActive(s.prefs.notifications.dnd));
  const [paused, setPaused] = useState(false);
  const remaining = useRef(
    t.ttlMs !== undefined
      ? t.ttlMs
      : duration === null
        ? null
        : t.level === 'error'
          ? Math.max(8000, duration)
          : duration,
  );
  const started = useRef(Date.now());

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the toast appears
  useEffect(() => {
    if (shouldChime(sound, t)) decisionChime();
  }, []);

  useEffect(() => {
    if (paused || remaining.current === null) return;
    started.current = Date.now();
    const timer = setTimeout(() => dismiss(t.id), remaining.current);
    return () => {
      clearTimeout(timer);
      if (remaining.current !== null) remaining.current -= Date.now() - started.current;
    };
  }, [paused, dismiss, t.id]);

  const close = () => dismiss(t.id);
  const swipe = useSwipeAway(close);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: exitX, transition: { duration: 0.16 } }}
      transition={{ duration: 0.36, ease: [0.19, 1, 0.22, 1] }}
      className="ap-toast"
      data-level={t.level}
      {...swipe.attrs}
      role={t.level === 'error' ? 'alert' : 'status'}
      style={swipe.style}
      {...swipe.handlers}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        close();
      }}
    >
      <ToastFace
        level={t.level}
        icon={<Icon name={ICON[t.level]} size={14} />}
        title={t.title}
        body={t.body}
        onClose={close}
        closeIcon={<Icon name="close" size={10} />}
        actions={
          <>
            {t.undo ? (
              <Button
                type="button"
                variant="link"
                aria-keyshortcuts="U"
                title="Undo (U)"
                onClick={() => {
                  t.undo?.();
                  close();
                }}
              >
                Undo
              </Button>
            ) : null}
            {t.action ? (
              <Button
                type="button"
                variant="link"
                onClick={() => {
                  t.action?.run();
                  close();
                }}
              >
                {t.action.label}
              </Button>
            ) : null}
          </>
        }
      />
    </motion.div>
  );
}

/**
 * Which attention class a toast claims under (UR2). Approvals and anything with Undo are safety: a choice that
 * can be taken back, or a decision that waits, must be seen. An error waits on you. The rest is other: when
 * something holds the view's bold move it is gathered into the centre, where it is already kept.
 */
export function toastClass(t: Pick<Notice, 'category' | 'undo' | 'level'>): AttentionClass {
  if (t.category === 'approvals' || t.undo) return 'safety';
  if (t.level === 'error') return 'waiting';
  return 'other';
}

/** One toast and its claim: shown while granted, held back while it waits, dropped (kept in the centre) when gathered. */
function ToastSlot({ t, exitX }: { t: Notice; exitX: number }) {
  const dismiss = useNotify((s) => s.dismiss);
  const grant = useClaim({
    id: `toast:${t.id}`,
    class: toastClass(t),
    kind: 'toast',
    text: t.title,
    how: 'the stack',
  });
  const state = grant?.state;
  useEffect(() => {
    if (state === 'gathered') dismiss(t.id);
  }, [state, dismiss, t.id]);
  if (state !== 'granted') return null;
  return <Toast t={t} exitX={exitX} />;
}

export function Toaster() {
  const toasts = useNotify((s) => s.toasts);
  const position = usePrefs((s) => s.prefs.notifications.position);
  const dismiss = useNotify((s) => s.dismiss);
  // U undoes the newest change still on screen, so Undo never needs a pointer.
  const undoable = toasts.filter((t) => t.undo);
  useBinding(
    'undo.last',
    () => {
      const t = undoable.at(-1);
      if (!t) return;
      t.undo?.();
      dismiss(t.id);
    },
    undoable.length > 0,
  );
  return (
    <div className="ap-toaster" data-position={position} role="region" aria-label="Notifications">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <ToastSlot key={t.id} t={t} exitX={position === 'bottom-centre' ? 0 : 24} />
        ))}
      </AnimatePresence>
    </div>
  );
}
