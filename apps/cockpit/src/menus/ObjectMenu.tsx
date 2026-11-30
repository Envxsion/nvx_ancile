/**
 * ------------------------------------------------------------------
 *  Title    |  The object menu
 *  Ref      |  CX1 §1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one menu every object has: a header when it needs
 *           |  one, a quick row of four icon buttons, a "Now" slot of
 *           |  at most two, the fixed groups, then the destructive
 *           |  ones last. Typing filters it. It teaches a shortcut
 *           |  once, with a glow.
 *  How      |  A solid raised layer (aperture's Slab, layer 4) drawn
 *           |  where it was asked for and placed before it is first
 *           |  painted, so nothing shifts. Roving focus on the rows:
 *           |  arrows move, Left and Right move along the quick row
 *           |  and into or out of a one-level list, Enter runs, Esc
 *           |  closes and gives focus back. The rows are computed once
 *           |  when it opens (menus/model.ts) and never again, so the
 *           |  menu does not rearrange under the pointer. A disabled
 *           |  row says why on hover and focus. The menu Arrives,
 *           |  growing from where it was asked for, and Withdraws the
 *           |  way it came (motion intents, D11, on the raised layer's
 *           |  timing); a close while it is still arriving turns back
 *           |  from where it is. Reduced motion: a short fade. Nothing
 *           |  runs while it is not open.
 *  Note     |  Every row calls the handler its screen already had for
 *           |  the same action, inside the click, so clipboard and
 *           |  new-window calls keep their user gesture. Approval rows
 *           |  are safety-class: no filter, no ranking, no counting.
 * ------------------------------------------------------------------
 */

import { type Frames, playIntent, reverseOf, Slab } from '@nvx/aperture';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { layerInputProps } from '../runtime/context';
import { Icon } from '../ui/Icon';
import { Kbd } from '../ui/primitives';
import { habits, markTaught, recordUse } from './habits';
import { outsidePress } from './loader';
import { buildMenu, filterMenu, type MenuItem, type MenuModel, type MenuTarget } from './model';
import { type Anchor, type Box, place, placeSub } from './place';
import { usePinnedIds } from './yours';

export type OpenVia = 'pointer' | 'keyboard' | 'touch' | 'button';

/** How a menu panel comes in: it grows from where it was asked for (its transform-origin). Leaving reverses it. */
const ARRIVE: Frames = {
  from: { x: 0, y: 0, scale: 0.96, opacity: 0 },
  to: { x: 0, y: 0, scale: 1, opacity: 1 },
};
/** Menus live on the raised layer (DX1 §05): nearer moves faster. */
const LAYER = 4;

interface Props {
  target: MenuTarget;
  anchor: Anchor;
  via: OpenVia;
  /** Where focus goes back to when the menu closes without choosing. */
  returnTo: HTMLElement | null;
  /** The menu is gone: the component that opened it drops it. */
  onClose: () => void;
  /** Gallery and tests: a menu already built, in place of the target's. */
  model?: MenuModel;
}

/** One line of what the pointer or focus is on and cannot use. */
interface Tip {
  text: string;
  keys?: string | undefined;
  box: Box;
}

const view = () => ({ w: window.innerWidth, h: window.innerHeight });

/**
 * Interface zoom is CSS zoom on the body (Settings, Appearance). The pointer, rects and the window are in
 * the screen's pixels; a style's `left` and a menu's own width are in the zoomed page's. Placement is worked
 * out in screen pixels and written back divided by this.
 */
function zoomNow(): number {
  const z = Number.parseFloat(getComputedStyle(document.body).zoom);
  return Number.isFinite(z) && z > 0 ? z : 1;
}

/**
 * Where to measure. On the page that is the window. Drawn inside a modal card (an approval: the card is
 * `translate`d and scrolls, so a fixed menu inside it would be misplaced, and one outside it would lose focus
 * to the card's trap) it is the card's own visible area, and the menu is positioned within it. A card's
 * answer buttons (`data-protected-action`) are never covered by the menu: the area ends above the first of
 * them, so the card's visibility check, which pauses answers while something covers them, is never tripped.
 */
