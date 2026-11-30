/**
 * ------------------------------------------------------------------
 *  Title    |  Model watch: the free catalogue's daily job
 *  Ref      |  FR1 · roadmap MD4, MD5 · spec FR1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Run the free catalogue's check on the watch's own
 *           |  scheduler: the first run 60 s after boot, the hourly
 *           |  tick, and waking from sleep, so there is one clock and
 *           |  one place that decides when a check is due.
 *  How      |  The watch calls `run` at the end of each tick. The
 *           |  catalogue itself says whether a check is due (24 hours
 *           |  after a good one, 1 h doubling to 24 h after a bad one)
 *           |  and whether the person has switched it off, so a tick
 *           |  that is not due costs nothing. A failing job never
 *           |  stops the watch.
 *  Note     |  The catalogue's check is separate from the provider
 *           |  checks: it reads two public lists with no key and sends
 *           |  nothing about you but this computer's address.
 * ------------------------------------------------------------------
 */

import type { FreeCatalogue } from '../../free/catalogue';

/** Work the watch does once a day beside its own provider checks. */
export interface DailyJob {
  run(signal: AbortSignal): Promise<unknown>;
}

export function freeCatalogueJob(catalogue: FreeCatalogue): DailyJob {
  return { run: (signal) => catalogue.checkIfDue(signal) };
}
