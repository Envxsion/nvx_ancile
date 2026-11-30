/**
 * ------------------------------------------------------------------
 *  Title    |  Tooltip, TooltipProvider
 *  Ref      |  UO1b · studies kit.css
 *           |  (.tip) · DX1 §05 (layer 6, the hand)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The tooltips family: a short line beside a control after
 *           |  a short rest, never the only place its name is said. On
 *           |  touch, where nothing hovers, a long press shows it.
 *  How      |  Radix Tooltip underneath (the delay, Escape, focus
 *           |  opening it). `Tooltip` is the whole thing from props;
 *           |  the parts are there for a screen that needs its own.
 *           |  A long press (480 ms) on touch opens it for 1.6 s (the
 *           |  only time it is held open from outside Radix's own
 *           |  state); the press that follows still reaches the
 *           |  control.
 *  Note     |  A tooltip describes; the control is named by its own
 *           |  words or aria-label. In development a control with no
 *           |  name of its own is reported (console.warn), because
 *           |  the tooltip would be its only label.
 * ------------------------------------------------------------------
 */

import * as RT from '@radix-ui/react-tooltip';
import {
  type ComponentPropsWithRef,
  createContext,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

/** The rest before a tooltip shows: short, so it answers a pause, not a pass. */
export const TIP_DELAY = 350;
const LONG_PRESS = 480;
const TOUCH_SHOW = 1600;

function TipContent({
  className,
  sideOffset = 6,
  collisionPadding = 8,
  ...rest
}: ComponentPropsWithRef<typeof RT.Content>) {
  return (
    <RT.Content
      {...rest}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cx('ap-tip', className)}
    />
  );
}

/** Whether an element is named by something other than a tooltip. */
export function hasOwnName(el: Element): boolean {
  if (el.getAttribute('aria-label')?.trim()) return true;
  if (el.getAttribute('aria-labelledby')?.trim()) return true;
  if (el.getAttribute('title')?.trim()) return true;
  if ((el.textContent ?? '').trim()) return true;
  // An image inside that carries a name (an <img alt>) names the control too.
  return Boolean(el.querySelector('img[alt]:not([alt=""]), [role="img"][aria-label]'));
}

export interface TooltipProps {
  /** What the tooltip says: a description of the control, never its only name. */
  content: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  /** The control. It must carry its own name (its words or aria-label). */
  children: ReactNode;
  /** Props for the trigger (a menu's trigger passes its own here). */
  triggerProps?: Omit<ComponentPropsWithRef<typeof RT.Trigger>, 'children' | 'asChild'>;
  delay?: number;
}

/**
 * A tooltip on one control. On touch a long press shows it for a moment, since nothing hovers there; a
 * tap still works the control.
 */
function TooltipBox({ content, side = 'top', children, triggerProps, delay = TIP_DELAY }: TooltipProps) {
  // Radix keeps the tooltip's own state (hover, focus, the provider's skip); a long press on touch holds it open
  // for a moment by taking control only then.
  const [touchShown, setTouchShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hide = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const touchOpen = useRef(false);
  const node = useRef<HTMLElement | null>(null);
  // A trigger outside (a menu's) holds a ref to the control too; the callback below is stable, so it reads it here.
  const outerRef = useRef(triggerProps?.ref);
  outerRef.current = triggerProps?.ref;
  const setNode = useCallback((el: HTMLButtonElement | null) => {
    node.current = el;
    const outer = outerRef.current;
    if (typeof outer === 'function') outer(el);
    else if (outer) outer.current = el;
  }, []);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      clearTimeout(hide.current);
    },
    [],
  );

  // A tooltip is never the only label: say so in development when the control has no name of its own.
  useEffect(() => {
    const el = node.current;
    if (!el || !(import.meta as { env?: { DEV?: boolean } }).env?.DEV) return;
    if (!hasOwnName(el))
      console.warn(
        'Tooltip: this control has no name of its own; give it words or an aria-label, the tooltip only describes it.',
        el,
      );
  }, []);

  const outerDown = triggerProps?.onPointerDown;
  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLButtonElement>) => {
      outerDown?.(e);
      if (e.pointerType !== 'touch') return;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        touchOpen.current = true;
        setTouchShown(true);
        clearTimeout(hide.current);
        hide.current = setTimeout(() => {
          touchOpen.current = false;
          setTouchShown(false);
        }, TOUCH_SHOW);
      }, LONG_PRESS);
    },
    [outerDown],
  );
  const cancel = useCallback(() => clearTimeout(timer.current), []);

  return (
    <RT.Root delayDuration={delay} {...(touchShown ? { open: true } : {})}>
      <RT.Trigger
        asChild
        {...triggerProps}
        ref={setNode}
        onPointerDown={onPointerDown}
        onPointerUp={(e) => {
          cancel();
          triggerProps?.onPointerUp?.(e);
        }}
        onPointerCancel={cancel}
        onContextMenu={(e) => {
          // A long press on touch opens the system menu too; the tooltip is what it was asking for.
          if (touchOpen.current) e.preventDefault();
          triggerProps?.onContextMenu?.(e);
        }}
      >
        {children}
      </RT.Trigger>
      <RT.Portal>
        <TipContent side={side}>{content}</TipContent>
      </RT.Portal>
    </RT.Root>
  );
}