function frameOf(c: HTMLElement | null | undefined) {
  const z = zoomNow();
  if (!c)
    return {
      z,
      view: view(),
      anchor: (a: Anchor) => a,
      box: (b: Box) => b,
      out: (left: number, top: number) => ({ left: left / z, top: top / z }),
    };
  const r = c.getBoundingClientRect();
  const ox = r.left + c.clientLeft * z;
  const oy = r.top + c.clientTop * z;
  let h = c.clientHeight * z;
  // The menu's own rows carry the mark too (below): they are what is being placed, not what must stay clear.
  for (const b of c.querySelectorAll('[data-protected-action]:not(.omenu__item)')) {
    const top = b.getBoundingClientRect().top - oy;
    if (top > 0) h = Math.min(h, top - 6);
  }
  const mv = (b: Box): Box => ({
    left: b.left - ox,
    top: b.top - oy,
    right: b.right - ox,
    bottom: b.bottom - oy,
  });
  return {
    z,
    view: { w: c.clientWidth * z, h: Math.max(h, 0) },
    anchor: (a: Anchor): Anchor =>
      'at' in a ? { at: { x: a.at.x - ox, y: a.at.y - oy } } : { box: mv(a.box) },
    box: mv,
    out: (left: number, top: number) => ({ left: left / z + c.scrollLeft, top: top / z + c.scrollTop }),
  };
}
const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};

/** The rows the arrow keys visit: the quick row is one row of cells, every other row is a row. */
type NavRow = MenuItem[];

function rowsOf(m: MenuModel, items: MenuItem[] | null): NavRow[] {
  if (items) return items.map((i) => [i]);
  return [
    ...(m.quick.length ? [m.quick] : []),
    ...m.now.map((i) => [i]),
    ...m.groups.flatMap((g) => g.items.map((i) => [i])),
  ];
}

const sameKey = (a: string | null, b: string) => a === b;

/** The row with this key. (Not a selector: keys hold dots and hashes.) */
function rowEl(scope: ParentNode | null | undefined, key: string): HTMLElement | null {
  if (!scope) return null;
  for (const el of scope.querySelectorAll<HTMLElement>('[data-mk]')) if (el.dataset.mk === key) return el;
  return null;
}

