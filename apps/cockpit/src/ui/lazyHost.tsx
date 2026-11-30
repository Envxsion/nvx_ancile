/**
 * ------------------------------------------------------------------
 *  Title    |  Hosts that load after the shell
 *  Ref      |  ROADMAP P1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Overlays and panels (palette, help, approvals, the code
 *           |  and artifact panels) draw nothing until something opens
 *           |  them. Their code does not need to be in the first
 *           |  download, only here soon after.
 *  How      |  lazyHost wraps a named export in React.lazy and an empty
 *           |  Suspense, so the shell paints first and the host's chunk
 *           |  follows. Anything that waits on it renders nothing for
 *           |  that moment. Every host made registers its loader, so
 *           |  preloadLazyHosts() can have them all in before they are
 *           |  needed: a test that renders a screen with lazy parts
 *           |  waits for them first instead of racing the chunk (the
 *           |  dev server transforms one on first use, which takes
 *           |  longer than any assertion waits when the machine is busy).
 * ------------------------------------------------------------------
 */

import {
  type ComponentType,
  type LazyExoticComponent,
  lazy,
  type ReactNode,
  Suspense,
  useState,
} from 'react';
import { ErrorBoundary } from './ErrorBoundary';

const registered = new Set<() => Promise<unknown>>();

/** Load every lazy host made so far, and resolve when they are all in (a failed one is left to fail where it is used). */
export function preloadLazyHosts(): Promise<void> {
  return Promise.all([...registered].map((load) => load().catch(() => undefined))).then(() => undefined);
}

/**
 * A component that loads on demand, with no host around it (its caller supplies the Suspense). Like a host, it
 * registers its loader, so preloadLazyHosts() has it in before a test needs it.
 */
// biome-ignore lint/suspicious/noExplicitAny: a component of any props, whatever the module exports
export function lazyChunk<C extends ComponentType<any>, K extends string>(
  load: () => Promise<Record<K, C>>,
  name: K,
): LazyExoticComponent<C> {
  registered.add(load);
  return lazy(async () => ({ default: (await load())[name] }));
}

export function lazyHost<M, K extends keyof M, P = never>(
  load: () => Promise<M>,
  name: K,
  /** What stands in while the chunk loads: give it the size of the real thing so nothing jumps (a function gets the props). */
  fallback: ReactNode | ((props: P) => ReactNode) = null,
): M[K] extends ComponentType<infer P> ? ComponentType<P> : never {
  registered.add(load);
  const make = () => lazy(async () => ({ default: (await load())[name] as ComponentType<object> }));
  let Inner = make();
  // A chunk that failed to load asks again in place (ER1); other failures stay inside this host.
  const Host = (props: object) => {
    const [attempt, setAttempt] = useState(0);
    return (
      <ErrorBoundary
        key={attempt}
        scope="lazy"
        quiet
        onRetry={() => {
          Inner = make();
          setAttempt((n) => n + 1);
        }}
      >
        <Suspense fallback={typeof fallback === 'function' ? fallback(props as P) : fallback}>
          <Inner {...props} />
        </Suspense>
      </ErrorBoundary>
    );
  };
  return Host as never;
}

/**
 * Fetch these chunks once the page has drawn and the browser is idle, so the first click on
 * something that loads on demand (a receipt, a flow's teamwork) finds it already here.
 */
export function preloadOnIdle(...loaders: (() => Promise<unknown>)[]): void {
  const run = () => {
    for (const load of loaders) void load().catch(() => {});
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 4_000 });
  else setTimeout(run, 1_500);
}
