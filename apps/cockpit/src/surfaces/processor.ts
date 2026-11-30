/**
 * ------------------------------------------------------------------
 *  Title    |  The surface processor: A2UI 1.0 messages into state
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §9.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Keep a surface's components by id and its data by JSON
 *           |  Pointer path, and tell only what depends on a path when
 *           |  that path changes, so `updateDataModel` at
 *           |  `/options/1/label` redraws one option and nothing else.
 *  How      |  apply(message) takes the life-cycle messages the
 *           |  contracts compile (createSurface, updateComponents,
 *           |  updateDataModel, deleteSurface). set(path, value) is an
 *           |  input writing the local model at once (data reaches Core
 *           |  only on an answer). subscribe(path) is notified when that
 *           |  path, a parent of it or a child of it changes.
 *           |  useSurfaceValue(processor, path) is the React hook.
 *  Note     |  A few hundred lines is all the part of A2UI's renderer
 *           |  Ancile needs; the renderer itself is not used. Nothing
 *           |  here runs on a timer.
 * ------------------------------------------------------------------
 */

import {
  type A2uiComponent,
  type A2uiMessage,
  readPointer,
  SURFACE_CATALOG_ID,
  writePointer,
} from '@nvx/contracts';
import { useSyncExternalStore } from 'react';

type Listener = () => void;

const isBinding = (v: unknown): v is { '@path': string } =>
  typeof v === 'object' && v !== null && typeof (v as { '@path'?: unknown })['@path'] === 'string';

/** Is `a` the same path as `b`, above it or below it? A change at one is a change for the other. */
const related = (a: string, b: string): boolean => {
  const x = a.replace(/\/+$/, '');
  const y = b.replace(/\/+$/, '');
  return x === y || x === '' || y === '' || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
};

export class SurfaceProcessor {
  surfaceId = '';
  catalogId = '';
  extensions: Record<string, unknown> = {};
  private comps = new Map<string, A2uiComponent>();
  private data: unknown = {};
  private subs = new Map<string, Set<Listener>>();
  private version = 0;
  /** True from a `createSurface` until a `deleteSurface`. */
  alive = false;

  /**
   * Take one life-cycle message. Messages may come from outside (XP7a), so the shape is not trusted: a message for
   * another surface, one before the surface exists or after it is deleted, and a component without an id are ignored.
   * Other messages (a function call, a reply) are not the processor's.
   */
  apply(m: A2uiMessage): void {
    if ('createSurface' in m) {
      const c = m.createSurface;
      this.surfaceId = c.surfaceId;
      this.catalogId = c.catalogId ?? '';
      this.extensions = c.metadata?.extensions ?? {};
      this.comps = new Map(
        (Array.isArray(c.components) ? c.components : [])
          .filter((x) => typeof x === 'object' && x !== null && typeof x.id === 'string')
          .map((x) => [x.id, x]),
      );
      this.data = structuredClone(c.dataModel ?? {});
      this.alive = true;
      this.notify('');
    } else if ('updateComponents' in m) {
      if (!this.alive || m.updateComponents.surfaceId !== this.surfaceId) return;
      for (const x of m.updateComponents.components ?? [])
        if (typeof x === 'object' && x !== null && typeof x.id === 'string') this.comps.set(x.id, x);
      this.notify('');
    } else if ('updateDataModel' in m) {
      const u = m.updateDataModel;
      if (!this.alive || u.surfaceId !== this.surfaceId) return;
      this.set(u.path ?? '/', u.value);
    } else if ('deleteSurface' in m) {
      if (m.deleteSurface.surfaceId !== this.surfaceId) return;
      this.alive = false;
      this.comps.clear();
      this.data = {};
      this.notify('');
    }
  }

  /** A component by id. Nothing draws until `root` exists. */
  component(id: string): A2uiComponent | undefined {
    return this.comps.get(id);
  }

  get root(): A2uiComponent | undefined {
    return this.comps.get('root');
  }

  /** Does this catalogue belong to Ancile? A surface from another catalogue is not drawn here. */
  get ours(): boolean {
    return this.catalogId === SURFACE_CATALOG_ID;
  }

  get(path: string): unknown {
    return readPointer(this.data, path);
  }

  /** A value that may be a binding: `{ "@path": "/x" }` is read from the model, anything else is itself. */
  resolve<T = unknown>(v: unknown): T {
    return (isBinding(v) ? this.get(v['@path']) : v) as T;
  }

  /** An input writing the local model: only what depends on that path is told. */
  set(path: string, value: unknown): void {
    this.data = writePointer(this.data, path, value);
    this.notify(path);
  }

  /** The values an action event sends, with every binding in its context read now. */
  context(event: { context?: Record<string, unknown> } | undefined): Record<string, unknown> {
    return Object.fromEntries(Object.entries(event?.context ?? {}).map(([k, v]) => [k, this.resolve(v)]));
  }

  subscribe(path: string, fn: Listener): () => void {
    const set = this.subs.get(path) ?? new Set();
    set.add(fn);
    this.subs.set(path, set);
    return () => {
      set.delete(fn);
      if (set.size === 0) this.subs.delete(path);
    };
  }

  /** How many listeners are waiting on any path (a test reads it: a surface that is gone leaves none). */
  get listeners(): number {
    let n = 0;
    for (const s of this.subs.values()) n += s.size;
    return n;
  }

  /** What a hook compares to see that the model changed. */
  get stamp(): number {
    return this.version;
  }

  private notify(changed: string): void {
    this.version += 1;
    for (const [p, set] of this.subs) if (related(p, changed)) for (const fn of [...set]) fn();
  }
}

/** A value at a path, drawn again only when that path (or something inside it) changes. */
export function useSurfaceValue<T = unknown>(p: SurfaceProcessor, path: string): T {
  // The snapshot is the value itself: a write makes a new object only along the path it changed.
  return useSyncExternalStore(
    (fn) => p.subscribe(path, fn),
    () => p.get(path) as T,
    () => p.get(path) as T,
  );
}