export function ObjectMenu({ target, anchor, via, returnTo, onClose, model: given }: Props) {
  // The Yours group: the Pro module's pins for this kind, unless the caller supplied its own (never without Pro).
  const pro = usePinnedIds(target.kind);
  const model = useMemo(
    () => given ?? buildMenu(target.pins ? target : { ...target, pins: pro }, habits),
    [target, given, pro],
  );
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [openSub, setOpenSub] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [sizedFor] = useState(() => layerInputProps(via));
  const [tip, setTip] = useState<Tip | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const subPanel = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const tipEl = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const arrived = useRef(false);

  const filtered = useMemo(() => (query ? filterMenu(model, query) : null), [model, query]);
  const rows = useMemo(() => rowsOf(model, filtered?.items ?? null), [model, filtered]);
  const subItem = useMemo(() => {
    if (!openSub) return null;
    for (const r of rows) for (const i of r) if (i.key === openSub && i.sub) return i;
    return null;
  }, [openSub, rows]);

  const finish = useCallback(
    (focusBack: boolean) => {
      if (done.current) return;
      done.current = true;
      const el = panel.current;
      const gone = () => {
        onClose();
        if (focusBack && returnTo?.isConnected) returnTo.focus({ preventScroll: true });
      };
      if (!el) return gone();
      // Withdraw the way it came, from wherever it is now (even mid-arrival).
      const out = playIntent(el, 'withdraw', reverseOf(ARRIVE), { layer: LAYER, hold: true });
      if (subPanel.current)
        playIntent(subPanel.current, 'withdraw', reverseOf(ARRIVE), { layer: LAYER, hold: true });
      if (!out.animating) return gone();
      setClosing(true);
      // If the browser never reports it ending, leave anyway, a little after it should have.
      let left = false;
      const leave = () => {
        if (left) return;
        left = true;
        gone();
      };
      const t = setTimeout(leave, out.resolved.ms + 60);
      void out.finished.then(() => {
        clearTimeout(t);
        leave();
      });
    },
    [onClose, returnTo],
  );

  // Placed before the first paint: the menu is at its final place when it first shows, and again when a
  // filter changes its height.
  // biome-ignore lint/correctness/useExhaustiveDependencies: filtered and model change the menu's size
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const f = frameOf(target.container);
    const p = place(f.anchor(anchor), { w: el.offsetWidth * f.z, h: el.scrollHeight * f.z }, f.view);
    const at = f.out(p.left, p.top);
    el.style.left = `${at.left}px`;
    el.style.top = `${at.top}px`;
    el.style.maxHeight = p.maxHeight ? `${p.maxHeight / f.z}px` : '';
    el.style.transformOrigin = p.origin;
    el.dataset.origin = p.origin;
    el.style.visibility = 'visible';
    // It arrives once, when it is first placed; a filter that changes its height does not play it again.
    if (!arrived.current) {
      arrived.current = true;
      playIntent(el, 'arrive', ARRIVE, { layer: LAYER });
    }
  }, [anchor, filtered, model]);

  useLayoutEffect(() => {
    const el = subPanel.current;
    const host = subItem && rowEl(panel.current, subItem.key);
    if (!el || !host) return;
    const f = frameOf(target.container);
    const p = placeSub(f.box(boxOf(host)), { w: el.offsetWidth * f.z, h: el.scrollHeight * f.z }, f.view);
    const at = f.out(p.left, p.top);
    el.style.left = `${at.left}px`;
    el.style.top = `${at.top}px`;
    el.style.maxHeight = p.maxHeight ? `${p.maxHeight / f.z}px` : '';
    el.style.transformOrigin = p.origin;
    el.style.visibility = 'visible';
    playIntent(el, 'arrive', ARRIVE, { layer: LAYER });
  }, [subItem, target.container]);

  // A shortcut glows once, then the menu knows it has taught it.
  useEffect(() => {
    for (const i of [...model.quick, ...model.now, ...model.groups.flatMap((g) => g.items)])
      if (i.teach && i.habit) markTaught(i.habit.action);
  }, [model]);

  // Focus follows the active row once the rows it belongs to are drawn (a filter, or a list just opened).
  const focusNext = useRef<string | null>(null);
  const [, redraw] = useState(0);
  const focusKey = useCallback((key: string | null) => {
    setActive(key);
    focusNext.current = key;
    redraw((n) => n + 1);
  }, []);
  useLayoutEffect(() => {
    const key = focusNext.current;
    if (!key) return;
    const el = rowEl(root.current, key);
    if (el) {
      focusNext.current = null;
      el.focus({ preventScroll: false });
    }
  });

  // Open: keyboard and "…" put focus on the first row; the pointer puts it on the menu itself.
  // biome-ignore lint/correctness/useExhaustiveDependencies: opening is a one-time event
  useEffect(() => {
    if (via === 'keyboard' || via === 'button') {
      const first = rows[0]?.[0];
      if (first) focusKey(first.key);
    } else if (!target.keepSelection)
      panel.current?.querySelector<HTMLElement>('[role="menu"]')?.focus({ preventScroll: true });
  }, []);

  // What Escape does: close a one-level list first, then the menu, and give focus back.
  const onEscape = useRef(() => {});
  onEscape.current = () => {
    if (openSub) {
      const host = openSub;
      setOpenSub(null);
      focusKey(host);
    } else finish(true);
  };

  // Anything outside closes it; so does the window changing under it.
  useEffect(() => {
    const out = (e: Event) => {
      if (root.current?.contains(e.target as Node)) return;
      outsidePress.at = performance.now();
      outsidePress.target = e.target;
      finish(false);
    };
    const move = (e: Event) => {
      if (e.target instanceof Node && root.current?.contains(e.target)) return;
      finish(false);
    };
    // Escape is taken on the way down, before a modal card (a Radix dialog) can close itself under the menu.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      onEscape.current();
    };
    // A menu for highlighted words must not take focus (that would let go of the highlight), so until a key
    // moves focus into it, the keys typed on the page are the menu's.
    const keys = (e: KeyboardEvent) => {
      if (root.current?.contains(document.activeElement)) return;
      if (e.defaultPrevented || e.key === 'Escape') return;
      onKeys.current(e as unknown as ReactKeyboardEvent<HTMLElement>);
    };
    document.addEventListener('pointerdown', out, true);
    window.addEventListener('keydown', esc, true);
    if (target.keepSelection) window.addEventListener('keydown', keys);
    window.addEventListener('blur', move);
    window.addEventListener('resize', move);
    window.addEventListener('scroll', move, true);
    return () => {
      document.removeEventListener('pointerdown', out, true);
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('keydown', keys);
      window.removeEventListener('blur', move);
      window.removeEventListener('resize', move);
      window.removeEventListener('scroll', move, true);
    };
  }, [finish, target.keepSelection]);

  const choose = (item: MenuItem, how: 'mouse' | 'menu') => {
    if (item.disabled) {
      const el = rowEl(root.current, item.key);
      if (el) setTip({ text: item.disabled, box: boxOf(el) });
      return;
    }
    if (item.sub) {
      setOpenSub(item.key);
      return;
    }
    if (item.habit) recordUse(item.habit.kind, item.habit.action, how);
    // The handler runs inside the click, so a clipboard write or a new window keeps its user gesture.
    try {
      void Promise.resolve(item.run()).catch(() => undefined);
    } catch {
      /* the handler reports its own failures; the menu has nothing to add */
    }
    finish(false);
    // Focus goes back only if nothing took it (a dialog, an editor, a rename box).
    setTimeout(() => {
      const a = document.activeElement;
      if ((!a || a === document.body) && returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    }, 0);
  };

  const moveRow = (from: string | null, dir: 1 | -1 | 'first' | 'last') => {
    const flat = rows;
    if (!flat.length) return;
    const at = flat.findIndex((r) => r.some((c) => c.key === from));
    const next =
      dir === 'first'
        ? 0
        : dir === 'last'
          ? flat.length - 1
          : at < 0
            ? dir === 1
              ? 0
              : flat.length - 1
            : (at + dir + flat.length) % flat.length;
    const col = at >= 0 ? Math.max(0, flat[at]?.findIndex((c) => c.key === from) ?? 0) : 0;
    const row = flat[next];
    const cell = row?.[Math.min(col, (row?.length ?? 1) - 1)];
    if (cell) focusKey(cell.key);
  };

  const onKeys = useRef<(e: ReactKeyboardEvent<HTMLElement>) => void>(() => {});
  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    const k = e.key;
    const cur = active;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      stop();
      // From inside a one-level list the arrows stay in the list.
      if (subItem && cur && subItem.sub?.some((c) => c.key === cur)) {
        const list = subItem.sub;
        const at = list.findIndex((c) => c.key === cur);
        const n = list[(at + (k === 'ArrowDown' ? 1 : -1) + list.length) % list.length];
        if (n) focusKey(n.key);
      } else moveRow(cur, k === 'ArrowDown' ? 1 : -1);
    } else if (k === 'Home' || k === 'End') {
      stop();
      moveRow(cur, k === 'Home' ? 'first' : 'last');
    } else if (k === 'ArrowRight' || k === 'ArrowLeft') {
      const row = rows.find((r) => r.some((c) => c.key === cur));
      const inSub = !!(subItem && cur && subItem.sub?.some((c) => c.key === cur));
      if (inSub && k === 'ArrowLeft') {
        stop();
        const host = openSub;
        setOpenSub(null);
        focusKey(host);
      } else if (row && row.length > 1) {
        stop();
        const at = row.findIndex((c) => c.key === cur);
        const n = row[(at + (k === 'ArrowRight' ? 1 : -1) + row.length) % row.length];
        if (n) focusKey(n.key);
      } else if (k === 'ArrowRight' && row?.[0]?.sub) {
        stop();
        setOpenSub(row[0].key);
        const first = row[0].sub[0];
        if (first) focusKey(first.key);
      }
    } else if (k === 'Enter' || (k === ' ' && !query)) {
      stop();
      const all = [...rows.flat(), ...(subItem?.sub ?? [])];
      const item = all.find((c) => c.key === cur);
      if (item) choose(item, 'menu');
    } else if (k === 'Tab') {
      stop();
      finish(true);
    } else if (k === 'Backspace' && query) {
      stop();
      setQuery(query.slice(0, -1));
      setOpenSub(null);
    } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && model.filterable) {
      stop();
      const q = query + k;
      setQuery(q);
      setOpenSub(null);
      // The first match is where Enter goes.
      const hit = filterMenu(model, q).items[0];
      focusKey(hit?.key ?? null);
    }
  };

  onKeys.current = onKeyDown;

  const showTip = (item: MenuItem, el: Element) => {
    if (item.disabled) setTip({ text: item.disabled, box: boxOf(el) });
    else setTip(null);
  };

  const rowProps = (item: MenuItem) => ({
    'data-mk': item.key,
    'data-active': sameKey(active, item.key) || undefined,
    'data-disabled': item.disabled ? '' : undefined,
    'data-danger': item.danger || undefined,
    'aria-disabled': item.disabled ? true : undefined,
    'aria-haspopup': item.sub ? ('menu' as const) : undefined,
    'aria-expanded': item.sub ? openSub === item.key : undefined,
    tabIndex: sameKey(active, item.key) ? 0 : -1,
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'touch') return;
      if (active !== item.key) {
        setActive(item.key);
        e.currentTarget.focus({ preventScroll: true });
      }
      showTip(item, e.currentTarget);
      if (item.sub) setOpenSub(item.key);
      else if (openSub && !subItem?.sub?.some((c) => c.key === item.key)) setOpenSub(null);
    },
    onPointerLeave: () => setTip(null),
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      setActive(item.key);
      showTip(item, e.currentTarget);
    },
    onClick: () => choose(item, 'mouse'),
  });

  const cell = (item: MenuItem) => (
    // biome-ignore lint/a11y/useFocusableInteractive: roving tabindex comes with rowProps below
    <span
      key={item.key}
      role="menuitem"
      className="omenu__q"
      aria-label={item.disabled ? `${item.label}, unavailable: ${item.disabled}` : item.label}
      {...rowProps(item)}
      onPointerMove={(e) => {
        if (e.pointerType !== 'touch') {
          if (active !== item.key) {
            setActive(item.key);
            e.currentTarget.focus({ preventScroll: true });
          }
          setOpenSub(null);
          setTip(
            item.disabled
              ? { text: item.disabled, box: boxOf(e.currentTarget) }
              : { text: item.label, keys: item.shortcut, box: boxOf(e.currentTarget) },
          );
        }
      }}
      onFocus={(e) => {
        setActive(item.key);
        setTip(
          item.disabled
            ? { text: item.disabled, box: boxOf(e.currentTarget) }
            : { text: item.label, keys: item.shortcut, box: boxOf(e.currentTarget) },
        );
      }}
    >
      {item.icon ? <Icon name={item.icon} size={16} /> : null}
    </span>
  );

  const row = (item: MenuItem, child?: ReactNode) => {
    const check = item.checked !== undefined;
    return (
      // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-checked goes with role menuitemcheckbox only
      <div
        key={item.key}
        role={check ? 'menuitemcheckbox' : 'menuitem'}
        aria-checked={check ? item.checked : undefined}
        aria-label={item.disabled ? `${item.label}, unavailable: ${item.disabled}` : undefined}
        className="omenu__item"
        data-now={item.now || undefined}
        data-safety={item.safety || undefined}
        data-primary={item.safety && item.action === 'approve-once' ? '' : undefined}
        // The approval card's own check (app/protected.ts) pauses its answers while something covers a
        // marked control; the menu's rows are marked too, so an open menu is held to the same rule.
        data-protected-action={model.safety ? '' : undefined}
        {...rowProps(item)}
      >
        {item.now ? (
          <Icon name="beacon" size={16} className="omenu__beacon" />
        ) : item.checked ? (
          <Icon name="check" size={14} />
        ) : item.icon ? (
          <Icon name={item.icon} size={14} />
        ) : (
          <span className="omenu__noicon" />
        )}
        <span className="omenu__text">{item.label}</span>
        {item.detail ? (
          <small className="omenu__detail" data-text="meta">
            {item.detail}
          </small>
        ) : null}
        {item.attention ? <i className="omenu__needs" role="img" aria-label="Needs you" /> : null}
        {item.shortcut ? (
          <span className="omenu__keys" data-teach={item.teach || undefined}>
            <Kbd keys={item.shortcut} />
          </span>
        ) : null}
        {item.sub ? <Icon name="chevronRight" size={12} className="omenu__chev" /> : null}
        {child}
      </div>
    );
  };

  const section = (items: MenuItem[], key: string) => (
    <div key={key} className="omenu__group" role="group" aria-label={key === 'yours' ? 'Yours' : undefined}>
      {items.map((i) => row(i))}
    </div>
  );

  const body = (() => {
    if (filtered)
      return (
        <>
          <div className="omenu__filter" role="status" aria-live="polite">
            <span className="omenu__typed">{query}</span>
            <span className="omenu__caret" aria-hidden="true" />
          </div>
          {filtered.items.length ? (
            <div className="omenu__group" role="group">
              {filtered.items.map((i) => row(i))}
            </div>
          ) : (
            <div className="omenu__note omenu__note--none">Nothing matches “{query}”.</div>
          )}
          <div className="omenu__note" data-text="meta">
            {filtered.items.length} of {filtered.total}
          </div>
        </>
      );
    return (
      <>
        {model.quick.length ? (
          <div className="omenu__quick" role="group" aria-label="Most used">
            {model.quick.map(cell)}
          </div>
        ) : null}
        {model.now.length ? (
          <>
            <div className="omenu__sep" role="separator" />
            {section(model.now, 'now')}
            <div className="omenu__sep" role="separator" />
          </>
        ) : null}
        {model.groups.map((g, i) => (
          <div key={g.group}>
            {i > 0 ? <div className="omenu__sep" role="separator" /> : null}
            {section(g.items, g.group)}
          </div>
        ))}
        {model.safety ? (
          <div className="omenu__note" data-text="meta">
            Only you can answer approvals.
          </div>
        ) : null}
      </>
    );
  })();

  const label = model.header ?? model.label;
  const subList = subItem?.sub;
  const node = (
    // biome-ignore lint/a11y/noStaticElementInteractions: keys pressed on any row of the menu bubble here
    <div
      ref={root}
      className="omenu-root"
      // Drawn for the input that opened it, at once: the menu is new, so nothing moves under the finger (UR1).
      {...sizedFor}
      data-closing={closing || undefined}
      data-kind={model.kind}
      data-contained={target.container ? '' : undefined}
      onKeyDown={onKeyDown}
      // The menu is not part of whatever it was opened on.
      onContextMenu={(e) => e.preventDefault()}
      // Words highlighted outside stay highlighted while a row is pressed.
      onMouseDown={target.keepSelection ? (e) => e.preventDefault() : undefined}
    >
      <Slab
        layer={4}
        cut="s"
        className="omenu"
        style={{ visibility: 'hidden' }}
        data-menu-panel=""
        faceProps={{ className: 'omenu__face' }}
        {...({ ref: panel } as object)}
      >
        <div
          className="omenu__inner"
          role="menu"
          aria-label={label}
          aria-orientation="vertical"
          tabIndex={-1}
        >
          {model.header && !filtered ? (
            <div className="omenu__head" data-text="meta">
              {model.header}
            </div>
          ) : null}
          {body}
        </div>
      </Slab>
      {subList ? (
        <Slab
          layer={4}
          cut="s"
          className="omenu omenu--sub"
          style={{ visibility: 'hidden' }}
          faceProps={{ className: 'omenu__face' }}
          {...({ ref: subPanel } as object)}
        >
          <div className="omenu__inner" role="menu" aria-label={subItem?.label}>
            {subList.map((c) => (
              <div key={c.key}>
                {c.line ? <div className="omenu__sep" role="separator" /> : null}
                {c.heading ? (
                  <div className="omenu__head" data-text="meta">
                    {c.heading}
                  </div>
                ) : null}
                {row(c)}
              </div>
            ))}
          </div>
        </Slab>
      ) : null}
      {tip ? <TipView tip={tip} el={tipEl} /> : null}
    </div>
  );

  return createPortal(node, target.container ?? document.body);
}

/** The words for a quick cell or for the reason a row is off: beside it, never in front of the pointer's path. */
function TipView({ tip, el }: { tip: Tip; el: React.RefObject<HTMLDivElement | null> }) {
  useLayoutEffect(() => {
    const t = el.current;
    if (!t) return;
    const z = zoomNow();
    const w = t.offsetWidth * z;
    const h = t.offsetHeight * z;
    const v = view();
    const below = tip.box.bottom + 6;
    const top = below + h > v.h - 8 ? tip.box.top - h - 6 : below;
    t.style.left = `${Math.max(8, Math.min(tip.box.left, v.w - w - 8)) / z}px`;
    t.style.top = `${Math.max(8, top) / z}px`;
    t.style.visibility = 'visible';
  }, [tip, el]);
  return (
    <div ref={el} className="omenu__tip ap-tip" role="tooltip" style={{ visibility: 'hidden' }}>
      <span>{tip.text}</span>
      {tip.keys ? <Kbd keys={tip.keys} /> : null}
    </div>
  );
}
