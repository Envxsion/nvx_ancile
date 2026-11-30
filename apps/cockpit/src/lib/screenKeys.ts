/**
 * ------------------------------------------------------------------
 *  Title    |  Query keys of screens that load on demand
 *  Ref      |  lib/events.ts (the topic table) · IB1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A topic on the window stream makes some queries stale.
 *           |  The screens that own those queries are loaded when
 *           |  opened, so the stream cannot import them without
 *           |  loading them at start-up. The keys live here instead,
 *           |  and the screens import them from here.
 * ------------------------------------------------------------------
 */

/** Settings → Health: the supervisor's view of each service. */
export const OPS_HEALTH_KEY = ['ops', 'health'] as const;
/** Settings → Health: the list; one trace or a replay sits under other keys. */
export const OPS_TRACES_KEY = ['ops', 'traces'] as const;
/** Settings → This computer: what this build is and what Pro adds. */
export const OPS_LICENCE_KEY = ['ops', 'licence'] as const;
/** What Pro made here, read on the licence screen. */
export const PRO_DATA_KEY = ['system', 'pro-data'] as const;
/** What the desktop app's tray is offering, as Settings → This computer reads it. */
export const UPDATE_OFFER_KEY = ['system', 'update-offer'] as const;
/** The plan's monthly API credit meter. */
export const CREDIT_KEY = ['credit'] as const;
