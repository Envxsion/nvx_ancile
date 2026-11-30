/**
 * ------------------------------------------------------------------
 *  Title    |  Coming up: query key
 *  Ref      |  apps/cockpit/src/schedule/ComingUp.tsx · SD1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The key "Coming up" is cached under, on its own so the
 *           |  event wiring in lib/events.ts can name it without
 *           |  pulling the list's code into the first load.
 * ------------------------------------------------------------------
 */

export const COMING_UP_KEY = ['schedule', 'coming-up'] as const;
