/**
 * ------------------------------------------------------------------
 *  Title    |  Safe defaults for the runtime
 *  Ref      |  DX5 · DESIGN §14.1 · docs/testing.md (DX5)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A component that reads the runtime (the attention
 *           |  arbiter, the context engine, the fidelity governor,
 *           |  the pane size) must draw in a place that has not set
 *           |  the runtime up: the states gallery, the Pro harness,
 *           |  the testbed pages, a unit test. Each hook answers with
 *           |  a quiet default there, and says so once in development.
 *  How      |  `devWarn(key, text)` records a warning once per key and
 *           |  prints it in development (never in a release build,
 *           |  never under a test, where `runtimeWarnings()` is the
 *           |  record to read). The hooks call it where their wire is
 *           |  missing; nothing here throws.
 *  Note     |  The default each hook falls back to is written beside
 *           |  that hook and held by test/runtimeBare.test.tsx, which
 *           |  renders every hook with no provider.
 * ------------------------------------------------------------------
 */

const seen = new Set<string>();
const log: string[] = [];

const isDev = (): boolean => {
  try {
    return Boolean(import.meta.env?.DEV);
  } catch {
    return false;
  }
};
const isTest = (): boolean => {
  try {
    return import.meta.env?.MODE === 'test';
  } catch {
    return false;
  }
};

/** Say once, in development, that a part of the runtime is running on its default. */
export function devWarn(key: string, text: string): void {
  if (!isDev() || seen.has(key)) return;
  seen.add(key);
  log.push(`${key}: ${text}`);
  if (!isTest()) console.warn(`[ancile runtime] ${text}`);
}

/** What has been said so far (`key: text`), for a test. */
export const runtimeWarnings = (): readonly string[] => [...log];

/** Forget what has been said, so a test can see it said again. */
export function resetRuntimeWarnings(): void {
  seen.clear();
  log.length = 0;
}
