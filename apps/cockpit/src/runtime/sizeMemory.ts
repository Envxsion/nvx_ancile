/**
 * ------------------------------------------------------------------
 *  Title    |  Size memory
 *  Ref      |  UR1 · DESIGN §13.10 · docs/layout.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every component remembers its last real size, so its
 *           |  loading state takes that shape and nothing shifts when
 *           |  the content lands. Lists remember how many rows they
 *           |  had; panels remember their height.
 *  How      |  A keyed store: display setup, then the component's
 *           |  key, then the size class it was drawn at. `remember`
 *           |  writes, `recall` reads (the same class, else the most
 *           |  recent). `useSizeMemory` measures an element while
 *           |  its content is real and hands back a style for the
 *           |  skeleton. Kept in this browser (localStorage), at most
 *           |  MAX_ENTRIES keys, the oldest dropped first; written a
 *           |  second after the last change, and when the page hides.
 *  Note     |  Device only, never synced: sizes belong to a screen.
 *           |  A bad or missing copy is an empty memory, never an
 *           |  error: a skeleton then uses the component's fallback.
 * ------------------------------------------------------------------
 */

import { type CSSProperties, type RefObject, useLayoutEffect, useSyncExternalStore } from 'react';
import { contextEngine } from './context';
import { SIZE_NAMES, type SizeClass, usePaneSize } from './sizeClass';

export const SIZE_MEMORY_KEY = 'nvx.ancile.sizes';
export const MAX_ENTRIES = 400;
const WRITE_AFTER_MS = 1_000;

export interface RememberedSize {
  /** Content width and height, CSS pixels. */
  w: number;
  h: number;
  /** For a list: how many rows it had. */
  rows?: number;
  /** When, for dropping the oldest. */
  at: number;
}

type Entry = Partial<Record<SizeClass, RememberedSize>>;
type Store = Record<string, Entry>;

let store: Store | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
let version = 0;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const isSize = (v: unknown): v is RememberedSize => {
  const s = v as RememberedSize;
  return (
    typeof s === 'object' &&
    s !== null &&
    Number.isFinite(s.w) &&
    Number.isFinite(s.h) &&
    s.w >= 0 &&
    s.h >= 0 &&
    Number.isFinite(s.at) &&
    (s.rows === undefined || (Number.isInteger(s.rows) && s.rows >= 0))
  );
};

/** Read the stored copy, keeping only entries that are well formed. */
function load(): Store {
  if (store) return store;
  const out: Store = {};
  try {
    const raw = storage()?.getItem(SIZE_MEMORY_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (parsed && typeof parsed === 'object')
      for (const [k, e] of Object.entries(parsed as Record<string, unknown>)) {
        if (!e || typeof e !== 'object') continue;
        const entry: Entry = {};
        for (const [c, s] of Object.entries(e as Record<string, unknown>))
          if ((SIZE_NAMES as readonly string[]).includes(c) && isSize(s)) entry[c as SizeClass] = s;
        if (Object.keys(entry).length) out[k] = entry;
      }
  } catch {
    /* unreadable: start empty */
  }
  store = out;
  return out;
}

const newest = (e: Entry) => Math.max(...Object.values(e).map((s) => s?.at ?? 0));

/** Write now. Called a second after the last change and when the page hides. */
export function saveSizeMemory(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  const s = load();
  const keys = Object.keys(s);
  if (keys.length > MAX_ENTRIES)
    for (const k of keys
      .sort((a, b) => newest(s[a] as Entry) - newest(s[b] as Entry))
      .slice(0, keys.length - MAX_ENTRIES))
      delete s[k];
  try {
    storage()?.setItem(SIZE_MEMORY_KEY, JSON.stringify(s));
  } catch {
    /* full or private: this session keeps it */
  }
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', () => timer && saveSizeMemory());

/** The full key: sizes differ from one display setup to the next. */
export const memoryKey = (component: string, setup = contextEngine().snapshot().settled.display.key) =>
  `${setup}|${component}`;

/** Keep a real size. Ignores a box with nothing in it (a hidden pane is not a size). */
export function remember(
  component: string,
  cls: SizeClass,
  size: Omit<RememberedSize, 'at'>,
  setup?: string,
): void {
  if (!(size.w > 0 && size.h > 0)) return;
  const key = memoryKey(component, setup);
  const s = load();
  const entry = s[key] ?? {};
  s[key] = entry;
  const old = entry[cls];
  const w = Math.round(size.w);
  const h = Math.round(size.h);
  if (old && old.w === w && old.h === h && old.rows === size.rows) return;
  entry[cls] = { w, h, ...(size.rows !== undefined ? { rows: size.rows } : {}), at: Date.now() };
  version++;
  for (const fn of listeners) fn();
  if (timer) clearTimeout(timer);
  timer = setTimeout(saveSizeMemory, WRITE_AFTER_MS);
}

/** The last real size at this class, else the most recent at any class. */
export function recall(component: string, cls?: SizeClass, setup?: string): RememberedSize | undefined {
  const entry = load()[memoryKey(component, setup)];
  if (!entry) return undefined;
  if (cls && entry[cls]) return entry[cls];
  let best: RememberedSize | undefined;
  for (const s of Object.values(entry)) if (s && (!best || s.at > best.at)) best = s;
  return best;
}

/** Forget everything (Settings › Advanced, and tests). */
export function forgetSizes(): void {
  store = {};
  version++;
  for (const fn of listeners) fn();
  try {
    storage()?.removeItem(SIZE_MEMORY_KEY);
  } catch {
    /* nothing kept */
  }
}

/** Tests: drop what is in memory, so the next read comes from storage (a reload). */
export function reloadSizeMemory(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  store = null;
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/**
 * Measure `ref` while `real` is true (the content has landed) and keep its size under `component`; give back
 * the remembered size and a style that makes a skeleton that size. `fallback` is the height (or rows) to use
 * the first time.
 */
export function useSizeMemory(
  component: string,
  ref: RefObject<HTMLElement | null>,
  opts: { real: boolean; rows?: number; fallback?: { h?: number; rows?: number } },
): { size: RememberedSize | undefined; style: CSSProperties; rows: number | undefined } {
  const setup = useSyncExternalStore(
    (fn) => contextEngine().subscribe(fn),
    () => contextEngine().snapshot().settled.display.key,
    () => '',
  );
  useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
  // Kept under the class of the pane it is drawn in, so a slim pane and a wide one each keep their own.
  const cls = usePaneSize().size;
  const { real, rows } = opts;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!real || !el) return;
    const keep = () => {
      const r = el.getBoundingClientRect();
      remember(component, cls, { w: r.width, h: r.height, ...(rows !== undefined ? { rows } : {}) }, setup);
    };
    keep();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(keep);
    ro.observe(el);
    return () => ro.disconnect();
  }, [component, ref, real, rows, setup, cls]);

  const size = recall(component, cls, setup);
  const h = size?.h ?? opts.fallback?.h;
  return {
    size,
    rows: size?.rows ?? opts.fallback?.rows,
    style: h ? { minHeight: h } : {},
  };
}
