/**
 * ------------------------------------------------------------------
 *  Title    |  Starting as light: which service is lit
 *  Ref      |  PX1 · DESIGN §13.14 · ops/HealthScreen.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  While NVX Ancile starts, each service lights as it
 *           |  comes online, in place of a progress bar. One that
 *           |  fails stays dark and says why. This file is the rules:
 *           |  which light a service shows, and when the start screen
 *           |  is up at all.
 *  How      |  Pure, from Core's health report (GET /system/health).
 *           |  lit: it answers. coming: it is restarting, or it has
 *           |  not answered yet and has failed fewer than twice.
 *           |  dark: it failed, or answered once and stopped (that is
 *           |  a fault, not a start). The screen appears only when
 *           |  something is coming within the first minute after the
 *           |  window opened; a service that is simply never running
 *           |  (a Controller that is not set up) does not hold the
 *           |  screen up.
 *  Note     |  Entry-size sensitive: types only from contracts.
 * ------------------------------------------------------------------
 */

import type { ServiceHealthView } from '@nvx/contracts';

export type Light = 'lit' | 'coming' | 'dark';

/** The window is this old (ms) or older: it is not a start any more, and the screen stays away. */
export const START_WINDOW_MS = 60_000;
/** All lit: the screen stays this long so the last light is seen, then leaves. */
export const HOLD_MS = 900;
/** Failures in a row before a service that never answered is called dark. */
export const DARK_AFTER = 2;

export function lightOf(s: ServiceHealthView): Light {
  if (s.status === 'ok' || s.status === 'degraded') return 'lit';
  if (s.status === 'restarting') return 'coming';
  // Down. One that has never answered is still coming until it has failed a few times.
  if (!s.last_ok_at && !s.needs_attention && s.consecutive_failures < DARK_AFTER) return 'coming';
  return 'dark';
}

/** Core is answering (this report came from it); then each service Core probes. */
export interface Row {
  id: string;
  light: Light;
  /** Why it is dark, in the service's own words, and what to do. */
  reason: string | null;
  fix: string | null;
}

export function rowsOf(services: readonly ServiceHealthView[]): Row[] {
  return [
    { id: 'core', light: 'lit', reason: null, fix: null },
    ...services.map((s): Row => {
      const light = lightOf(s);
      return {
        id: s.service,
        light,
        reason: light === 'dark' ? (s.last_error ?? null) : null,
        fix: light === 'dark' ? (s.remediation ?? null) : null,
      };
    }),
  ];
}

/** The start screen is wanted: something is coming, in the first minute. */
export const startingNow = (rows: readonly Row[], sinceLoadMs: number): boolean =>
  sinceLoadMs < START_WINDOW_MS && rows.some((r) => r.light === 'coming');

export const allLit = (rows: readonly Row[]): boolean => rows.every((r) => r.light === 'lit');
export const anyComing = (rows: readonly Row[]): boolean => rows.some((r) => r.light === 'coming');
