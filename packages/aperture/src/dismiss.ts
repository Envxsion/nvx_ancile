/**
 * ------------------------------------------------------------------
 *  Title    |  Dismiss guard
 *  Ref      |  PX2
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  A menu or popover closes when a person clicks or taps
 *           |  away from it, wherever they click.
 *  How      |  Radix closes a layer from a pointerdown it hears on the
 *           |  document. Some places never let one reach the document:
 *           |  a canvas that stops the event (a flow editor, a diagram),
 *           |  a handler that calls stopPropagation, an iframe or a
 *           |  terminal that takes the focus. The guard listens first
 *           |  (capture, on the window), waits for the event to run its
 *           |  course, and when the document never heard it hands Radix
 *           |  the press itself, so every layer takes its normal way out
 *           |  (and puts the focus back as it always does). When it did
 *           |  reach the document, the guard does nothing.
 *  Note     |  Only popper layers are looked at (menus, popovers, context
 *           |  menus, select lists); dialogs and sheets have their own
 *           |  scrim. A layer that keeps itself open on purpose (the
 *           |  composer's slash menu) says data-dismiss="own".
 * ------------------------------------------------------------------
 */

const WRAPPER = '[data-radix-popper-content-wrapper]';
const OPEN = ':scope > [data-state="open"]:not([data-dismiss="own"])';

/** True when a menu or popover is open that the guard may close. */
function anyOpen(doc: Document): boolean {
  for (const w of doc.querySelectorAll(WRAPPER)) if (w.querySelector(OPEN)) return true;
  return false;
}

/** A press on an open layer, or on the control that opened one, is not "away". */
function isAway(doc: Document, target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  if (target.closest(WRAPPER)) return false;
  if (target.closest('[aria-expanded="true"]')) return false;
  return anyOpen(doc);
}

/**
 * Install once, at the root of the app. Returns the function that removes it. Safe to call
 * twice (each call is its own listener) and does nothing while no layer is open.
 */
export function installDismissGuard(doc: Document = document): () => void {
  const win = doc.defaultView;
  if (!win) return () => undefined;
  const heard = new WeakSet<Event>();
  const GUARD = '__apGuard';

  const hear = (e: Event) => {
    heard.add(e);
  };
  const handOver = (from: Event | null, target: EventTarget | null) => {
    if (!isAway(doc, target)) return;
    const init = {
      bubbles: false,
      cancelable: false,
      pointerType: (from as PointerEvent | null)?.pointerType ?? 'mouse',
    };
    const press =
      typeof win.PointerEvent === 'function'
        ? new win.PointerEvent('pointerdown', init)
        : new win.Event('pointerdown');
    (press as unknown as Record<string, boolean>)[GUARD] = true;
    doc.dispatchEvent(press);
  };
  const onPress = (e: Event) => {
    if ((e as unknown as Record<string, boolean>)[GUARD] || !anyOpen(doc)) return;
    const target = e.target;
    // Let the event run its course; if the document never heard it, someone stopped it.
    win.setTimeout(() => {
      if (!heard.has(e)) handOver(e, target);
    }, 0);
  };
  const onBlur = () => {
    // The focus went into a frame (a viewer, a terminal): no pointer event reaches this page from there.
    const active = doc.activeElement;
    if (active && (active.tagName === 'IFRAME' || active.tagName === 'WEBVIEW')) {
      win.setTimeout(() => handOver(null, active), 0);
    }
  };

  doc.addEventListener('pointerdown', hear);
  win.addEventListener('pointerdown', onPress, true);
  win.addEventListener('blur', onBlur);
  return () => {
    doc.removeEventListener('pointerdown', hear);
    win.removeEventListener('pointerdown', onPress, true);
    win.removeEventListener('blur', onBlur);
  };
}
