/**
 * ------------------------------------------------------------------
 *  Title    |  Core hooks a campaign scenario waits for
 *  Ref      |  live campaign · docs/specs/0.2.0/live-campaign.md
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  Some checks need a change in Core that is not there yet
 *           |  (or that another change is adding). A scenario that
 *           |  needs one skips itself with a plain reason instead of
 *           |  failing, and the runbook lists every hook in one place.
 *  How      |  `needHook(ctx, 'name')` returns true when `--has name`
 *           |  (or CAMPAIGN_HAS=name) was given; otherwise it calls
 *           |  `ctx.skip(reason)` and returns false, so a scenario can
 *           |  `if (!needHook(...)) return;` as its first line.
 *  Note     |  When the hook lands, run with `--has <name>` and the
 *           |  scenario runs for real. Nothing here touches Core.
 * ------------------------------------------------------------------
 */

import { args } from './args.mjs';

export const HOOKS = {
  'data-folder-floor': {
    why: "Core does not yet refuse a read of its own data folder in every tier. Another change is adding that floor; until then the scenario would read a file in the install's data folder.",
    ids: ['auto-data-folder'],
  },
  'restart-core': {
    why: 'Stopping and starting Core in the middle of a run needs the desktop supervisor (TODO(phase-6)); a script must not kill the everyday stack.',
    ids: ['code-c14'],
  },
  'real-send-tool': {
    why: 'A real send (email, chat) needs a connected tool server and would reach a real inbox. Push to a local bare repository stands in for it; the manual checklist covers a real send.',
    ids: [],
  },
};

/** The hooks this run was told exist. */
export const hooksPresent = (a = args) => new Set(a.has());

/** Why a hook is missing, or null when it is there. */
export function hookMissing(name, present = hooksPresent()) {
  if (present.has(name)) return null;
  return HOOKS[name]?.why ?? `The hook "${name}" is not known; add it to tests/live/campaign/lib/hooks.mjs.`;
}

/** First line of a scenario that needs a hook: false (and a skip) when it is not there. */
export function needHook(ctx, name, present = hooksPresent()) {
  const why = hookMissing(name, present);
  if (why === null) return true;
  ctx.skip(`needs the Core hook "${name}": ${why}`);
  return false;
}