/** True under a TooltipProvider, so a part that carries a tooltip of its own (IconButton) knows whether it needs one. */
const Provided = createContext(false);

/** Wraps the app once: one delay for every tooltip, and moving between controls shows the next at once. */
export function TooltipProvider({ children, delay = TIP_DELAY }: { children: ReactNode; delay?: number }) {
  return (
    <Provided.Provider value>
      <RT.Provider delayDuration={delay} skipDelayDuration={200}>
        {children}
      </RT.Provider>
    </Provided.Provider>
  );
}

/**
 * Focus that arrives without the keyboard (a dialog opening and putting focus on its first button) is not a
 * pause or a Tab, so it does not open a tooltip: it would show with every dialog, and the first Escape would
 * close it instead of the dialog. Radix skips its own opening when this handler prevents the default.
 */
function onlyKeyboardFocus(e: FocusEvent<HTMLButtonElement>) {
  try {
    if (!e.currentTarget.matches(':focus-visible')) e.preventDefault();
  } catch {
    /* an engine without :focus-visible: let the tooltip open as Radix would */
  }
}

/**
 * The tooltip a control carries by default: its name and, when it has one, its shortcut. Under the app's
 * TooltipProvider it joins the one delay (moving along a row of controls shows the next at once); on its own,
 * in a test or a standalone screen, it brings a provider with it, so it never throws.
 */
export function LabelTip({
  label,
  shortcut,
  side,
  children,
}: {
  label: string;
  /** Keys as they are written for this computer: "Ctrl K" or ["Ctrl", "K"]. */
  shortcut?: string | readonly string[];
  side?: TooltipProps['side'];
  children: ReactNode;
}) {
  const provided = useContext(Provided);
  const keys = typeof shortcut === 'string' ? shortcut.split(' ').filter(Boolean) : (shortcut ?? []);
  const tip = (
    <TooltipBox
      {...(side ? { side } : {})}
      triggerProps={{ onFocus: onlyKeyboardFocus }}
      content={
        <>
          <span>{label}</span>
          {keys.length ? (
            <span className="ap-tip__keys">
              {keys.map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </span>
          ) : null}
        </>
      }
    >
      {children}
    </TooltipBox>
  );
  return provided ? (
    tip
  ) : (
    <RT.Provider delayDuration={TIP_DELAY} skipDelayDuration={200}>
      {tip}
    </RT.Provider>
  );
}

/** The tooltips family: `<Tooltip content>` from props, or the parts for a screen's own. */
export const Tooltip = /* @__PURE__ */ Object.assign(TooltipBox, {
  Provider: RT.Provider,
  Root: RT.Root,
  Trigger: RT.Trigger,
  Portal: RT.Portal,
  Content: TipContent,
  Arrow: RT.Arrow,
});
